//! Exportar e importar as conexões no formato do próprio app (JSON), para backup e migração.
//!
//! **Senhas nunca saem nem entram por aqui.** Na exportação as referências ao cofre (`secret_ref`)
//! são removidas; na importação também, por segurança: um arquivo de terceiros não pode apontar uma
//! conexão para a senha de outra e fazer o app enviá-la a um servidor escolhido pelo autor do arquivo.

use crate::model::{Connection, Folder, Node};
use serde::{Deserialize, Serialize};

pub const FORMAT: &str = "ssh-remote-connections";
pub const VERSION: u32 = 1;
/// Tamanho máximo do arquivo aceito (evita carregar lixo gigante na memória).
pub const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
/// Profundidade máxima de pastas aninhadas (evita estouro de pilha com um arquivo hostil).
const MAX_DEPTH: usize = 32;

#[derive(Serialize, Deserialize)]
struct File {
    format: String,
    version: u32,
    roots: Vec<Node>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Counts {
    pub connections: usize,
    pub folders: usize,
}

pub fn count(nodes: &[Node]) -> Counts {
    let mut c = Counts::default();
    for n in nodes {
        match n {
            Node::Connection(_) => c.connections += 1,
            Node::Folder(f) => {
                c.folders += 1;
                let inner = count(&f.children);
                c.connections += inner.connections;
                c.folders += inner.folders;
            }
        }
    }
    c
}

/// Remove as referências ao cofre, em toda a árvore.
pub fn strip_secrets(nodes: &mut [Node]) {
    for n in nodes {
        match n {
            Node::Connection(c) => c.secret_ref = None,
            Node::Folder(f) => {
                if let Some(a) = f.defaults.auth.as_mut() {
                    a.secret_ref = None;
                }
                strip_secrets(&mut f.children);
            }
        }
    }
}

/// Remove os scripts de inicialização, em toda a árvore, e devolve quantos havia. Um arquivo de terceiros
/// nunca pode trazer comandos que o app digitaria em um servidor: quem importa reescreve o script.
pub fn strip_scripts(nodes: &mut [Node]) -> usize {
    let mut n = 0;
    for node in nodes {
        match node {
            Node::Connection(c) => {
                if c.startup_script
                    .take()
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    n += 1;
                }
            }
            Node::Folder(f) => {
                if f.defaults
                    .startup_script
                    .take()
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    n += 1;
                }
                n += strip_scripts(&mut f.children);
            }
        }
    }
    n
}

fn find<'a>(nodes: &'a [Node], id: &str) -> Option<&'a Node> {
    for n in nodes {
        if node_id(n) == id {
            return Some(n);
        }
        if let Node::Folder(f) = n {
            if let Some(found) = find(&f.children, id) {
                return Some(found);
            }
        }
    }
    None
}

fn node_id(n: &Node) -> &str {
    match n {
        Node::Connection(Connection { id, .. }) | Node::Folder(Folder { id, .. }) => id,
    }
}

/// JSON da árvore inteira, ou só do item `node_id` (com tudo o que há dentro dele).
pub fn export(roots: &[Node], node_id: Option<&str>) -> Result<(String, Counts), String> {
    let mut selected: Vec<Node> = match node_id {
        None => roots.to_vec(),
        Some(id) => vec![find(roots, id)
            .ok_or_else(|| "item não encontrado".to_string())?
            .clone()],
    };
    strip_secrets(&mut selected);
    let counts = count(&selected);
    let file = File {
        format: FORMAT.into(),
        version: VERSION,
        roots: selected,
    };
    let json = serde_json::to_string_pretty(&file).map_err(|e| e.to_string())?;
    Ok((json, counts))
}

fn depth(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .map(|n| match n {
            Node::Folder(f) => 1 + depth(&f.children),
            Node::Connection(_) => 1,
        })
        .max()
        .unwrap_or(0)
}

/// Lê e valida um arquivo exportado. Recusa outro formato, versão mais nova e árvores profundas
/// demais; descarta as referências de senha.
pub fn parse(text: &str) -> Result<Vec<Node>, String> {
    parse_counting(text).map(|(roots, _)| roots)
}

