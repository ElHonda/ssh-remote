//! Importador de `confCons.xml` / export do mRemoteNG (ConfVersion 2.6, AES-GCM).
//!
//! Formato de campo criptografado (base64): salt(16) || nonce(16) || ciphertext || tag(16),
//! chave = PBKDF2-HMAC-SHA1(senha, salt, KdfIterations, 32), salt usado como AAD.

use aes_gcm::aead::consts::U16;
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::aes::Aes256;
use aes_gcm::AesGcm;
use base64::{engine::general_purpose::STANDARD, Engine};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::collections::HashMap;

use crate::model::{
    AuthDefaults, AuthMethod, Connection, Folder, FolderDefaults, ImportReport, Inherit, Node,
    Protocol,
};
use crate::resolve::prune_unused_defaults;

type Aes256Gcm16 = AesGcm<Aes256, U16>;

/// Senha usada pelo mRemoteNG quando não há senha mestra.
pub const DEFAULT_MASTER_PASSWORD: &str = "mR3m";
// "ThisIsNotProtected" quando usa a senha padrão; "ThisIsProtected" com senha mestra própria.
const PROTECTED_SENTINELS: [&str; 2] = ["ThisIsNotProtected", "ThisIsProtected"];

#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    #[error("XML inválido: {0}")]
    Xml(String),
    #[error("senha mestra incorreta")]
    WrongMasterPassword,
    #[error("engine de criptografia não suportada: {0}")]
    UnsupportedEngine(String),
}

pub struct Import {
    pub roots: Vec<Node>,
    /// connection id -> senha em texto claro (destinada ao cofre; nunca logar).
    pub secrets: HashMap<String, String>,
    pub report: ImportReport,
}

pub fn decrypt_field(b64: &str, password: &str, iterations: u32) -> Option<String> {
    let data = STANDARD.decode(b64.trim()).ok()?;
    if data.len() < 48 {
        return None;
    }
    let (salt, rest) = data.split_at(16);
    let (nonce, ct) = rest.split_at(16);
    let mut key = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<sha1::Sha1>(password.as_bytes(), salt, iterations, &mut key);
    let cipher = Aes256Gcm16::new_from_slice(&key).ok()?;
    let plain = cipher
        .decrypt(nonce.into(), Payload { msg: ct, aad: salt })
        .ok()?;
    String::from_utf8(plain).ok()
}

/// Atributo booleano do mRemoteNG ("true"/"false").
fn flag(a: &HashMap<String, String>, key: &str) -> bool {
    a.get(key).is_some_and(|v| v.eq_ignore_ascii_case("true"))
}

fn attrs(e: &BytesStart) -> HashMap<String, String> {
    e.attributes()
        .flatten()
        .filter_map(|a| {
            let k = String::from_utf8_lossy(a.key.as_ref()).into_owned();
            let v = a.unescape_value().ok()?.into_owned();
            Some((k, v))
        })
        .collect()
}

