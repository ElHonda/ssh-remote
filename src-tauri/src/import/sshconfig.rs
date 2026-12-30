//! Importador do `~/.ssh/config` (OpenSSH). Cada `Host` com nome concreto vira uma conexão.
//!
//! Segue a semântica do OpenSSH: para cada opção vale o **primeiro** valor obtido, lendo os blocos
//! `Host` na ordem do arquivo, e um bloco só vale para o alias que ele casa (`Host *`, `Host web-*`,
//! `!` para excluir). Aproxima o que o app não representa e **avisa** (ProxyCommand, `Match`,
//! ProxyJump com vários saltos, ProxyJump para hosts que não são `Host` do arquivo).

use crate::model::{Connection, Folder, ImportReport, Inherit, Node, Protocol};

pub const FOLDER_ID: &str = "sshconfig:folder";
pub const FOLDER_NAME: &str = "~/.ssh/config";
/// Profundidade máxima de `Include` aninhado (o OpenSSH aceita até 16; 8 basta e evita ciclos).
const MAX_INCLUDE_DEPTH: usize = 8;

/// Resultado: a árvore a mesclar e o relatório. Não há senhas num `ssh_config`.
#[derive(Debug)]
pub struct SshConfigImport {
    pub roots: Vec<Node>,
    pub report: ImportReport,
}

/// O que o importador precisa do ambiente (injetado para ser testável).
pub struct Env<'a> {
    /// Diretório pessoal, para `~` e `%d`.
    pub home: Option<&'a str>,
    /// Usuário local, que o OpenSSH usa quando não há `User`.
    pub default_user: Option<&'a str>,
    /// Conteúdo dos arquivos que um `Include` aponta (já expandido: pode ser vários, ou nenhum).
    pub include: &'a dyn Fn(&str) -> Vec<String>,
}

struct Directive {
    key: String,
    value: String,
}

struct Block {
    /// Padrões do `Host`; vazio = bloco `Match` (ignorado) ou o início do arquivo (vale para todos).
    patterns: Vec<String>,
    /// Opções antes do primeiro `Host`: valem para todos os aliases.
    global: bool,
    is_match: bool,
    opts: Vec<Directive>,
}

/// Divide uma linha em chave e valor (`Key value` ou `Key=value`), tirando aspas e comentários.
fn split_directive(line: &str) -> Option<Directive> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let idx = line.find(|c: char| c.is_whitespace() || c == '=')?;
    let key = line[..idx].to_lowercase();
    let rest = line[idx..]
        .trim_start_matches(|c: char| c.is_whitespace() || c == '=')
        .trim();
    Some(Directive {
        key,
        value: strip_comment(rest),
    })
}

/// Remove um comentário ` #...` no fim do valor, respeitando aspas, e as aspas externas.
fn strip_comment(v: &str) -> String {
    let mut out = String::new();
    let mut quoted = false;
    let mut prev_space = true;
    for c in v.chars() {
        match c {
            '"' => quoted = !quoted,
            '#' if !quoted && prev_space => break,
            _ => out.push(c),
        }
        prev_space = c.is_whitespace();
    }
    out.trim().to_string()
}

