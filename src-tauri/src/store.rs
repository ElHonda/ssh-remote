//! Persistência em JSON (escrita atômica) em `<config>/ssh-remote/`.

use crate::model::Node;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

pub fn data_dir() -> PathBuf {
    let d = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ssh-remote");
    std::fs::create_dir_all(&d).ok();
    d
}

fn write_atomic(path: &PathBuf, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(tmp, path)
}

#[derive(Serialize, Deserialize, Default)]
pub struct Connections {
    pub version: u32,
    pub roots: Vec<Node>,
}

pub fn load_connections() -> Connections {
    std::fs::read(data_dir().join("connections.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(Connections {
            version: 1,
            roots: vec![],
        })
}

pub fn save_connections(c: &Connections) -> std::io::Result<()> {
    write_atomic(
        &data_dir().join("connections.json"),
        &serde_json::to_vec_pretty(c).unwrap(),
    )
}

/// Sincronização por pasta compartilhada (`sync.json`): pasta escolhida e quando foi a última vez.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct SyncConfig {
    pub dir: String,
    #[serde(default)]
    pub last_sync: Option<String>,
}

pub fn load_sync_config() -> SyncConfig {
    std::fs::read(data_dir().join("sync.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn save_sync_config(c: &SyncConfig) -> std::io::Result<()> {
    write_atomic(
        &data_dir().join("sync.json"),
        &serde_json::to_vec_pretty(c).unwrap(),
    )
}

/// A «base» da última sincronização (cifrada), usada na mesclagem de três pontas.
pub fn sync_base_path() -> PathBuf {
    data_dir().join("sync_base.bin")
}

pub fn write_bytes_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    write_atomic(&path.to_path_buf(), bytes)
}

/// known_hosts próprio: "host:porta" -> fingerprint SHA256.
pub type KnownHosts = HashMap<String, String>;

pub fn load_known_hosts() -> KnownHosts {
    std::fs::read(data_dir().join("known_hosts.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn trust_host(host: &str, port: u16, fingerprint: &str) -> std::io::Result<()> {
    let mut k = load_known_hosts();
    k.insert(format!("{host}:{port}"), fingerprint.to_string());
    write_atomic(
        &data_dir().join("known_hosts.json"),
        &serde_json::to_vec_pretty(&k).unwrap(),
    )
}

pub fn save_workspace(layout: &serde_json::Value) -> std::io::Result<()> {
    write_atomic(
        &data_dir().join("workspace.json"),
        &serde_json::to_vec_pretty(layout).unwrap(),
    )
}

pub fn load_workspace() -> Option<serde_json::Value> {
    std::fs::read(data_dir().join("workspace.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
}

pub fn load_history() -> crate::history::History {
    std::fs::read(data_dir().join("history.json"))
        .map(|b| crate::history::parse_lenient(&b))
        .unwrap_or_default()
}

pub fn save_history(h: &crate::history::History) -> std::io::Result<()> {
    write_atomic(
        &data_dir().join("history.json"),
        &serde_json::to_vec(h).unwrap(),
    )
}

/// Apaga o histórico de comandos do disco.
pub fn clear_history() -> std::io::Result<()> {
    match std::fs::remove_file(data_dir().join("history.json")) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

pub fn load_snippets() -> Vec<crate::snippets::Snippet> {
    std::fs::read(data_dir().join("snippets.json"))
        .map(|b| crate::snippets::parse_lenient(&b))
        .unwrap_or_default()
}

pub fn save_snippets(list: &[crate::snippets::Snippet]) -> std::io::Result<()> {
    write_atomic(
        &data_dir().join("snippets.json"),
        &serde_json::to_vec_pretty(list).unwrap(),
    )
}

/// Preferências do usuário (`settings.json`). Campos ausentes ou arquivo ilegível voltam ao padrão.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// Pergunta antes de fechar uma aba com sessão conectada.
    pub confirm_close_session: bool,
    /// Tema da interface: id do catálogo («dark», «nord»…), «ext:<nome>» (arquivo importado), «custom» ou «system»
    /// (segue o sistema). Valores desconhecidos são tratados pelo frontend.
    pub theme: String,
    /// Cores do tema «personalizado» (só vale quando `theme` é «custom»).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_theme: Option<CustomTheme>,
    /// Id do esquema de cores do terminal, ou "auto" (o padrão do tema atual).
    pub terminal_scheme: String,
    /// Tamanho da fonte do terminal, em pontos (limitado a 8–32 ao ler).
    pub terminal_font_size: u8,
    /// Família tipográfica do terminal (id conhecido pelo frontend). Valores desconhecidos
    /// são tratados pelo frontend.
    pub terminal_font_family: String,
    /// Mouse no terminal: "menu" (botão direito abre o menu), "putty" (selecionar copia, botão
    /// direito cola) ou "windows" (botão direito copia com seleção, senão cola). Valores
    /// desconhecidos são tratados pelo frontend.
    pub terminal_mouse: String,
    /// Programas do terminal (sbx claude, vim, tmux) podem copiar para a área de transferência por OSC 52
    /// (só gravação; a leitura nunca é atendida). Padrão: ligado, como no Windows Terminal.
    pub terminal_clipboard: bool,
    /// Sempre selecionar com o mouse, ignorando o relato de mouse dos programas de tela cheia.
    pub terminal_force_select: bool,
    /// Assistente de comandos (sugestões do histórico): "off", "session" (só em memória) ou "saved"
    /// (guarda neste computador).
    pub command_assist: String,
    /// De onde vêm as sugestões: "connection" (o histórico da própria conexão) ou "global".
    pub command_scope: String,
    /// Ordem das sugestões e do autocompletar (Ctrl+Espaço): "recent" (mais recentes) ou "frequent" (mais usados).
    pub command_sort: String,
    /// Gravar cada sessão em um arquivo de log (padrão: ligado). Cada conexão pode escolher o contrário.
    pub session_log: bool,
    /// Formato do log: "text" (legível) ou "raw" (bruto, com os escapes do terminal).
    pub log_format: String,
    /// Pasta dos logs; vazio = a pasta padrão, dentro dos dados do app.
    pub log_dir: String,
}

/// Cores escolhidas pelo usuário para o tema «personalizado»; o resto da paleta é derivado no frontend.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct CustomTheme {
    /// «dark» ou «light».
    pub kind: String,
    pub bg: String,
    pub fg: String,
    pub accent: String,
}

/// `#rrggbb` (minúsculo ou maiúsculo)?
pub fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

impl CustomTheme {
    /// Só vale com tipo conhecido e as três cores em `#rrggbb`.
    fn valid(&self) -> bool {
        (self.kind == "dark" || self.kind == "light")
            && [&self.bg, &self.fg, &self.accent]
                .iter()
                .all(|c| is_hex_color(c))
    }
}

pub const MIN_FONT_SIZE: u8 = 8;
pub const MAX_FONT_SIZE: u8 = 32;

fn default_font_family() -> String {
    "JetBrains Mono".into()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            confirm_close_session: true,
            theme: "dark".into(),
            custom_theme: None,
            terminal_scheme: "auto".into(),
            terminal_font_size: 13,
            terminal_font_family: default_font_family(),
            terminal_mouse: "menu".into(),
            terminal_clipboard: true,
            terminal_force_select: false,
            command_assist: "saved".into(),
            command_scope: "connection".into(),
            command_sort: "recent".into(),
            session_log: true,
            log_format: "text".into(),
            log_dir: String::new(),
        }
    }
}

fn parse_settings(bytes: &[u8]) -> Settings {
    let mut s: Settings = serde_json::from_slice(bytes).unwrap_or_default();
    s.terminal_font_size = s.terminal_font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE);
    if s.custom_theme.as_ref().is_some_and(|c| !c.valid()) {
        s.custom_theme = None; // lixo no disco nunca vira CSS
    }
    s
}

pub fn load_settings() -> Settings {
    std::fs::read(data_dir().join("settings.json"))
        .map(|b| parse_settings(&b))
        .unwrap_or_default()
}

pub fn save_settings(settings: &Settings) -> std::io::Result<()> {
    let mut clean = settings.clone();
    clean.terminal_font_size = clean.terminal_font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE);
    write_atomic(
        &data_dir().join("settings.json"),
        &serde_json::to_vec_pretty(&clean).unwrap(),
    )
}