pub fn import(xml: &str, master_password: Option<&str>) -> Result<Import, ImportError> {
    let master = master_password.unwrap_or(DEFAULT_MASTER_PASSWORD);
    let mut reader = Reader::from_str(xml);
    let mut report = ImportReport::default();
    let mut secrets = HashMap::new();
    let mut iterations = 1000u32;
    let mut stack: Vec<Folder> = vec![Folder {
        id: String::new(),
        name: String::new(),
        children: vec![],
        defaults: FolderDefaults::default(),
        color: None,
    }];

    loop {
        let ev = reader
            .read_event()
            .map_err(|e| ImportError::Xml(e.to_string()))?;
        let (e, is_empty) = match &ev {
            Event::Start(e) => (e, false),
            Event::Empty(e) => (e, true),
            Event::End(e) => {
                if e.local_name().as_ref() == b"Node" && stack.len() > 1 {
                    let f = stack.pop().unwrap();
                    stack.last_mut().unwrap().children.push(Node::Folder(f));
                }
                continue;
            }
            Event::Eof => break,
            _ => continue,
        };
        let a = attrs(e);
        match e.local_name().as_ref() {
            b"Connections" => {
                if let Some(engine) = a.get("EncryptionEngine") {
                    if engine != "AES" {
                        return Err(ImportError::UnsupportedEngine(engine.clone()));
                    }
                }
                iterations = a
                    .get("KdfIterations")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1000);
                if let Some(p) = a.get("Protected") {
                    if !decrypt_field(p, master, iterations)
                        .is_some_and(|v| PROTECTED_SENTINELS.contains(&v.as_str()))
                    {
                        return Err(ImportError::WrongMasterPassword);
                    }
                }
            }
            b"Node" => {
                let id = a
                    .get("Id")
                    .cloned()
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                let name = a.get("Name").cloned().unwrap_or_default();
                if a.get("Type").map(String::as_str) == Some("Container") {
                    // Valores da pasta que as conexões podem herdar (cada um só vale se a própria
                    // pasta não o herda de cima; nesse caso a pasta apenas deixa passar).
                    let mut defaults = FolderDefaults::default();
                    if !flag(&a, "InheritUsername") {
                        defaults.user = a.get("Username").filter(|u| !u.is_empty()).cloned();
                    }
                    if !flag(&a, "InheritPort") {
                        defaults.port = a.get("Port").and_then(|p| p.parse().ok());
                    }
                    if !flag(&a, "InheritPassword") {
                        let enc = a.get("Password").map(String::as_str).unwrap_or("");
                        if !enc.is_empty() {
                            if let Some(p) = decrypt_field(enc, master, iterations) {
                                secrets.insert(id.clone(), p);
                                defaults.auth = Some(AuthDefaults {
                                    method: AuthMethod::Password,
                                    key_path: None,
                                    secret_ref: Some(id.clone()),
                                });
                            }
                        }
                    }
                    let folder = Folder {
                        id,
                        name,
                        children: vec![],
                        defaults,
                        color: None,
                    };
                    if is_empty {
                        stack
                            .last_mut()
                            .unwrap()
                            .children
                            .push(Node::Folder(folder));
                    } else {
                        stack.push(folder);
                    }
                    continue;
                }
                let proto = a.get("Protocol").map(String::as_str).unwrap_or("");
                let protocol = match proto {
                    "SSH2" => Protocol::Ssh2,
                    "SSH1" => Protocol::Ssh1,
                    _ => {
                        report.skipped_non_ssh += 1;
                        continue;
                    }
                };
                if protocol == Protocol::Ssh1 {
                    report.unsupported_ssh1 += 1;
                }
                let enc = a.get("Password").map(String::as_str).unwrap_or("");
                let mut secret_ref = None;
                if !enc.is_empty() {
                    match decrypt_field(enc, master, iterations) {
                        Some(p) => {
                            secrets.insert(id.clone(), p);
                            secret_ref = Some(id.clone());
                            report.passwords_decrypted += 1;
                        }
                        None => report.passwords_failed += 1,
                    }
                }
                report.imported += 1;
                stack
                    .last_mut()
                    .unwrap()
                    .children
                    .push(Node::Connection(Connection {
                        id,
                        name,
                        host: a.get("Hostname").cloned().unwrap_or_default(),
                        port: a.get("Port").and_then(|p| p.parse().ok()).unwrap_or(22),
                        user: a.get("Username").cloned().unwrap_or_default(),
                        protocol,
                        description: a.get("Descr").cloned().unwrap_or_default(),
                        panel: a.get("Panel").cloned().unwrap_or_default(),
                        secret_ref,
                        key_path: None,
                        use_agent: false,
                        interactive: false,
                        jump_host: None,
                        auto_reconnect: false,
                        inherit: Inherit {
                            user: flag(&a, "InheritUsername"),
                            port: flag(&a, "InheritPort"),
                            auth: flag(&a, "InheritPassword"),
                            ..Default::default()
                        },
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
                    }));
            }
            _ => {}
        }
    }
    let mut roots = stack.pop().map(|f| f.children).unwrap_or_default();
    // O mRemoteNG grava valores em toda pasta; só ficam os que alguma conexão realmente herda.
    let kept_auth = prune_unused_defaults(&mut roots);
    let folder_ids = folder_ids(&roots);
    secrets.retain(|id, _| !folder_ids.contains(id) || kept_auth.contains(id));
    report.folder_defaults = count_folders_with_defaults(&roots);
    Ok(Import {
        roots,
        secrets,
        report,
    })
}

fn folder_ids(nodes: &[Node]) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    for n in nodes {
        if let Node::Folder(f) = n {
            out.insert(f.id.clone());
            out.extend(folder_ids(&f.children));
        }
    }
    out
}

