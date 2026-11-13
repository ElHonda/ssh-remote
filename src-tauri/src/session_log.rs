//! Log das sessões em arquivo: a **saída que o terminal mostra**, gravada no backend (assim continua com
//! a aba em segundo plano ou numa janela separada).
//!
//! Dois formatos: **legível** (texto sem os escapes do terminal, com `\r` e backspace aplicados e telas
//! cheias omitidas) e **bruto** (os bytes como chegaram). Nunca grava senhas: o que não tem eco não
//! aparece na saída. O arquivo fica com permissão restrita ao usuário e a limpeza de logs antigos só
//! roda nas conexões em que o usuário ligou essa opção.

use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

/// Tamanho a partir do qual o arquivo é fechado e a gravação continua em outro (rotação).
pub const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
/// Retenção (só nas conexões com a limpeza ligada): idade máxima e total máximo por conexão.
pub const RETENTION_DAYS: u64 = 30;
pub const RETENTION_BYTES: u64 = 500 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogFormat {
    Text,
    Raw,
}

impl LogFormat {
    /// "raw" é bruto; qualquer outra coisa (inclusive vazio) é o legível.
    pub fn parse(s: &str) -> Self {
        if s == "raw" {
            LogFormat::Raw
        } else {
            LogFormat::Text
        }
    }
    fn extension(self) -> &'static str {
        match self {
            LogFormat::Text => "log",
            LogFormat::Raw => "raw.log",
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Texto legível
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
enum Esc {
    None,
    /// Recebeu ESC.
    Start,
    /// Sequência CSI (ESC [ …): parâmetros até o byte final.
    Csi(String),
    /// OSC/DCS/APC: texto até BEL ou ESC \.
    Str,
    /// Dentro de OSC/DCS depois de um ESC (esperando o `\`).
    StringEnd,
    /// ESC ( ) * +: consome mais um caractere.
    Skip1,
}

/// Converte a saída do terminal em texto legível, uma linha por vez. Mantém a linha em edição (o
/// terminal sobrescreve com `\r`, apaga com backspace e `ESC[K`), então só linhas prontas são emitidas.
pub struct TextCleaner {
    line: Vec<char>,
    cursor: usize,
    esc: Esc,
    pending: Vec<u8>,
    alt_screen: bool,
}

impl Default for TextCleaner {
    fn default() -> Self {
        Self::new()
    }
}

impl TextCleaner {
    pub fn new() -> Self {
        Self {
            line: Vec::new(),
            cursor: 0,
            esc: Esc::None,
            pending: Vec::new(),
            alt_screen: false,
        }
    }

    fn put(&mut self, c: char) {
        while self.line.len() < self.cursor {
            self.line.push(' ');
        }
        if self.cursor < self.line.len() {
            self.line[self.cursor] = c;
        } else {
            self.line.push(c);
        }
        self.cursor += 1;
    }

    fn take_line(&mut self) -> String {
        let s: String = self.line.iter().collect();
        self.line.clear();
        self.cursor = 0;
        s.trim_end().to_string()
    }

    fn csi(&mut self, params: &str, fin: char, out: &mut String) {
        let private = params.starts_with('?');
        let nums: Vec<usize> = params
            .trim_start_matches(['?', '>', '='])
            .split(';')
            .map(|p| p.parse().unwrap_or(0))
            .collect();
        let n = nums.first().copied().unwrap_or(0);
        let n1 = n.max(1);
        if private && (fin == 'h' || fin == 'l') {
            // Tela alternativa (vim, less, htop…): o conteúdo não é um registro legível.
            if nums.iter().any(|v| matches!(v, 47 | 1047 | 1049)) {
                let on = fin == 'h';
                if on && !self.alt_screen {
                    let l = self.take_line();
                    if !l.is_empty() {
                        out.push_str(&l);
                        out.push('\n');
                    }
                    out.push_str("[programa de tela cheia: saída não gravada]\n");
                }
                self.alt_screen = on;
            }
            return;
        }
        if self.alt_screen || private {
            return;
        }
        match fin {
            'K' => match n {
                0 => self.line.truncate(self.cursor),
                1 => {
                    for i in 0..self.cursor.min(self.line.len()) {
                        self.line[i] = ' ';
                    }
                }
                _ => {
                    self.line.clear();
                }
            },
            'D' => self.cursor = self.cursor.saturating_sub(n1),
            'C' => self.cursor += n1,
            'G' => self.cursor = n1 - 1,
            'P' => {
                let end = (self.cursor + n1).min(self.line.len());
                if self.cursor < end {
                    self.line.drain(self.cursor..end);
                }
            }
            '@' => {
                for _ in 0..n1 {
                    if self.cursor <= self.line.len() {
                        self.line.insert(self.cursor, ' ');
                    }
                }
            }
            _ => {} // cores, rolagem, posição absoluta…: sem efeito no texto
        }
    }

    fn char(&mut self, c: char, out: &mut String) {
        match std::mem::replace(&mut self.esc, Esc::None) {
            Esc::None => {}
            Esc::Start => {
                match c {
                    '[' => self.esc = Esc::Csi(String::new()),
                    ']' | 'P' | 'X' | '^' | '_' => self.esc = Esc::Str,
                    '(' | ')' | '*' | '+' => self.esc = Esc::Skip1,
                    _ => {} // ESC 7, ESC =, ESC M…: um caractere só
                }
                return;
            }
            Esc::Csi(mut p) => {
                if ('\u{40}'..='\u{7e}').contains(&c) {
                    self.csi(&p, c, out);
                } else {
                    if p.len() < 64 {
                        p.push(c);
                    }
                    self.esc = Esc::Csi(p);
                }
                return;
            }
            Esc::Str => {
                match c {
                    '\u{7}' => {}
                    '\u{1b}' => self.esc = Esc::StringEnd,
                    _ => self.esc = Esc::Str,
                }
                return;
            }
            Esc::StringEnd => {
                // ESC \ termina; outro ESC seguido de qualquer coisa também termina para não travar.
                return;
            }
            Esc::Skip1 => return,
        }
        match c {
            '\u{1b}' => self.esc = Esc::Start,
            _ if self.alt_screen => {}
            '\n' => {
                let l = self.take_line();
                out.push_str(&l);
                out.push('\n');
            }
            '\r' => self.cursor = 0,
            '\u{8}' => self.cursor = self.cursor.saturating_sub(1),
            '\t' => self.put('\t'),
            c if (c as u32) < 0x20 || c as u32 == 0x7f => {}
            c => self.put(c),
        }
    }

    /// Processa um pedaço de saída e devolve o texto das linhas que ficaram prontas.
    pub fn feed(&mut self, bytes: &[u8]) -> String {
        let mut out = String::new();
        let mut buf = std::mem::take(&mut self.pending);
        buf.extend_from_slice(bytes);
        let mut rest: &[u8] = &buf;
        loop {
            match std::str::from_utf8(rest) {
                Ok(s) => {
                    s.chars().for_each(|c| self.char(c, &mut out));
                    break;
                }
                Err(e) => {
                    let (good, bad) = rest.split_at(e.valid_up_to());
                    // SAFETY-free: `good` é UTF-8 válido por construção.
                    if let Ok(s) = std::str::from_utf8(good) {
                        s.chars().for_each(|c| self.char(c, &mut out));
                    }
                    match e.error_len() {
                        Some(n) => {
                            self.char('\u{fffd}', &mut out);
                            rest = &bad[n..];
                        }
                        None => {
                            // Caractere cortado no fim do pedaço: espera o resto.
                            self.pending = bad.to_vec();
                            break;
                        }
                    }
                }
            }
        }
        out
    }

    /// Fim da sessão: o que sobrou na linha em edição (por exemplo, o prompt).
    pub fn finish(&mut self) -> String {
        let l = self.take_line();
        if l.is_empty() {
            l
        } else {
            format!("{l}\n")
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Nomes e pastas
// ---------------------------------------------------------------------------------------------

/// Nome de pasta seguro (Windows e Linux) a partir do nome da conexão.
pub fn sanitize_name(name: &str) -> String {
    let mut s: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    s = s.trim().trim_matches('.').trim().to_string();
    if s.is_empty() {
        return "conexao".into();
    }
    let upper = s.to_uppercase();
    let stem = upper.split('.').next().unwrap_or("");
    let reserved = matches!(stem, "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        s.insert(0, '_');
    }
    s.chars().take(60).collect()
}

/// Pasta dos logs de uma conexão: `<raiz>/<nome saneado>`.
pub fn connection_dir(root: &Path, connection_name: &str) -> PathBuf {
    root.join(sanitize_name(connection_name))
}

// ---------------------------------------------------------------------------------------------
// Retenção
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct LogFile {
    pub path: PathBuf,
    pub modified: SystemTime,
    pub size: u64,
}

/// Quais arquivos apagar: os mais velhos que `max_age` e, depois, os mais antigos até o total caber em
/// `max_total`. Os `protected` (sessões abertas agora) nunca entram. Devolve índices de `files`.
pub fn plan_cleanup(
    files: &[LogFile],
    now: SystemTime,
    max_age: Duration,
    max_total: u64,
    protected: &HashSet<PathBuf>,
) -> Vec<usize> {
    let mut doomed: Vec<usize> = Vec::new();
    for (i, f) in files.iter().enumerate() {
        if protected.contains(&f.path) {
            continue;
        }
        if now.duration_since(f.modified).unwrap_or_default() > max_age {
            doomed.push(i);
        }
    }
    let mut kept: Vec<usize> = (0..files.len()).filter(|i| !doomed.contains(i)).collect();
    let mut total: u64 = kept.iter().map(|&i| files[i].size).sum();
    kept.sort_by_key(|&i| files[i].modified); // mais antigos primeiro
    for i in kept {
        if total <= max_total {
            break;
        }
        if protected.contains(&files[i].path) {
            continue;
        }
        total = total.saturating_sub(files[i].size);
        doomed.push(i);
    }
    doomed.sort_unstable();
    doomed
}

fn is_log_file(p: &Path) -> bool {
    p.extension().is_some_and(|e| e == "log")
}

/// Arquivos de log de uma pasta (só `*.log`, sem descer em subpastas).
pub fn list_logs(dir: &Path) -> Vec<LogFile> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    rd.filter_map(|e| e.ok())
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            (m.is_file() && is_log_file(&e.path())).then(|| LogFile {
                path: e.path(),
                modified: m.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                size: m.len(),
            })
        })
        .collect()
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct CleanupReport {
    pub files: usize,
    pub bytes: u64,
}

/// Limpa os logs antigos de uma conexão (30 dias e 500 MB no total). Só chame para conexões com a opção ligada.
pub fn cleanup_connection(dir: &Path) -> CleanupReport {
    let files = list_logs(dir);
    let protected = active_paths();
    let doomed = plan_cleanup(
        &files,
        SystemTime::now(),
        Duration::from_secs(RETENTION_DAYS * 24 * 3600),
        RETENTION_BYTES,
        &protected,
    );
    let mut r = CleanupReport::default();
    for i in doomed {
        if std::fs::remove_file(&files[i].path).is_ok() {
            r.files += 1;
            r.bytes += files[i].size;
        }
    }
    r
}

/// Quantos arquivos e bytes de log há dentro de `root` (todas as conexões).
pub fn stats(root: &Path) -> (usize, u64) {
    let mut n = 0;
    let mut bytes = 0;
    let Ok(rd) = std::fs::read_dir(root) else {
        return (0, 0);
    };
    for e in rd.filter_map(|e| e.ok()) {
        if e.path().is_dir() {
            for f in list_logs(&e.path()) {
                n += 1;
                bytes += f.size;
            }
        }
    }
    (n, bytes)
}

/// Apaga os logs de uma pasta de conexão (e a pasta, se ficar vazia). Arquivos abertos agora ficam.
pub fn delete_connection_logs(dir: &Path) -> CleanupReport {
    let protected = active_paths();
    let mut r = CleanupReport::default();
    for f in list_logs(dir) {
        if protected.contains(&f.path) {
            continue;
        }
        if std::fs::remove_file(&f.path).is_ok() {
            r.files += 1;
            r.bytes += f.size;
        }
    }
    let _ = std::fs::remove_dir(dir); // só remove se estiver vazia
    r
}

/// Apaga os logs de todas as conexões dentro de `root`.
pub fn delete_all_logs(root: &Path) -> CleanupReport {
    let mut total = CleanupReport::default();
    if let Ok(rd) = std::fs::read_dir(root) {
        for e in rd.filter_map(|e| e.ok()) {
            if e.path().is_dir() {
                let r = delete_connection_logs(&e.path());
                total.files += r.files;
                total.bytes += r.bytes;
            }
        }
    }
    total
}

// ---------------------------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------------------------

fn active() -> &'static Mutex<HashSet<PathBuf>> {
    static ACTIVE: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
    ACTIVE.get_or_init(Mutex::default)
}

/// Arquivos de log sendo gravados agora (a limpeza nunca os apaga).
pub fn active_paths() -> HashSet<PathBuf> {
    active().lock().unwrap().clone()
}

enum Msg {
    Data(Vec<u8>),
    Close(String),
}

/// O que a sessão informa ao abrir o log.
#[derive(Debug, Clone)]
pub struct LogSpec {
    pub dir: PathBuf,
    pub format: LogFormat,
    /// Texto do cabeçalho (conexão, host, usuário…); nunca senha. Só no formato legível.
    pub header: String,
    pub max_file_bytes: u64,
}

/// Gravação de uma sessão. Descartar sem `close` também fecha o arquivo.
pub struct SessionLog {
    tx: mpsc::UnboundedSender<Msg>,
    pub path: PathBuf,
}

fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d_%H%M%S").to_string()
}

fn now_text() -> String {
    chrono::Local::now().format("%d/%m/%Y %H:%M:%S").to_string()
}

#[cfg(unix)]
fn secure_options() -> tokio::fs::OpenOptions {
    let mut o = tokio::fs::OpenOptions::new();
    o.write(true).create_new(true).mode(0o600);
    o
}
#[cfg(not(unix))]
fn secure_options() -> tokio::fs::OpenOptions {
    let mut o = tokio::fs::OpenOptions::new();
    o.write(true).create_new(true);
    o
}

/// Cria um arquivo novo `<carimbo>[_n].<ext>` na pasta (nunca sobrescreve um existente).
async fn create_file(
    dir: &Path,
    stamp: &str,
    part: u32,
    ext: &str,
) -> io::Result<(tokio::fs::File, PathBuf)> {
    for n in 0..1000u32 {
        let suffix = match (part, n) {
            (1, 0) => String::new(),
            (p, 0) => format!("_p{p}"),
            (1, n) => format!("_{}", n + 1),
            (p, n) => format!("_p{p}_{}", n + 1),
        };
        let path = dir.join(format!("{stamp}{suffix}.{ext}"));
        match secure_options().open(&path).await {
            Ok(f) => return Ok((f, path)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "nomes de log esgotados",
    ))
}

#[cfg(unix)]
fn secure_dir(dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
}
#[cfg(not(unix))]
fn secure_dir(_: &Path) {}

impl SessionLog {
    /// Cria a pasta e o primeiro arquivo e começa a gravar.
    pub async fn start(spec: LogSpec) -> io::Result<SessionLog> {
        std::fs::create_dir_all(&spec.dir)?;
        secure_dir(&spec.dir);
        let stamp = stamp();
        let ext = spec.format.extension();
        let (file, path) = create_file(&spec.dir, &stamp, 1, ext).await?;
        active().lock().unwrap().insert(path.clone());
        let (tx, rx) = mpsc::unbounded_channel();
        let task_path = path.clone();
        tokio::spawn(run(spec, stamp, file, task_path, rx));
        Ok(SessionLog { tx, path })
    }

    /// Entrega um pedaço da saída do terminal.
    pub fn write(&self, data: &[u8]) {
        let _ = self.tx.send(Msg::Data(data.to_vec()));
    }

    /// Encerra a gravação com o motivo (aparece no rodapé do formato legível).
    pub fn close(&self, reason: &str) {
        let _ = self.tx.send(Msg::Close(reason.to_string()));
    }
}

async fn run(
    spec: LogSpec,
    stamp: String,
    mut file: tokio::fs::File,
    mut path: PathBuf,
    mut rx: mpsc::UnboundedReceiver<Msg>,
) {
    let text = spec.format == LogFormat::Text;
    let ext = spec.format.extension();
    let mut cleaner = TextCleaner::new();
    let mut size: u64 = 0;
    let mut part: u32 = 1;
    let mut buf: Vec<u8> = Vec::new();
    let mut failed = false;

    if text {
        buf.extend_from_slice(format!("{}\n# Início: {}\n\n", spec.header, now_text()).as_bytes());
    }
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    let mut closing: Option<String> = None;
    loop {
        tokio::select! {
            msg = rx.recv() => match msg {
                Some(Msg::Data(d)) => {
                    if text { buf.extend_from_slice(cleaner.feed(&d).as_bytes()); } else { buf.extend_from_slice(&d); }
                }
                Some(Msg::Close(r)) => closing = Some(r),
                None => closing = Some("sessão descartada".into()),
            },
            _ = tick.tick() => {}
        }
        if let Some(reason) = &closing {
            if text {
                buf.extend_from_slice(cleaner.finish().as_bytes());
                buf.extend_from_slice(format!("\n# Fim: {} ({reason})\n", now_text()).as_bytes());
            }
        }
        if !buf.is_empty() && !failed {
            if file.write_all(&buf).await.is_err() {
                failed = true; // disco cheio ou sem permissão: para de gravar, a sessão segue
            } else {
                size += buf.len() as u64;
            }
            buf.clear();
            let _ = file.flush().await;
        }
        if closing.is_some() {
            break;
        }
        // Rotação: o arquivo passou do limite, continua em outro.
        if !failed && size >= spec.max_file_bytes {
            let _ = file.shutdown().await;
            active().lock().unwrap().remove(&path);
            part += 1;
            match create_file(&spec.dir, &stamp, part, ext).await {
                Ok((f, p)) => {
                    file = f;
                    path = p.clone();
                    active().lock().unwrap().insert(p);
                    size = 0;
                    if text {
                        buf.extend_from_slice(
                            format!("# Continuação (parte {part}) — {}\n\n", now_text()).as_bytes(),
                        );
                    }
                }
                Err(_) => failed = true,
            }
        }
    }
    let _ = file.shutdown().await;
    active().lock().unwrap().remove(&path);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean(parts: &[&[u8]]) -> String {
        let mut c = TextCleaner::new();
        let mut s = String::new();
        for p in parts {
            s.push_str(&c.feed(p));
        }
        s.push_str(&c.finish());
        s
    }

    #[test]
    fn plain_text_passes_and_crlf_becomes_lines() {
        assert_eq!(clean(&[b"ola\r\nmundo\r\n"]), "ola\nmundo\n");
    }

    #[test]
    fn colors_and_titles_are_removed() {
        let raw = b"\x1b[01;32muser@host\x1b[00m:\x1b[01;34m~\x1b[00m$ ls\r\n\x1b]0;user@host: ~\x07done\r\n";
        assert_eq!(clean(&[raw]), "user@host:~$ ls\ndone\n");
        // OSC terminado por ESC \
        assert_eq!(clean(&[b"a\x1b]2;titulo\x1b\\b\n"]), "ab\n");
    }

    #[test]
    fn backspace_and_erase_apply_like_a_terminal() {
        // digitou "lss", apagou um s: o servidor devolve BS, ESC[K
        assert_eq!(clean(&[b"$ lss\x08\x1b[K\r\n"]), "$ ls\n");
        // sobrescrita com \r
        assert_eq!(
            clean(&[b"progresso 10%\rprogresso 90%\n"]),
            "progresso 90%\n"
        );
        // \r mais curto deixa o resto da linha antiga (como no terminal)
        assert_eq!(clean(&[b"abcdef\rxy\n"]), "xycdef\n");
        // cursor para trás + apagar caractere
        assert_eq!(clean(&[b"abc\x1b[2D\x1b[P\n"]), "ac\n");
    }

    #[test]
    fn utf8_split_across_chunks_is_kept() {
        let s = "ação\n".as_bytes();
        assert_eq!(clean(&[&s[..2], &s[2..]]), "ação\n");
        assert_eq!(clean(&[b"a\xffb\n"]), "a\u{fffd}b\n");
    }

    #[test]
    fn escape_split_across_chunks_is_handled() {
        assert_eq!(clean(&[b"a\x1b[3", b"1mb\x1b[0", b"m\n"]), "ab\n");
    }

    #[test]
    fn full_screen_programs_are_summarised_not_dumped() {
        let t = clean(&[b"$ vim x\r\n\x1b[?1049h\x1b[1;1Hconteudo secreto\x1b[?1049l$ "]);
        assert!(t.contains("[programa de tela cheia: saída não gravada]"));
        assert!(!t.contains("conteudo"));
        assert!(
            t.ends_with("$ vim x\n[programa de tela cheia: saída não gravada]\n$\n")
                || t.ends_with("$\n"),
            "{t:?}"
        );
    }

    #[test]
    fn unfinished_prompt_is_flushed_at_the_end() {
        assert_eq!(clean(&[b"ls\r\nuser@h:~$ "]), "ls\nuser@h:~$\n");
    }

    #[test]
    fn sanitizes_names_for_windows_and_linux() {
        assert_eq!(sanitize_name("web-01"), "web-01");
        assert_eq!(sanitize_name("a/b\\c:d*e?"), "a_b_c_d_e_");
        assert_eq!(sanitize_name("  ..nome.. "), "nome");
        assert_eq!(sanitize_name(""), "conexao");
        assert_eq!(sanitize_name("..."), "conexao");
        assert_eq!(sanitize_name("CON"), "_CON");
        assert_eq!(sanitize_name("com1.txt"), "_com1.txt");
        assert_eq!(sanitize_name("COMX"), "COMX");
        assert_eq!(sanitize_name(&"x".repeat(100)).len(), 60);
        assert_eq!(sanitize_name("Produção São"), "Produção São");
    }

    fn lf(name: &str, age_days: u64, mb: u64) -> LogFile {
        LogFile {
            path: PathBuf::from(name),
            modified: SystemTime::UNIX_EPOCH
                + Duration::from_secs(1_000_000_000 - age_days * 86_400),
            size: mb * 1024 * 1024,
        }
    }

    #[test]
    fn cleanup_drops_old_files_then_oldest_until_it_fits() {
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        let none = HashSet::new();
        let files = [
            lf("velho", 40, 10),
            lf("a", 20, 300),
            lf("b", 10, 300),
            lf("c", 1, 100),
        ];
        // 40 dias sai por idade; sobram 700 MB: sai "a" (mais antigo) e ficam 400
        let d = plan_cleanup(
            &files,
            now,
            Duration::from_secs(30 * 86_400),
            500 * 1024 * 1024,
            &none,
        );
        assert_eq!(d, vec![0, 1]);
        // tudo cabe e é recente: nada sai
        let d = plan_cleanup(
            &files[2..],
            now,
            Duration::from_secs(30 * 86_400),
            500 * 1024 * 1024,
            &none,
        );
        assert!(d.is_empty());
    }

    #[test]
    fn cleanup_never_touches_files_being_written() {
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        let files = [lf("aberto", 90, 900), lf("fechado", 80, 10)];
        let protect: HashSet<PathBuf> = [PathBuf::from("aberto")].into();
        let d = plan_cleanup(
            &files,
            now,
            Duration::from_secs(30 * 86_400),
            500 * 1024 * 1024,
            &protect,
        );
        assert_eq!(d, vec![1]);
    }

    #[tokio::test]
    async fn writes_a_readable_log_with_header_and_footer_and_secure_permissions() {
        let dir = std::env::temp_dir().join(format!("sshr-log-{}-a", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let log = SessionLog::start(LogSpec {
            dir: dir.clone(),
            format: LogFormat::Text,
            header: "# Sessão de teste".into(),
            max_file_bytes: MAX_FILE_BYTES,
        })
        .await
        .unwrap();
        let path = log.path.clone();
        assert!(active_paths().contains(&path));
        log.write(b"\x1b[32muser\x1b[0m@h:~$ ls\r\nfoo bar\r\n");
        log.close("terminou");
        tokio::time::sleep(Duration::from_millis(300)).await;
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("# Sessão de teste\n# Início: "), "{text}");
        assert!(text.contains("user@h:~$ ls\nfoo bar\n"));
        assert!(text.contains("# Fim: ") && text.contains("(terminou)"));
        assert!(
            !active_paths().contains(&path),
            "fechado: sai da lista de ativos"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn raw_format_keeps_the_bytes_untouched_and_rotates_by_size() {
        let dir = std::env::temp_dir().join(format!("sshr-log-{}-b", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let log = SessionLog::start(LogSpec {
            dir: dir.clone(),
            format: LogFormat::Raw,
            header: String::new(),
            max_file_bytes: 100,
        })
        .await
        .unwrap();
        let first = vec![b'a'; 150];
        log.write(&first);
        tokio::time::sleep(Duration::from_millis(1200)).await;
        log.write(b"\x1b[31mfim\x1b[0m");
        log.close("fim");
        tokio::time::sleep(Duration::from_millis(400)).await;
        let mut files: Vec<_> = list_logs(&dir).into_iter().map(|f| f.path).collect();
        files.sort();
        assert_eq!(files.len(), 2, "{files:?}");
        assert!(files[0].to_string_lossy().ends_with(".raw.log"));
        assert_eq!(std::fs::read(&files[0]).unwrap(), first);
        assert_eq!(std::fs::read(&files[1]).unwrap(), b"\x1b[31mfim\x1b[0m");
        // cleanup/delete só mexe em *.log
        std::fs::write(dir.join("nota.txt"), b"x").unwrap();
        let r = delete_connection_logs(&dir);
        assert_eq!(r.files, 2);
        assert!(dir.join("nota.txt").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn stats_count_logs_of_all_connections() {
        let root = std::env::temp_dir().join(format!("sshr-log-{}-c", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("a")).unwrap();
        std::fs::create_dir_all(root.join("b")).unwrap();
        std::fs::write(root.join("a/1.log"), vec![0; 10]).unwrap();
        std::fs::write(root.join("b/2.raw.log"), vec![0; 5]).unwrap();
        std::fs::write(root.join("b/leia-me.txt"), vec![0; 99]).unwrap();
        assert_eq!(stats(&root), (2, 15));
        let r = delete_all_logs(&root);
        assert_eq!((r.files, r.bytes), (2, 15));
        assert_eq!(stats(&root), (0, 0));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