/// Como `parse`, e diz quantos scripts de inicialização foram descartados.
pub fn parse_counting(text: &str) -> Result<(Vec<Node>, usize), String> {
    let file: File = serde_json::from_str(text).map_err(|e| {
        // O serde_json recusa aninhamento fundo antes do nosso limite: mesma mensagem.
        if e.to_string().contains("recursion limit") {
            "o arquivo tem pastas aninhadas demais".to_string()
        } else {
            "este arquivo não é uma exportação do SSH Remote".to_string()
        }
    })?;
    if file.format != FORMAT {
        return Err("este arquivo não é uma exportação do SSH Remote".into());
    }
    if file.version > VERSION {
        return Err(format!(
            "o arquivo foi gerado por uma versão mais nova do aplicativo (formato {}); atualize o SSH Remote",
            file.version
        ));
    }
    if depth(&file.roots) > MAX_DEPTH {
        return Err("o arquivo tem pastas aninhadas demais".into());
    }
    let mut roots = file.roots;
    strip_secrets(&mut roots);
    let scripts = strip_scripts(&mut roots);
    Ok((roots, scripts))
}

/// Lê o arquivo do disco, com limite de tamanho.
pub fn load(path: &std::path::Path) -> Result<Vec<Node>, String> {
    load_counting(path).map(|(roots, _)| roots)
}