fn count_folders_with_defaults(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .map(|n| match n {
            Node::Folder(f) => {
                usize::from(!f.defaults.is_empty()) + count_folders_with_defaults(&f.children)
            }
            Node::Connection(_) => 0,
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../../../tests/fixtures/mRemoteExport.docker.xml");

    #[test]
    fn imports_docker_fixture() {
        // Exemplo FICTÍCIO apontando para os servidores de teste do Docker (tests/fixtures).
        let imp = import(SAMPLE, None).expect("import");
        assert_eq!(imp.report.imported, 3);
        assert_eq!(imp.report.skipped_non_ssh, 1, "o nó RDP é ignorado");
        assert_eq!(imp.report.passwords_failed, 0);
        assert_eq!(
            imp.report.passwords_decrypted, 2,
            "as senhas das duas conexões com senha própria"
        );
        assert_eq!(imp.roots.len(), 2);
        let Node::Folder(f) = &imp.roots[0] else {
            panic!("esperava pasta")
        };
        assert_eq!(f.name, "Docker de teste");
        assert_eq!(f.children.len(), 2);
        // Aponta para o Docker de teste: bastião publicado e alvo interno.
        let hosts: Vec<(&str, u16)> = f
            .children
            .iter()
            .map(|n| match n {
                Node::Connection(c) => (c.host.as_str(), c.port),
                _ => panic!(),
            })
            .collect();
        assert_eq!(hosts, [("127.0.0.1", 2201), ("sshr-target", 22)]);
        // Não imprime segredos: só confere que não estão vazios.
        assert!(imp.secrets.values().all(|s| !s.is_empty()));
    }

    #[test]
    fn wrong_master_password_is_rejected() {
        assert!(matches!(
            import(SAMPLE, Some("errada")),
            Err(ImportError::WrongMasterPassword)
        ));
    }
}

#[cfg(test)]
mod inheritance_tests {
    use super::*;
    use crate::resolve::effective;
    use aes_gcm::aead::{Aead, KeyInit, Payload};

    /// Cifra no mesmo formato do mRemoteNG (inverso de `decrypt_field`).
    fn encrypt_field(plain: &str, password: &str, iterations: u32) -> String {
        let salt = [7u8; 16];
        let nonce = [9u8; 16];
        let mut key = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<sha1::Sha1>(password.as_bytes(), &salt, iterations, &mut key);
        let cipher = Aes256Gcm16::new_from_slice(&key).unwrap();
        let ct = cipher
            .encrypt(
                (&nonce).into(),
                Payload {
                    msg: plain.as_bytes(),
                    aad: &salt,
                },
            )
            .unwrap();
        let mut all = salt.to_vec();
        all.extend_from_slice(&nonce);
        all.extend(ct);
        STANDARD.encode(all)
    }

    #[test]
    fn encrypt_helper_roundtrips_with_the_real_decryptor() {
        assert_eq!(
            decrypt_field(&encrypt_field("segredo", "mR3m", 1000), "mR3m", 1000).as_deref(),
            Some("segredo")
        );
    }

    fn doc(body: &str) -> String {
        let protected = encrypt_field("ThisIsNotProtected", DEFAULT_MASTER_PASSWORD, 1000);
        format!(
            r#"<?xml version="1.0"?><mrng:Connections xmlns:mrng="http://mremoteng.org" Name="C" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="1000" Protected="{protected}">{body}</mrng:Connections>"#
        )
    }

    fn folder_xml(id: &str, attrs: &str, children: &str) -> String {
        format!(r#"<Node Name="dir-{id}" Type="Container" Id="{id}" {attrs}>{children}</Node>"#)
    }

    fn conn_xml(id: &str, attrs: &str) -> String {
        format!(
            r#"<Node Name="c-{id}" Type="Connection" Id="{id}" Hostname="h-{id}" Protocol="SSH2" Port="22" Username="proprio" {attrs} />"#
        )
    }

    fn only_folder(imp: &Import) -> &Folder {
        match &imp.roots[0] {
            Node::Folder(f) => f,
            _ => panic!("esperava pasta"),
        }
    }

    fn only_conn<'a>(f: &'a Folder, id: &str) -> &'a Connection {
        f.children
            .iter()
            .find_map(|n| match n {
                Node::Connection(c) if c.id == id => Some(c),
                _ => None,
            })
            .unwrap()
    }

    #[test]
    fn the_docker_fixture_keeps_only_the_defaults_a_child_inherits() {
        let imp = import(
            include_str!("../../../tests/fixtures/mRemoteExport.docker.xml"),
            None,
        )
        .unwrap();
        let f = only_folder(&imp);
        assert!(
            f.defaults.is_empty(),
            "a porta 3389 da pasta é ruído e deve ser podada: {:?}",
            f.defaults
        );
        for n in &f.children {
            let Node::Connection(c) = n else { panic!() };
            assert_eq!(c.inherit, Inherit::default(), "{}", c.name);
        }
        // A segunda pasta define usuário e senha, e a conexão de dentro herda os dois.
        let Node::Folder(herda) = &imp.roots[1] else {
            panic!()
        };
        assert_eq!(herda.defaults.user.as_deref(), Some("tester"));
        assert_eq!(
            herda
                .defaults
                .auth
                .as_ref()
                .and_then(|a| a.secret_ref.as_deref()),
            Some(herda.id.as_str())
        );
        assert_eq!(imp.report.folder_defaults, 1);
        let c = only_conn(herda, "22222222-2222-4222-8222-bbbbbbbbbbb1");
        assert!(c.inherit.user && c.inherit.auth && !c.inherit.port);
        let e = effective(&imp.roots, &c.id).unwrap();
        assert_eq!((e.user.value.as_str(), e.port.value), ("tester", 2201));
        // Senhas: as duas conexões e a da pasta herdada; nenhuma da pasta sem herdeiros.
        assert_eq!(imp.secrets.len(), 3);
        assert!(imp.secrets.contains_key(&herda.id));
        assert!(!imp.secrets.contains_key(&f.id));
    }

    #[test]
    fn user_and_port_are_inherited_from_the_folder_the_way_mremoteng_does() {
        let xml = doc(&folder_xml(
            "F",
            r#"Username="deploy" Port="2200" Protocol="RDP""#,
            &conn_xml("A", r#"InheritUsername="true" InheritPort="true""#),
        ));
        let imp = import(&xml, None).unwrap();
        let f = only_folder(&imp);
        assert_eq!(f.defaults.user.as_deref(), Some("deploy"));
        assert_eq!(f.defaults.port, Some(2200));
        let c = only_conn(f, "A");
        assert!(c.inherit.user && c.inherit.port && !c.inherit.auth);
        let e = effective(&imp.roots, "A").unwrap();
        assert_eq!((e.user.value.as_str(), e.port.value), ("deploy", 2200));
        assert_eq!(imp.report.folder_defaults, 1);
    }

    #[test]
    fn each_inherit_flag_maps_to_its_own_field_when_set_alone() {
        // Ligar um por vez: se dois flags fossem trocados entre si, ligá-los juntos esconderia o erro.
        let cases = [
            (
                "InheritUsername",
                Inherit {
                    user: true,
                    ..Default::default()
                },
            ),
            (
                "InheritPort",
                Inherit {
                    port: true,
                    ..Default::default()
                },
            ),
            (
                "InheritPassword",
                Inherit {
                    auth: true,
                    ..Default::default()
                },
            ),
        ];
        for (attr, expected) in cases {
            let xml = doc(&folder_xml(
                "F",
                r#"Username="u""#,
                &conn_xml("A", &format!(r#"{attr}="true""#)),
            ));
            let imp = import(&xml, None).unwrap();
            assert_eq!(
                only_conn(only_folder(&imp), "A").inherit,
                expected,
                "{attr}"
            );
        }
    }

    #[test]
    fn a_connection_that_does_not_inherit_keeps_its_own_values() {
        let xml = doc(&folder_xml(
            "F",
            r#"Username="deploy" Port="2200""#,
            &conn_xml("A", r#"InheritUsername="false" InheritPort="false""#),
        ));
        let imp = import(&xml, None).unwrap();
        let e = effective(&imp.roots, "A").unwrap();
        assert_eq!((e.user.value.as_str(), e.port.value), ("proprio", 22));
        assert!(
            only_folder(&imp).defaults.is_empty(),
            "ninguém herda: nada a guardar"
        );
    }

    #[test]
    fn folder_password_is_stored_under_the_folder_id_only_when_inherited() {
        let enc = encrypt_field("senha-da-pasta", DEFAULT_MASTER_PASSWORD, 1000);
        let inherited = doc(&folder_xml(
            "F",
            &format!(r#"Password="{enc}""#),
            &conn_xml("A", r#"InheritPassword="true""#),
        ));
        let imp = import(&inherited, None).unwrap();
        assert_eq!(
            imp.secrets.get("F").map(String::as_str),
            Some("senha-da-pasta")
        );
        let f = only_folder(&imp);
        let a = f.defaults.auth.as_ref().expect("auth da pasta");
        assert_eq!(
            (a.method, a.secret_ref.as_deref()),
            (AuthMethod::Password, Some("F"))
        );
        assert!(only_conn(f, "A").inherit.auth);

        let not_inherited = doc(&folder_xml(
            "F",
            &format!(r#"Password="{enc}""#),
            &conn_xml("A", r#"InheritPassword="false""#),
        ));
        let imp = import(&not_inherited, None).unwrap();
        assert!(
            !imp.secrets.contains_key("F"),
            "senha de pasta que ninguém herda não vai para o cofre"
        );
        assert!(only_folder(&imp).defaults.auth.is_none());
    }

    #[test]
    fn undecryptable_folder_password_is_dropped_without_failing_the_import() {
        let xml = doc(&folder_xml(
            "F",
            r#"Password="AAAA""#,
            &conn_xml("A", r#"InheritPassword="true""#),
        ));
        let imp = import(&xml, None).unwrap();
        assert!(imp.secrets.is_empty());
        assert!(only_folder(&imp).defaults.auth.is_none());
    }

    #[test]
    fn nested_folders_pass_through_when_the_inner_one_inherits_too() {
        let inner = folder_xml(
            "INNER",
            r#"Username="ignorado" InheritUsername="true""#,
            &conn_xml("A", r#"InheritUsername="true""#),
        );
        let xml = doc(&folder_xml("OUTER", r#"Username="raiz""#, &inner));
        let imp = import(&xml, None).unwrap();
        assert_eq!(effective(&imp.roots, "A").unwrap().user.value, "raiz");
        let Node::Folder(outer) = &imp.roots[0] else {
            panic!()
        };
        let Node::Folder(inner) = &outer.children[0] else {
            panic!()
        };
        assert_eq!(
            inner.defaults.user, None,
            "a pasta que herda de cima só deixa passar"
        );
        assert_eq!(outer.defaults.user.as_deref(), Some("raiz"));
    }

    #[test]
    fn inner_folder_with_its_own_value_shadows_the_outer_one() {
        let inner = folder_xml(
            "INNER",
            r#"Username="interno""#,
            &conn_xml("A", r#"InheritUsername="true""#),
        );
        let xml = doc(&folder_xml("OUTER", r#"Username="externo""#, &inner));
        let imp = import(&xml, None).unwrap();
        assert_eq!(effective(&imp.roots, "A").unwrap().user.value, "interno");
        let Node::Folder(outer) = &imp.roots[0] else {
            panic!()
        };
        assert_eq!(
            outer.defaults.user, None,
            "sombreado e sem outros filhos que o usem: podado"
        );
    }

    #[test]
    fn empty_folder_username_cannot_be_inherited_so_the_connection_keeps_its_own() {
        let xml = doc(&folder_xml(
            "F",
            r#"Username="""#,
            &conn_xml("A", r#"InheritUsername="true""#),
        ));
        let imp = import(&xml, None).unwrap();
        assert_eq!(effective(&imp.roots, "A").unwrap().user.value, "proprio");
    }

    #[test]
    fn flags_are_case_insensitive_and_garbage_means_false() {
        let xml = doc(&folder_xml(
            "F",
            r#"Username="u""#,
            &(conn_xml("A", r#"InheritUsername="True""#)
                + &conn_xml("B", r#"InheritUsername="sim""#)),
        ));
        let imp = import(&xml, None).unwrap();
        let f = only_folder(&imp);
        assert!(only_conn(f, "A").inherit.user);
        assert!(!only_conn(f, "B").inherit.user);
    }

    #[test]
    fn non_ssh_children_do_not_keep_defaults_alive() {
        let rdp = r#"<Node Name="r" Type="Connection" Id="R" Hostname="h" Protocol="RDP" Port="3389" InheritUsername="true" />"#;
        let xml = doc(&folder_xml("F", r#"Username="u""#, rdp));
        let imp = import(&xml, None).unwrap();
        assert_eq!(imp.report.skipped_non_ssh, 1);
        assert!(only_folder(&imp).defaults.is_empty());
    }

    #[test]
    fn many_folders_and_connections_import_consistently() {
        let mut body = String::new();
        for i in 0..200 {
            let kids: String = (0..10)
                .map(|j| {
                    conn_xml(
                        &format!("c{i}-{j}"),
                        if j % 2 == 0 {
                            r#"InheritUsername="true""#
                        } else {
                            ""
                        },
                    )
                })
                .collect();
            body += &folder_xml(&format!("f{i}"), &format!(r#"Username="u{i}""#), &kids);
        }
        let imp = import(&doc(&body), None).unwrap();
        assert_eq!(imp.report.imported, 2000);
        let all = crate::resolve::effective_all(&imp.roots);
        for i in 0..200 {
            for j in 0..10 {
                let u = &all[&format!("c{i}-{j}")].user.value;
                assert_eq!(
                    u,
                    &if j % 2 == 0 {
                        format!("u{i}")
                    } else {
                        "proprio".to_string()
                    }
                );
            }
        }
        assert_eq!(imp.report.folder_defaults, 200);
    }
}