/// Separa os argumentos de uma lista (`Host a b "c d"`), respeitando aspas.
fn split_args(v: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    for c in v.chars() {
        match c {
            '"' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Casamento com `*` e `?` (sem classes), sem diferenciar maiúsculas, como o OpenSSH faz com hosts.
pub fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let t: Vec<char> = text.to_lowercase().chars().collect();
    let (mut pi, mut ti) = (0, 0);
    let (mut star, mut mark) = (None, 0);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// Um `Host` casa o alias se algum padrão positivo casar e nenhum padrão negado (`!`) casar.
fn host_matches(patterns: &[String], alias: &str) -> bool {
    let mut positive = false;
    for p in patterns {
        if let Some(neg) = p.strip_prefix('!') {
            if wildcard_match(neg, alias) {
                return false;
            }
        } else if wildcard_match(p, alias) {
            positive = true;
        }
    }
    positive
}

fn is_concrete(pattern: &str) -> bool {
    !pattern.starts_with('!') && !pattern.contains('*') && !pattern.contains('?')
}

/// Lê o texto (e os `Include`, no lugar em que aparecem) em blocos.
fn read_blocks(
    text: &str,
    env: &Env,
    depth: usize,
    blocks: &mut Vec<Block>,
    warnings: &mut Vec<String>,
) {
    for raw in text.lines() {
        let Some(d) = split_directive(raw) else {
            continue;
        };
        match d.key.as_str() {
            "host" => blocks.push(Block {
                patterns: split_args(&d.value),
                global: false,
                is_match: false,
                opts: vec![],
            }),
            "match" => {
                warnings.push(format!(
                    "Bloco “Match {}” ignorado (o aplicativo não avalia condições).",
                    d.value
                ));
                blocks.push(Block {
                    patterns: vec![],
                    global: false,
                    is_match: true,
                    opts: vec![],
                });
            }
            "include" => {
                if depth >= MAX_INCLUDE_DEPTH {
                    warnings.push(format!("Include “{}” ignorado: aninhado demais.", d.value));
                    continue;
                }
                for pat in split_args(&d.value) {
                    for content in (env.include)(&pat) {
                        read_blocks(&content, env, depth + 1, blocks, warnings);
                    }
                }
            }
            _ => {
                if blocks.is_empty() {
                    blocks.push(Block {
                        patterns: vec![],
                        global: true,
                        is_match: false,
                        opts: vec![],
                    });
                }
                blocks.last_mut().unwrap().opts.push(d);
            }
        }
    }
}

/// Primeiro valor da opção `key` entre os blocos que valem para `alias` (semântica do OpenSSH).
fn effective<'a>(blocks: &'a [Block], alias: &str, key: &str) -> Option<&'a str> {
    blocks
        .iter()
        .filter(|b| !b.is_match && (b.global || host_matches(&b.patterns, alias)))
        .flat_map(|b| b.opts.iter())
        .find(|d| d.key == key)
        .map(|d| d.value.as_str())
}

/// Expande `~`, `%d` (diretório pessoal) e `%%`. Outros tokens ficam como estão.
fn expand_path(p: &str, home: Option<&str>) -> String {
    let mut s = p.to_string();
    if let Some(h) = home {
        if s == "~" {
            s = h.to_string();
        } else if let Some(rest) = s.strip_prefix("~/") {
            s = format!("{h}/{rest}");
        }
        s = s.replace("%d", h);
    }
    s.replace("%%", "%")
}

/// Id estável de uma conexão do `ssh_config`: reimportar atualiza em vez de duplicar.
pub fn connection_id(alias: &str) -> String {
    format!("sshconfig:{alias}")
}

pub fn parse(text: &str, env: &Env) -> SshConfigImport {
    let mut report = ImportReport::default();
    let mut blocks = Vec::new();
    read_blocks(text, env, 0, &mut blocks, &mut report.warnings);

    // Aliases: nomes concretos dos `Host`, sem repetir, na ordem do arquivo.
    let mut aliases: Vec<String> = Vec::new();
    for b in blocks.iter().filter(|b| !b.is_match && !b.global) {
        for p in &b.patterns {
            if is_concrete(p) && !aliases.contains(p) {
                aliases.push(p.clone());
            }
        }
    }

    let mut conns: Vec<Connection> = Vec::with_capacity(aliases.len());
    let mut without_identity = 0usize;
    for alias in &aliases {
        let opt = |k: &str| effective(&blocks, alias, k);
        let host = opt("hostname")
            .map(|h| h.replace("%h", alias))
            .filter(|h| !h.is_empty())
            .unwrap_or_else(|| alias.clone());
        let port = match opt("port") {
            None => 22,
            Some(p) => p.parse::<u16>().ok().filter(|p| *p > 0).unwrap_or_else(|| {
                report
                    .warnings
                    .push(format!("{alias}: porta “{p}” inválida; usada a 22."));
                22
            }),
        };
        let user = opt("user")
            .map(str::to_string)
            .or_else(|| env.default_user.map(str::to_string))
            .unwrap_or_default();
        if user.is_empty() {
            report.warnings.push(format!(
                "{alias}: sem usuário no arquivo; defina em Editar."
            ));
        }
        let identity = opt("identityfile")
            .filter(|f| !f.eq_ignore_ascii_case("none"))
            .map(|f| expand_path(f, env.home));
        if identity.is_none() {
            without_identity += 1;
        }
        if opt("proxycommand").is_some_and(|c| !c.eq_ignore_ascii_case("none")) {
            report.warnings.push(format!(
                "{alias}: ProxyCommand não é suportado e foi ignorado (use um jump host)."
            ));
        }
        conns.push(Connection {
            id: connection_id(alias),
            name: alias.clone(),
            host,
            port,
            user,
            protocol: Protocol::Ssh2,
            description: String::new(),
            panel: String::new(),
            secret_ref: None,
            key_path: identity.clone(),
            use_agent: false,
            // Sem IdentityFile: o servidor pergunta (senha, 2FA…). Funciona para senha e PAM; quem usa o agente ajusta.
            interactive: identity.is_none(),
            jump_host: None,
            auto_reconnect: false,
            inherit: Inherit::default(),
            color: None,
            terminal_mouse: None,
            terminal_clipboard: None,
            terminal_force_select: None,
            session_log: None,
            log_format: None,
            log_cleanup: false,
            startup_script: None,
            terminal_scheme: None,
            forwards: vec![],
        });
    }

    // ProxyJump -> jump host. Só vale para saltos que também são `Host` do arquivo.
    for (i, alias) in aliases.iter().enumerate() {
        let Some(pj) = effective(&blocks, alias, "proxyjump") else {
            continue;
        };
        if pj.eq_ignore_ascii_case("none") {
            continue;
        }
        let hops: Vec<&str> = pj
            .split(',')
            .map(str::trim)
            .filter(|h| !h.is_empty())
            .collect();
        let Some(last) = hops.last() else { continue };
        // O salto pode vir como `usuario@host:porta`; só o nome do `Host` é conhecido aqui.
        let name = last.rsplit('@').next().unwrap_or(last);
        let name = name.rsplit_once(':').map(|(h, _)| h).unwrap_or(name);
        if aliases.iter().any(|a| a == name) && name != alias {
            conns[i].jump_host = Some(connection_id(name));
            if hops.len() > 1 {
                report.warnings.push(format!(
                    "{alias}: ProxyJump com {} saltos; só o último (“{name}”) foi usado. Encadeie os jump hosts no próprio “{name}” se precisar dos anteriores.",
                    hops.len()
                ));
            }
        } else {
            report.warnings.push(format!("{alias}: ProxyJump “{pj}” aponta para um host que não é um “Host” deste arquivo; ignorado."));
        }
    }

    if without_identity > 0 {
        report.warnings.push(format!(
            "{} sem IdentityFile: ficaram com autenticação “Interativa” (o servidor pergunta). Se você usa o agente SSH, mude para “Agente”.",
            if without_identity == 1 { "1 conexão".to_string() } else { format!("{without_identity} conexões") }
        ));
    }

    report.imported = conns.len();
    let roots = if conns.is_empty() {
        vec![]
    } else {
        vec![Node::Folder(Folder {
            id: FOLDER_ID.into(),
            name: FOLDER_NAME.into(),
            children: conns.into_iter().map(Node::Connection).collect(),
            defaults: Default::default(),
            color: None,
        })]
    };
    SshConfigImport { roots, report }
}

/// Arquivos que um `Include` aponta: caminho absoluto, `~/...` ou relativo à pasta do arquivo de
/// configuração (como o OpenSSH faz com `~/.ssh`). `*` e `?` valem no nome do arquivo; a ordem é
/// alfabética, como no OpenSSH.
pub fn expand_include(
    pattern: &str,
    base_dir: &std::path::Path,
    home: Option<&str>,
) -> Vec<std::path::PathBuf> {
    use std::path::{Path, PathBuf};
    let expanded = expand_path(pattern, home);
    let path = if Path::new(&expanded).is_absolute() {
        PathBuf::from(&expanded)
    } else {
        base_dir.join(&expanded)
    };
    let (Some(dir), Some(file)) = (path.parent(), path.file_name().and_then(|f| f.to_str())) else {
        return vec![];
    };
    if !file.contains('*') && !file.contains('?') {
        return if path.is_file() { vec![path] } else { vec![] };
    }
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.file_name()
                    .and_then(|f| f.to_str())
                    .is_some_and(|f| wildcard_match(file, f))
        })
        .collect();
    found.sort();
    found
}