#[cfg(test)]
mod settings_tests {
    use super::*;

    #[test]
    fn defaults_ask_before_closing() {
        assert!(Settings::default().confirm_close_session);
    }

    #[test]
    fn missing_fields_and_garbage_fall_back_to_defaults() {
        assert_eq!(parse_settings(b"{}"), Settings::default());
        assert_eq!(parse_settings(b"isto nao e json"), Settings::default());
        assert_eq!(parse_settings(b""), Settings::default());
        // Campo desconhecido (de uma versão futura) não invalida o resto.
        assert_eq!(parse_settings(br#"{"novo":1}"#), Settings::default());
    }

    #[test]
    fn explicit_value_is_respected_and_roundtrips() {
        let off = parse_settings(br#"{"confirm_close_session":false}"#);
        assert!(!off.confirm_close_session);
        let again = parse_settings(&serde_json::to_vec(&off).unwrap());
        assert_eq!(again, off);
    }

    #[test]
    fn appearance_defaults_keep_the_current_look() {
        let d = Settings::default();
        assert_eq!(
            (
                d.theme.as_str(),
                d.terminal_scheme.as_str(),
                d.terminal_font_size,
                d.terminal_font_family.as_str()
            ),
            ("dark", "auto", 13, "JetBrains Mono")
        );
    }

    #[test]
    fn old_files_get_the_new_fields_from_defaults() {
        let s = parse_settings(br#"{"confirm_close_session":false}"#);
        assert!(!s.confirm_close_session);
        assert_eq!(
            (
                s.theme.as_str(),
                s.terminal_font_size,
                s.terminal_font_family.as_str()
            ),
            ("dark", 13, "JetBrains Mono")
        );
    }

    #[test]
    fn font_size_is_clamped_when_read() {
        assert_eq!(
            parse_settings(br#"{"terminal_font_size":2}"#).terminal_font_size,
            MIN_FONT_SIZE
        );
        assert_eq!(
            parse_settings(br#"{"terminal_font_size":200}"#).terminal_font_size,
            MAX_FONT_SIZE
        );
        assert_eq!(
            parse_settings(br#"{"terminal_font_size":16}"#).terminal_font_size,
            16
        );
        // Fora do alcance de u8: o arquivo inteiro é ignorado em vez de quebrar o app.
        assert_eq!(
            parse_settings(br#"{"terminal_font_size":99999}"#),
            Settings::default()
        );
    }

    #[test]
    fn mouse_mode_defaults_to_the_menu_and_old_files_keep_it() {
        assert_eq!(Settings::default().terminal_mouse, "menu");
        assert_eq!(
            parse_settings(br#"{"theme":"light"}"#).terminal_mouse,
            "menu"
        );
        assert_eq!(
            parse_settings(br#"{"terminal_mouse":"putty"}"#).terminal_mouse,
            "putty"
        );
    }

    #[test]
    fn clipboard_defaults_on_and_force_select_off_and_old_files_keep_them() {
        let d = Settings::default();
        assert!(d.terminal_clipboard && !d.terminal_force_select);
        let old = parse_settings(br#"{"theme":"light"}"#);
        assert!(old.terminal_clipboard && !old.terminal_force_select);
        let s = parse_settings(br#"{"terminal_clipboard":false,"terminal_force_select":true}"#);
        assert!(!s.terminal_clipboard && s.terminal_force_select);
    }

    #[test]
    fn command_sort_defaults_to_recent_and_accepts_frequent() {
        assert_eq!(Settings::default().command_sort, "recent");
        assert_eq!(
            parse_settings(br#"{"theme":"light"}"#).command_sort,
            "recent"
        );
        assert_eq!(
            parse_settings(br#"{"command_sort":"frequent"}"#).command_sort,
            "frequent"
        );
    }

    #[test]
    fn session_log_defaults_to_on_and_old_files_get_the_defaults() {
        let d = Settings::default();
        assert!(d.session_log);
        assert_eq!((d.log_format.as_str(), d.log_dir.as_str()), ("text", ""));
        let old = parse_settings(br#"{"theme":"light"}"#);
        assert!(
            old.session_log,
            "arquivos antigos também ganham o padrão ligado"
        );
        let s = parse_settings(br#"{"session_log":false,"log_format":"raw","log_dir":"D:\\logs"}"#);
        assert!(!s.session_log);
        assert_eq!(s.log_format, "raw");
    }

    #[test]
    fn command_assistant_defaults_and_old_files() {
        let d = Settings::default();
        assert_eq!(
            (d.command_assist.as_str(), d.command_scope.as_str()),
            ("saved", "connection")
        );
        let old = parse_settings(br#"{"theme":"light"}"#);
        assert_eq!(old.command_assist, "saved");
        // arquivos antigos podem ter o campo extinto da prévia do ↑: é ignorado sem erro
        assert_eq!(
            parse_settings(br#"{"command_up_list":true,"command_sort":"frequent"}"#).command_sort,
            "frequent"
        );
        let off = parse_settings(br#"{"command_assist":"off","command_scope":"global"}"#);
        assert_eq!(
            (off.command_assist.as_str(), off.command_scope.as_str()),
            ("off", "global")
        );
    }

    #[test]
    fn custom_theme_is_optional_validated_and_omitted_when_unset() {
        let d = Settings::default();
        assert_eq!(d.custom_theme, None);
        assert!(!serde_json::to_string(&d).unwrap().contains("custom_theme"));
        let ok = parse_settings(
            br##"{"theme":"custom","custom_theme":{"kind":"light","bg":"#FFFBE6","fg":"#222222","accent":"#2563eb"}}"##,
        );
        assert_eq!(ok.theme, "custom");
        assert_eq!(
            ok.custom_theme.as_ref().map(|c| c.kind.as_str()),
            Some("light")
        );
        let again: Settings = serde_json::from_str(&serde_json::to_string(&ok).unwrap()).unwrap();
        assert_eq!(again, ok);
        for bad in [
            r##"{"custom_theme":{"kind":"roxo","bg":"#000000","fg":"#ffffff","accent":"#ffffff"}}"##,
            r##"{"custom_theme":{"kind":"dark","bg":"red","fg":"#ffffff","accent":"#ffffff"}}"##,
            r##"{"custom_theme":{"kind":"dark","bg":"#000000; x:y","fg":"#ffffff","accent":"#ffffff"}}"##,
            r##"{"custom_theme":{"kind":"dark","bg":"#000","fg":"#fff","accent":"#fff"}}"##,
        ] {
            assert_eq!(parse_settings(bad.as_bytes()).custom_theme, None, "{bad}");
        }
    }
}
