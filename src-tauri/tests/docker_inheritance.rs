//! Herança de pastas ponta a ponta: a árvore vira um alvo real (`build_target`) e conecta nos
//! contêineres Docker. As conexões têm credenciais PRÓPRIAS erradas; só a herança correta autentica.
//! Rode com `mise run test:docker`.

use ssh_remote_lib::model::*;
use ssh_remote_lib::ssh::session::{open_shell, probe, Input, Output, SshError};
use ssh_remote_lib::target::build_target;
use ssh_remote_lib::vault::Vault;
use std::collections::HashMap;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::time::timeout;

fn env(k: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| panic!("{k} não definida (use `mise run test:docker`)"))
}

fn jump_port() -> u16 {
    env("SSHR_JUMP_PORT").parse().unwrap()
}

fn known() -> HashMap<String, String> {
    HashMap::from([
        (format!("127.0.0.1:{}", jump_port()), env("SSHR_JUMP_FP")),
        ("sshr-target:22".to_string(), env("SSHR_TARGET_FP")),
    ])
}

struct TempVault(Vault, std::path::PathBuf);
impl Drop for TempVault {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.1);
    }
}
fn vault(secrets: &[(&str, &str)]) -> TempVault {
    let dir = std::env::temp_dir().join(format!("inherit-docker-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut v = Vault::open(&dir.join("vault.json"), "pw").unwrap();
    v.set_many(
        secrets
            .iter()
            .map(|(k, val)| (k.to_string(), val.to_string()))
            .collect(),
    )
    .unwrap();
    TempVault(v, dir)
}

/// Conexão com credenciais PRÓPRIAS erradas (usuário e senha que o servidor recusa).
fn wrong_conn(id: &str, host: &str, port: u16) -> Connection {
    Connection {
        id: id.into(),
        name: id.into(),
        host: host.into(),
        port,
        user: "usuario-errado".into(),
        protocol: Protocol::Ssh2,
        description: String::new(),
        panel: String::new(),
        secret_ref: Some("senha-errada".into()),
        key_path: None,
        use_agent: false,
        interactive: false,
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
    }
}

fn folder(id: &str, defaults: FolderDefaults, children: Vec<Node>) -> Node {
    Node::Folder(Folder {
        id: id.into(),
        name: id.into(),
        children,
        defaults,
        color: None,
    })
}

fn good_defaults() -> FolderDefaults {
    FolderDefaults {
        user: Some("tester".into()),
        auth: Some(AuthDefaults {
            method: AuthMethod::Password,
            key_path: None,
            secret_ref: Some("senha-boa".into()),
        }),
        ..Default::default()
    }
}

fn secrets() -> TempVault {
    vault(&[("senha-boa", "tester-pass"), ("senha-errada", "nao-e-essa")])
}

#[tokio::test]
#[ignore]
async fn connection_authenticates_only_thanks_to_the_inherited_user_and_password() {
    let v = secrets();
    let mut c = wrong_conn("app", "127.0.0.1", jump_port());
    // Sem herdar: credenciais próprias erradas -> recusado.
    let own = vec![folder(
        "f",
        good_defaults(),
        vec![Node::Connection(c.clone())],
    )];
    let t = build_target(&own, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(probe(&t).await, Err(SshError::AuthFailed));

    // Herdando usuário e autenticação da pasta -> autentica.
    c.inherit.user = true;
    c.inherit.auth = true;
    let inh = vec![folder("f", good_defaults(), vec![Node::Connection(c)])];
    let t = build_target(&inh, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(t.user, "tester");
    assert_eq!(probe(&t).await, Ok(()));
}

#[tokio::test]
#[ignore]
async fn only_the_inherited_fields_are_replaced() {
    let v = secrets();
    // Herda o usuário mas NÃO a senha: a senha própria (errada) continua valendo -> recusado.
    let mut c = wrong_conn("app", "127.0.0.1", jump_port());
    c.inherit.user = true;
    let tree = vec![folder("f", good_defaults(), vec![Node::Connection(c)])];
    let t = build_target(&tree, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(t.user, "tester");
    assert_eq!(probe(&t).await, Err(SshError::AuthFailed));
}

#[tokio::test]
#[ignore]
async fn the_nearest_folder_wins_over_an_outer_one() {
    let v = secrets();
    let mut c = wrong_conn("app", "127.0.0.1", jump_port());
    c.inherit.user = true;
    c.inherit.auth = true;
    // Pasta externa tem credenciais boas; a interna sobrescreve o usuário com um errado.
    let inner_bad_user = FolderDefaults {
        user: Some("outro".into()),
        ..Default::default()
    };
    let tree = vec![folder(
        "externa",
        good_defaults(),
        vec![folder(
            "interna",
            inner_bad_user,
            vec![Node::Connection(c.clone())],
        )],
    )];
    let t = build_target(&tree, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(t.user, "outro");
    assert_eq!(probe(&t).await, Err(SshError::AuthFailed));

    // Pasta intermediária que não define nada deixa passar as credenciais da externa.
    let tree = vec![folder(
        "externa",
        good_defaults(),
        vec![folder(
            "meio",
            Default::default(),
            vec![Node::Connection(c)],
        )],
    )];
    let t = build_target(&tree, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(probe(&t).await, Ok(()));
}

#[tokio::test]
#[ignore]
async fn jump_host_inherited_from_the_folder_reaches_the_internal_target() {
    let v = vault(&[("senha-boa", "tester-pass"), ("senha-errada", "x")]);
    // O bastião está DENTRO da pasta que o define como salto padrão (não passa por si mesmo).
    let mut bastion = wrong_conn("bastiao", "127.0.0.1", jump_port());
    bastion.inherit = Inherit {
        user: true,
        auth: true,
        jump_host: true,
        ..Default::default()
    };
    // O alvo só existe na rede Docker (host "sshr-target"): sem salto não resolve.
    let mut internal = wrong_conn("interno", "sshr-target", 22);
    internal.inherit = Inherit {
        user: true,
        auth: true,
        jump_host: true,
        ..Default::default()
    };
    let mut defaults = good_defaults();
    defaults.jump_host = Some("bastiao".into());
    let tree = vec![folder(
        "lab",
        defaults,
        vec![Node::Connection(bastion), Node::Connection(internal)],
    )];

    let t = build_target(&tree, &known(), Some(&v.0), "interno", None).unwrap();
    assert_eq!(t.via.len(), 1);
    assert_eq!(t.via[0].host, "127.0.0.1");
    assert_eq!(probe(&t).await, Ok(()), "alvo interno via salto herdado");

    // O bastião em si conecta direto (suprimiu o salto herdado para si mesmo).
    let b = build_target(&tree, &known(), Some(&v.0), "bastiao", None).unwrap();
    assert!(b.via.is_empty());
    assert_eq!(probe(&b).await, Ok(()));

    // E dá um shell de verdade no alvo, passando pelo salto.
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = timeout(Duration::from_secs(20), open_shell(t, 80, 24, otx))
        .await
        .unwrap()
        .unwrap();
    tx.send(Input::Data(b"echo herdado-$((6*7)); exit\n".to_vec()))
        .unwrap();
    let mut all = Vec::new();
    timeout(Duration::from_secs(20), async {
        while let Some(o) = orx.recv().await {
            match o {
                Output::Data(d) => all.extend(d),
                Output::Closed(_) => break,
                Output::Forwards(_) => {}
            }
        }
    })
    .await
    .unwrap();
    assert!(String::from_utf8_lossy(&all).contains("herdado-42"));
}

#[tokio::test]
#[ignore]
async fn inheriting_the_port_changes_where_it_connects_and_which_fingerprint_is_checked() {
    let v = secrets();
    // A conexão aponta a porta 9 (errada); herda a porta certa da pasta.
    let mut c = wrong_conn("app", "127.0.0.1", 9);
    c.inherit = Inherit {
        user: true,
        port: true,
        auth: true,
        ..Default::default()
    };
    let mut d = good_defaults();
    d.port = Some(jump_port());
    let tree = vec![folder("f", d, vec![Node::Connection(c.clone())])];
    let t = build_target(&tree, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(t.port, jump_port());
    assert_eq!(
        t.known_fingerprint.as_deref(),
        Some(env("SSHR_JUMP_FP").as_str()),
        "fingerprint da porta herdada"
    );
    assert_eq!(probe(&t).await, Ok(()));

    // Sem herdar a porta: vai na 9 e falha ao conectar (não por autenticação).
    c.inherit.port = false;
    let tree = vec![folder("f", good_defaults(), vec![Node::Connection(c)])];
    let t = build_target(&tree, &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(t.port, 9);
    assert!(matches!(probe(&t).await, Err(SshError::Other(_))));
}

#[tokio::test]
#[ignore]
async fn moving_a_connection_to_another_folder_changes_its_credentials() {
    let v = secrets();
    let mut c = wrong_conn("app", "127.0.0.1", jump_port());
    c.inherit.user = true;
    c.inherit.auth = true;
    let good = folder("boa", good_defaults(), vec![]);
    let bad = folder(
        "ruim",
        FolderDefaults {
            user: Some("fulano".into()),
            ..good_defaults()
        },
        vec![],
    );
    let place = |into_good: bool| {
        let (mut g, mut b) = (good.clone(), bad.clone());
        let target = if into_good { &mut g } else { &mut b };
        if let Node::Folder(f) = target {
            f.children.push(Node::Connection(c.clone()));
        }
        vec![g, b]
    };
    let t = build_target(&place(true), &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(probe(&t).await, Ok(()));
    let t = build_target(&place(false), &known(), Some(&v.0), "app", None).unwrap();
    assert_eq!(t.user, "fulano");
    assert_eq!(probe(&t).await, Err(SshError::AuthFailed));
}