/// Lê um arquivo `ssh_config` do disco, resolvendo os `Include` a partir da pasta dele.
pub fn load_from_path(path: &std::path::Path) -> Result<SshConfigImport, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("não foi possível ler {}: {e}", path.display()))?;
    let home = dirs::home_dir().map(|h| h.to_string_lossy().into_owned());
    let user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .ok();
    let base = path
        .parent()
        .map(std::path::Path::to_path_buf)
        .unwrap_or_default();
    let include = |pat: &str| -> Vec<String> {
        expand_include(pat, &base, home.as_deref())
            .into_iter()
            .filter_map(|p| std::fs::read_to_string(p).ok())
            .collect()
    };
    Ok(parse(
        &text,
        &Env {
            home: home.as_deref(),
            default_user: user.as_deref(),
            include: &include,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str) -> SshConfigImport {
        let no_include = |_: &str| Vec::new();
        parse(
            text,
            &Env {
                home: Some("/home/ana"),
                default_user: Some("ana"),
                include: &no_include,
            },
        )
    }

    fn conns(i: &SshConfigImport) -> Vec<&Connection> {
        match i.roots.first() {
            Some(Node::Folder(f)) => f
                .children
                .iter()
                .map(|n| match n {
                    Node::Connection(c) => c,
                    _ => panic!("pasta dentro da pasta"),
                })
                .collect(),
            _ => vec![],
        }
    }

    fn by<'a>(i: &'a SshConfigImport, alias: &str) -> &'a Connection {
        conns(i)
            .into_iter()
            .find(|c| c.name == alias)
            .unwrap_or_else(|| panic!("sem {alias}"))
    }

    #[test]
    fn a_basic_host_becomes_a_connection() {
        let i = run("Host web\n  HostName 10.0.0.5\n  User deploy\n  Port 2222\n  IdentityFile ~/.ssh/id_web\n");
        let c = by(&i, "web");
        assert_eq!(
            (c.host.as_str(), c.port, c.user.as_str()),
            ("10.0.0.5", 2222, "deploy")
        );
        assert_eq!(c.key_path.as_deref(), Some("/home/ana/.ssh/id_web"));
        assert!(!c.interactive);
        assert_eq!(c.id, "sshconfig:web");
        assert_eq!(i.report.imported, 1);
        assert!(
            matches!(&i.roots[0], Node::Folder(f) if f.name == "~/.ssh/config" && f.id == FOLDER_ID)
        );
    }

    #[test]
    fn defaults_follow_openssh_hostname_is_the_alias_port_22_and_the_local_user() {
        let i = run("Host srv\n");
        let c = by(&i, "srv");
        assert_eq!(
            (c.host.as_str(), c.port, c.user.as_str()),
            ("srv", 22, "ana")
        );
    }

    #[test]
    fn first_value_wins_so_specific_blocks_before_wildcards_override_them() {
        let i = run("Host web\n  User deploy\nHost *\n  User fallback\n  Port 2200\n");
        let c = by(&i, "web");
        assert_eq!((c.user.as_str(), c.port), ("deploy", 2200)); // User vem do 1º bloco, Port do `Host *`
    }

    #[test]
    fn a_wildcard_block_that_comes_first_wins_just_like_in_openssh() {
        let i = run("Host *\n  User geral\nHost web\n  User deploy\n");
        assert_eq!(by(&i, "web").user, "geral"); // o primeiro valor obtido vale
    }

    #[test]
    fn options_before_the_first_host_apply_to_every_alias() {
        let i = run("User global\nHost a\nHost b\n  User b-user\n");
        assert_eq!(by(&i, "a").user, "global");
        assert_eq!(by(&i, "b").user, "global"); // o global veio primeiro
    }

    #[test]
    fn wildcard_blocks_apply_to_matching_aliases_and_are_not_connections() {
        let i = run("Host db-*\n  User dba\nHost db-1 db-2 web\n  HostName x\n");
        let names: Vec<_> = conns(&i).iter().map(|c| c.name.clone()).collect();
        assert_eq!(names, vec!["db-1", "db-2", "web"]);
        assert_eq!(by(&i, "db-2").user, "dba");
        assert_eq!(by(&i, "web").user, "ana");
    }

    #[test]
    fn negated_patterns_exclude_and_a_negated_only_host_is_not_imported() {
        let i = run("Host *.corp !secure.corp\n  User corp\nHost app.corp secure.corp\n");
        assert_eq!(by(&i, "app.corp").user, "corp");
        assert_eq!(by(&i, "secure.corp").user, "ana");
    }

    #[test]
    fn key_value_with_equals_quotes_comments_and_case_are_understood() {
        let i =
            run("HOST web # produção\n  hostname=\"10.1.1.1\"\n  USER = deploy   # o usuário\n");
        let c = by(&i, "web");
        assert_eq!((c.host.as_str(), c.user.as_str()), ("10.1.1.1", "deploy"));
    }

    #[test]
    fn hostname_token_h_expands_to_the_alias() {
        let i = run("Host web\n  HostName %h.example.com\n");
        assert_eq!(by(&i, "web").host, "web.example.com");
    }

    #[test]
    fn identity_file_none_and_missing_both_mean_interactive_and_are_reported_once() {
        let i = run("Host a\n  IdentityFile none\nHost b\nHost c\n  IdentityFile ~/k\n");
        assert!(by(&i, "a").interactive && by(&i, "b").interactive && !by(&i, "c").interactive);
        let w: Vec<_> = i
            .report
            .warnings
            .iter()
            .filter(|w| w.contains("sem IdentityFile"))
            .collect();
        assert_eq!(w.len(), 1);
        assert!(w[0].starts_with("2 conexões"));
    }

    #[test]
    fn proxy_jump_to_another_host_becomes_a_jump_host() {
        let i = run("Host bastion\n  HostName 203.0.113.1\nHost inner\n  HostName 10.0.0.9\n  ProxyJump bastion\n");
        assert_eq!(
            by(&i, "inner").jump_host.as_deref(),
            Some("sshconfig:bastion")
        );
        assert_eq!(by(&i, "bastion").jump_host, None);
    }

    #[test]
    fn proxy_jump_written_as_user_at_host_port_matches_the_host_name() {
        let i = run("Host bastion\nHost inner\n  ProxyJump admin@bastion:2222\n");
        assert_eq!(
            by(&i, "inner").jump_host.as_deref(),
            Some("sshconfig:bastion")
        );
    }

    #[test]
    fn proxy_jump_with_several_hops_uses_the_last_and_warns() {
        let i = run("Host a\nHost b\nHost c\n  ProxyJump a,b\n");
        assert_eq!(by(&i, "c").jump_host.as_deref(), Some("sshconfig:b"));
        assert!(i.report.warnings.iter().any(|w| w.contains("2 saltos")));
    }

    #[test]
    fn proxy_jump_to_an_unknown_host_or_itself_is_ignored_with_a_warning() {
        let i = run("Host x\n  ProxyJump desconhecido\nHost y\n  ProxyJump y\n");
        assert_eq!(by(&i, "x").jump_host, None);
        assert_eq!(by(&i, "y").jump_host, None);
        assert_eq!(
            i.report
                .warnings
                .iter()
                .filter(|w| w.contains("ProxyJump"))
                .count(),
            2
        );
    }

    #[test]
    fn proxy_jump_none_and_proxy_command_are_handled() {
        let i = run("Host a\n  ProxyJump none\nHost b\n  ProxyCommand ssh -W %h:%p gw\nHost c\n  ProxyCommand none\n");
        assert_eq!(by(&i, "a").jump_host, None);
        assert!(i
            .report
            .warnings
            .iter()
            .any(|w| w.starts_with("b: ProxyCommand")));
        assert!(!i
            .report
            .warnings
            .iter()
            .any(|w| w.starts_with("c: ProxyCommand")));
    }

    #[test]
    fn match_blocks_are_ignored_and_reported_and_their_options_do_not_leak() {
        let i = run("Host a\nMatch host a user root\n  User forcado\nHost b\n");
        assert_eq!(by(&i, "a").user, "ana");
        assert!(i
            .report
            .warnings
            .iter()
            .any(|w| w.contains("Match host a user root")));
    }

    #[test]
    fn invalid_port_falls_back_to_22_with_a_warning() {
        let i = run("Host a\n  Port abc\nHost b\n  Port 0\nHost c\n  Port 70000\n");
        for n in ["a", "b", "c"] {
            assert_eq!(by(&i, n).port, 22);
        }
        assert_eq!(
            i.report
                .warnings
                .iter()
                .filter(|w| w.contains("inválida"))
                .count(),
            3
        );
    }

    #[test]
    fn missing_user_everywhere_is_reported() {
        let no_include = |_: &str| Vec::new();
        let i = parse(
            "Host a\n",
            &Env {
                home: None,
                default_user: None,
                include: &no_include,
            },
        );
        assert_eq!(by(&i, "a").user, "");
        assert!(i
            .report
            .warnings
            .iter()
            .any(|w| w.starts_with("a: sem usuário")));
    }

    #[test]
    fn include_is_read_in_place_and_nested_includes_are_bounded() {
        let inc = |p: &str| match p {
            "conf.d/*" => vec!["Host from-include\n  User inc\n".to_string()],
            "loop" => vec!["Include loop\nHost looped\n".to_string()],
            _ => vec![],
        };
        let env = Env {
            home: None,
            default_user: Some("ana"),
            include: &inc,
        };
        let i = parse("Include conf.d/*\nHost main\n", &env);
        assert_eq!(by(&i, "from-include").user, "inc");
        assert_eq!(conns(&i).len(), 2);
        let i = parse("Include loop\n", &env); // referência circular: não trava
        assert!(i
            .report
            .warnings
            .iter()
            .any(|w| w.contains("aninhado demais")));
    }

    #[test]
    fn duplicate_aliases_make_one_connection_and_an_empty_file_makes_none() {
        let i = run("Host a\n  HostName x\nHost a\n  HostName y\n");
        assert_eq!(conns(&i).len(), 1);
        assert_eq!(by(&i, "a").host, "x"); // o primeiro vale
        let empty = run("# só comentários\n\n");
        assert!(empty.roots.is_empty());
        assert_eq!(empty.report.imported, 0);
    }

    #[test]
    fn ids_are_stable_so_reimporting_merges_instead_of_duplicating() {
        assert_eq!(
            by(&run("Host a\n"), "a").id,
            by(&run("Host a\n  User x\n"), "a").id
        );
    }

    #[test]
    fn wildcard_matching_is_openssh_like() {
        for (p, t, ok) in [
            ("*", "qualquer", true),
            ("web-*", "web-01", true),
            ("web-*", "db-01", false),
            ("w?b", "web", true),
            ("w?b", "wb", false),
            ("*.corp", "a.b.corp", true),
            ("*.corp", "corp", false),
            ("WEB", "web", true),
            ("a*b*c", "aXXbYYc", true),
            ("a*b*c", "aXXbYY", false),
            ("", "", true),
            ("*", "", true),
        ] {
            assert_eq!(wildcard_match(p, t), ok, "{p:?} x {t:?}");
        }
    }

    #[test]
    fn include_expansion_resolves_relative_absolute_and_wildcards_in_order() {
        let dir = std::env::temp_dir().join(format!("sshcfg-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("conf.d")).unwrap();
        for f in [
            "conf.d/20-b.conf",
            "conf.d/10-a.conf",
            "conf.d/nota.txt",
            "outro",
        ] {
            std::fs::write(dir.join(f), "Host x\n").unwrap();
        }
        let names = |v: Vec<std::path::PathBuf>| {
            v.iter()
                .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
        };
        // Relativo à pasta do arquivo de configuração, com curinga, em ordem alfabética.
        assert_eq!(
            names(expand_include("conf.d/*.conf", &dir, None)),
            vec!["10-a.conf", "20-b.conf"]
        );
        // Arquivo sem curinga, caminho absoluto e `~`.
        assert_eq!(names(expand_include("outro", &dir, None)), vec!["outro"]);
        assert_eq!(
            names(expand_include(
                dir.join("outro").to_str().unwrap(),
                std::path::Path::new("/nada"),
                None
            )),
            vec!["outro"]
        );
        assert_eq!(
            names(expand_include(
                "~/outro",
                std::path::Path::new("/nada"),
                dir.to_str()
            )),
            vec!["outro"]
        );
        // Inexistente: nada, sem erro.
        assert!(expand_include("nao-existe", &dir, None).is_empty());
        assert!(expand_include("sumiu/*.conf", &dir, None).is_empty());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn load_from_path_reads_the_file_and_its_includes_from_disk() {
        let dir = std::env::temp_dir().join(format!("sshcfg-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("conf.d")).unwrap();
        std::fs::write(
            dir.join("config"),
            "Include conf.d/*\nHost principal\n  HostName 10.0.0.1\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("conf.d/extra"),
            "Host extra\n  HostName 10.0.0.2\n  User eu\n",
        )
        .unwrap();
        let i = load_from_path(&dir.join("config")).unwrap();
        assert_eq!(by(&i, "extra").host, "10.0.0.2");
        assert_eq!(by(&i, "principal").host, "10.0.0.1");
        assert!(load_from_path(&dir.join("nao-existe"))
            .unwrap_err()
            .contains("não foi possível ler"));
        std::fs::remove_dir_all(dir).ok();
    }
}