/// Como `load`, e diz quantos scripts de inicialização foram descartados.
pub fn load_counting(path: &std::path::Path) -> Result<(Vec<Node>, usize), String> {
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("não foi possível ler {}: {e}", path.display()))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err("o arquivo é grande demais para ser uma exportação de conexões".into());
    }
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("não foi possível ler {}: {e}", path.display()))?;
    parse_counting(&text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AuthDefaults, AuthMethod, FolderDefaults, Inherit, Protocol};

    fn conn(id: &str, secret: Option<&str>) -> Node {
        Node::Connection(Connection {
            id: id.into(),
            name: format!("conn-{id}"),
            host: format!("{id}.example"),
            port: 2222,
            user: "ana".into(),
            protocol: Protocol::Ssh2,
            description: "d".into(),
            panel: String::new(),
            secret_ref: secret.map(str::to_string),
            key_path: Some("/k".into()),
            use_agent: false,
            interactive: true,
            jump_host: Some("outro".into()),
            auto_reconnect: true,
            inherit: Inherit {
                user: true,
                ..Default::default()
            },
            color: Some("blue".into()),
            terminal_mouse: Some("putty".into()),
            terminal_clipboard: None,
            terminal_force_select: None,
            session_log: Some(false),
            log_format: Some("raw".into()),
            log_cleanup: true,
            startup_script: None,
            terminal_scheme: None,
            forwards: vec![],
        })
    }

    fn folder(id: &str, secret: Option<&str>, children: Vec<Node>) -> Node {
        Node::Folder(Folder {
            id: id.into(),
            name: format!("dir-{id}"),
            children,
            defaults: FolderDefaults {
                user: Some("deploy".into()),
                auth: Some(AuthDefaults {
                    method: AuthMethod::Password,
                    key_path: None,
                    secret_ref: secret.map(str::to_string),
                }),
                ..Default::default()
            },
            color: Some("red".into()),
        })
    }

    fn sample() -> Vec<Node> {
        vec![
            folder(
                "p",
                Some("p"),
                vec![
                    conn("a", Some("a")),
                    folder("q", None, vec![conn("b", None)]),
                ],
            ),
            conn("c", Some("c")),
        ]
    }

    fn all_secret_refs(nodes: &[Node], out: &mut Vec<String>) {
        for n in nodes {
            match n {
                Node::Connection(c) => out.extend(c.secret_ref.clone()),
                Node::Folder(f) => {
                    out.extend(f.defaults.auth.as_ref().and_then(|a| a.secret_ref.clone()));
                    all_secret_refs(&f.children, out);
                }
            }
        }
    }

    #[test]
    fn export_never_contains_secret_references_or_passwords() {
        let (json, _) = export(&sample(), None).unwrap();
        // Toda chave `secret_ref` que sobrar no arquivo tem de ser nula.
        fn only_nulls(v: &serde_json::Value) -> bool {
            match v {
                serde_json::Value::Object(m) => m.iter().all(|(k, v)| {
                    if k == "secret_ref" {
                        v.is_null()
                    } else {
                        only_nulls(v)
                    }
                }),
                serde_json::Value::Array(a) => a.iter().all(only_nulls),
                _ => true,
            }
        }
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(
            only_nulls(&parsed),
            "nenhuma referência de senha no arquivo"
        );
    }

    #[test]
    fn roundtrip_keeps_everything_except_secrets() {
        let original = sample();
        let (json, counts) = export(&original, None).unwrap();
        assert_eq!(
            counts,
            Counts {
                connections: 3,
                folders: 2
            }
        );
        let back = parse(&json).unwrap();
        let mut expected = original.clone();
        strip_secrets(&mut expected);
        assert_eq!(
            back, expected,
            "cor, jump host, herança, chave, porta… tudo preservado"
        );
    }

    #[test]
    fn exporting_one_folder_takes_its_subtree_only() {
        let (json, counts) = export(&sample(), Some("q")).unwrap();
        assert_eq!(
            counts,
            Counts {
                connections: 1,
                folders: 1
            }
        );
        let back = parse(&json).unwrap();
        assert_eq!(back.len(), 1);
        assert!(matches!(&back[0], Node::Folder(f) if f.id == "q"));
        assert!(export(&sample(), Some("nao-existe")).is_err());
    }

    #[test]
    fn a_hostile_file_cannot_point_connections_at_other_peoples_passwords() {
        let evil = r#"{"format":"ssh-remote-connections","version":1,"roots":[
            {"kind":"connection","id":"x","name":"x","host":"atacante.example","port":22,"user":"u",
             "protocol":"ssh2","secret_ref":"id-da-senha-da-producao"}]}"#;
        let roots = parse(evil).unwrap();
        let mut refs = vec![];
        all_secret_refs(&roots, &mut refs);
        assert!(refs.is_empty(), "a referência foi descartada: {refs:?}");
    }

    #[test]
    fn folder_default_password_references_are_dropped_on_import_too() {
        let evil = r#"{"format":"ssh-remote-connections","version":1,"roots":[
            {"kind":"folder","id":"f","name":"f","children":[],
             "defaults":{"auth":{"method":"password","secret_ref":"senha-alheia"}}}]}"#;
        let mut refs = vec![];
        all_secret_refs(&parse(evil).unwrap(), &mut refs);
        assert!(refs.is_empty());
    }

    #[test]
    fn startup_scripts_are_exported_but_never_imported() {
        let mut c = conn("a", None);
        if let Node::Connection(c) = &mut c {
            c.startup_script = Some("cd /var/log\nls".into());
        }
        let mut f = Folder {
            id: "f".into(),
            name: "pasta".into(),
            children: vec![conn("b", None)],
            defaults: FolderDefaults {
                startup_script: Some("export X=1".into()),
                ..Default::default()
            },
            color: None,
        };
        if let Node::Connection(b) = &mut f.children[0] {
            b.startup_script = Some("   ".into()); // só espaços: não conta como script
        }
        let (json, _) = export(&[c, Node::Folder(f)], None).unwrap();
        assert!(
            json.contains("cd /var/log"),
            "a exportação mantém o script (backup do próprio usuário)"
        );
        let (roots, dropped) = parse_counting(&json).unwrap();
        assert_eq!(
            dropped, 2,
            "script da conexão e da pasta; o de espaços não conta"
        );
        let again = serde_json::to_string(&roots).unwrap();
        assert!(!again.contains("startup_script\":\""), "{again}");
    }

    #[test]
    fn wrong_format_newer_version_and_garbage_are_refused_with_clear_messages() {
        assert!(parse("isto não é json")
            .unwrap_err()
            .contains("não é uma exportação"));
        assert!(parse(r#"{"format":"outra-coisa","version":1,"roots":[]}"#)
            .unwrap_err()
            .contains("não é uma exportação"));
        assert!(parse(r#"{"roots":[]}"#)
            .unwrap_err()
            .contains("não é uma exportação"));
        let newer =
            parse(r#"{"format":"ssh-remote-connections","version":99,"roots":[]}"#).unwrap_err();
        assert!(newer.contains("versão mais nova"), "{newer}");
        // O arquivo do mRemoteNG (XML) tampouco passa por aqui.
        assert!(parse("<?xml version=\"1.0\"?><Connections/>").is_err());
    }

    #[test]
    fn absurdly_deep_trees_are_refused_instead_of_overflowing_the_stack() {
        let mut node = conn("folha", None);
        for i in 0..(MAX_DEPTH + 5) {
            node = folder(&format!("f{i}"), None, vec![node]);
        }
        let (json, _) = export(&[node], None).unwrap();
        assert!(parse(&json).unwrap_err().contains("aninhadas demais"));
    }

    #[test]
    fn load_enforces_the_size_limit_and_reports_missing_files() {
        let dir = std::env::temp_dir().join(format!("native-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ok = dir.join("ok.json");
        std::fs::write(&ok, export(&sample(), None).unwrap().0).unwrap();
        assert_eq!(
            count(&load(&ok).unwrap()),
            Counts {
                connections: 3,
                folders: 2
            }
        );
        assert!(load(&dir.join("nao-existe.json"))
            .unwrap_err()
            .contains("não foi possível ler"));
        let big = dir.join("big.json");
        let f = std::fs::File::create(&big).unwrap();
        f.set_len(MAX_FILE_BYTES + 1).unwrap();
        assert!(load(&big).unwrap_err().contains("grande demais"));
        std::fs::remove_dir_all(dir).ok();
    }
}
