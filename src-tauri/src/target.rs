//! Monta o alvo de conexão (com a cadeia de jump hosts) a partir do valor EFETIVO de cada
//! conexão: usuário, porta, autenticação e jump host podem vir da própria conexão ou de pastas.

use crate::model::{AuthMethod, Connection, Node, Protocol};
use crate::resolve::{effective, find_with_path, Effective};
use crate::ssh::session::{Auth, Keepalive, Target};
use crate::store::KnownHosts;
use crate::vault::Vault;

pub const MAX_HOPS: usize = 8;

#[derive(Debug, Clone, PartialEq)]
pub enum TargetError {
    NotFound,
    JumpNotFound(String),
    /// SSH-1 foi removido do OpenSSH 7.6.
    Ssh1(String),
    /// Conexão WSL: abre um shell local, não uma sessão SSH.
    Wsl(String),
    VaultLocked,
    NoPassword(String),
    NoUser(String),
    KeyWithoutPath(String),
    JumpCycle,
    TooManyHops,
}

impl std::fmt::Display for TargetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TargetError::NotFound => write!(f, "conexão não encontrada"),
            TargetError::JumpNotFound(id) => write!(f, "jump host não encontrado ({id})"),
            TargetError::Ssh1(name) => write!(
                f,
                "{name}: SSH-1 não é suportado (removido do OpenSSH 7.6); use SSH-2"
            ),
            TargetError::VaultLocked => write!(f, "cofre bloqueado"),
            TargetError::NoPassword(name) => {
                write!(
                    f,
                    "{name}: sem senha salva; edite a conexão (ou a pasta) para definir uma"
                )
            }
            TargetError::Wsl(name) => write!(f, "{name}: é uma distribuição WSL (não usa SSH)"),
            TargetError::NoUser(name) => write!(f, "{name}: sem usuário definido"),
            TargetError::KeyWithoutPath(name) => {
                write!(f, "{name}: autenticação por chave sem caminho da chave")
            }
            TargetError::JumpCycle => write!(f, "ciclo na cadeia de jump hosts"),
            TargetError::TooManyHops => write!(f, "cadeia de jump hosts longa demais"),
        }
    }
}

fn build_one(
    c: &Connection,
    eff: &Effective,
    vault: Option<&Vault>,
    known_hosts: &KnownHosts,
    passphrase: Option<String>,
) -> Result<Target, TargetError> {
    if c.protocol == Protocol::Ssh1 {
        return Err(TargetError::Ssh1(c.name.clone()));
    }
    if c.protocol == Protocol::Wsl {
        return Err(TargetError::Wsl(c.name.clone()));
    }
    let user = eff.user.value.trim();
    if user.is_empty() {
        return Err(TargetError::NoUser(c.name.clone()));
    }
    let a = &eff.auth.value;
    let auth = match a.method {
        AuthMethod::Agent => Auth::Agent,
        // Senha guardada (se houver e o cofre estiver aberto) responde sozinha ao 1º pedido de senha;
        // o resto (código do 2FA…) é perguntado ao usuário. Sem senha guardada, tudo é perguntado.
        AuthMethod::Interactive => Auth::Interactive {
            password: vault
                .and_then(|v| a.secret_ref.as_deref().and_then(|r| v.get(r)))
                .map(str::to_string),
            prompter: None,
        },
        AuthMethod::Key => Auth::Key {
            path: a
                .key_path
                .clone()
                .ok_or_else(|| TargetError::KeyWithoutPath(c.name.clone()))?,
            passphrase,
        },
        AuthMethod::Password => {
            let vault = vault.ok_or(TargetError::VaultLocked)?;
            let pw = a
                .secret_ref
                .as_deref()
                .and_then(|r| vault.get(r))
                .ok_or_else(|| TargetError::NoPassword(c.name.clone()))?;
            Auth::Password(pw.to_string())
        }
    };
    let port = eff.port.value;
    Ok(Target {
        host: eff.host.value.clone(),
        port,
        user: user.to_string(),
        auth,
        known_fingerprint: known_hosts
            .get(&format!("{}:{}", eff.host.value, port))
            .cloned(),
        via: vec![],
        keepalive: Keepalive::default(),
        forwards: vec![],
    })
}

/// Alvo de `conn_id`. A passphrase vale só para o destino final (os saltos usam as suas próprias).
pub fn build_target(
    roots: &[Node],
    known_hosts: &KnownHosts,
    vault: Option<&Vault>,
    conn_id: &str,
    passphrase: Option<String>,
) -> Result<Target, TargetError> {
    let (dest, _) = find_with_path(roots, conn_id).ok_or(TargetError::NotFound)?;
    let dest_eff = effective(roots, conn_id).ok_or(TargetError::NotFound)?;
    let mut target = build_one(dest, &dest_eff, vault, known_hosts, passphrase)?;
    target.forwards = dest.forwards.clone();

    // Do destino para trás; no fim a lista é invertida para a ordem de conexão.
    let mut chain: Vec<Target> = Vec::new();
    let mut seen = vec![dest.id.clone()];
    let mut next = dest_eff.jump_host.value.clone();
    while let Some(id) = next {
        if seen.contains(&id) {
            return Err(TargetError::JumpCycle);
        }
        if chain.len() >= MAX_HOPS {
            return Err(TargetError::TooManyHops);
        }
        let (hop, _) =
            find_with_path(roots, &id).ok_or_else(|| TargetError::JumpNotFound(id.clone()))?;
        let hop_eff = effective(roots, &id).ok_or_else(|| TargetError::JumpNotFound(id.clone()))?;
        chain.push(build_one(hop, &hop_eff, vault, known_hosts, None)?);
        seen.push(id);
        next = hop_eff.jump_host.value;
    }
    chain.reverse();
    target.via = chain;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AuthDefaults, FolderDefaults, Inherit};
    use crate::resolve::testkit::*;
    use std::collections::HashMap;

    struct TempVault {
        vault: Vault,
        dir: std::path::PathBuf,
    }
    impl Drop for TempVault {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }
    fn vault_with(secrets: &[(&str, &str)]) -> TempVault {
        let dir = std::env::temp_dir().join(format!("target-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut vault = Vault::open(&dir.join("vault.json"), "pw").unwrap();
        vault
            .set_many(
                secrets
                    .iter()
                    .map(|(k, v)| (k.to_string(), v.to_string()))
                    .collect(),
            )
            .unwrap();
        TempVault { vault, dir }
    }

    fn none() -> KnownHosts {
        HashMap::new()
    }

    fn with_pw(id: &str, secret: &str) -> Connection {
        let mut c = conn(id);
        c.secret_ref = Some(secret.into());
        c
    }

    fn node(c: Connection) -> Node {
        Node::Connection(c)
    }

    #[test]
    fn plain_connection_uses_its_own_values_and_known_fingerprint() {
        let v = vault_with(&[("s", "segredo")]);
        let mut c = with_pw("c", "s");
        c.port = 2222;
        let tree = vec![node(c)];
        let known = HashMap::from([("c.example:2222".to_string(), "SHA256:x".to_string())]);
        let t = build_target(&tree, &known, Some(&v.vault), "c", None).unwrap();
        assert_eq!(
            (t.host.as_str(), t.port, t.user.as_str()),
            ("c.example", 2222, "own-user")
        );
        assert!(matches!(t.auth, Auth::Password(ref p) if p == "segredo"));
        assert_eq!(t.known_fingerprint.as_deref(), Some("SHA256:x"));
        assert!(t.via.is_empty());
    }

    #[test]
    fn user_port_and_password_inherited_from_the_folder() {
        let v = vault_with(&[("folder-secret", "da-pasta")]);
        let mut c = conn("c");
        c.user = "ignorado".into();
        c.inherit = Inherit {
            user: true,
            port: true,
            auth: true,
            ..Default::default()
        };
        let d = FolderDefaults {
            user: Some("deploy".into()),
            port: Some(2200),
            auth: Some(password_auth("folder-secret")),
            ..Default::default()
        };
        let tree = vec![folder("f", d, vec![node(c)])];
        let known = HashMap::from([(
            "c.example:2200".to_string(),
            "SHA256:porta-herdada".to_string(),
        )]);
        let t = build_target(&tree, &known, Some(&v.vault), "c", None).unwrap();
        assert_eq!((t.user.as_str(), t.port), ("deploy", 2200));
        assert!(matches!(t.auth, Auth::Password(ref p) if p == "da-pasta"));
        assert_eq!(
            t.known_fingerprint.as_deref(),
            Some("SHA256:porta-herdada"),
            "fingerprint usa a porta EFETIVA"
        );
    }

    #[test]
    fn password_auth_needs_an_unlocked_vault_but_key_and_agent_do_not() {
        let pw = vec![node(with_pw("c", "s"))];
        assert_eq!(
            build_target(&pw, &none(), None, "c", None).unwrap_err(),
            TargetError::VaultLocked
        );

        let mut k = conn("k");
        k.key_path = Some("/k".into());
        let mut a = conn("a");
        a.use_agent = true;
        let tree = vec![node(k), node(a)];
        assert!(matches!(
            build_target(&tree, &none(), None, "k", None).unwrap().auth,
            Auth::Key { .. }
        ));
        assert!(matches!(
            build_target(&tree, &none(), None, "a", None).unwrap().auth,
            Auth::Agent
        ));
    }

    #[test]
    fn missing_secret_is_a_clear_error() {
        let v = vault_with(&[]);
        let tree = vec![node(with_pw("c", "inexistente")), node(conn("sem-ref"))];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "c", None).unwrap_err(),
            TargetError::NoPassword("conn-c".into())
        );
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "sem-ref", None).unwrap_err(),
            TargetError::NoPassword("conn-sem-ref".into())
        );
    }

    #[test]
    fn inherited_key_and_agent_replace_the_connections_own_password() {
        let mut c = with_pw("c", "meu");
        c.inherit.auth = true;
        let key = FolderDefaults {
            auth: Some(AuthDefaults {
                method: AuthMethod::Key,
                key_path: Some("/pasta/id".into()),
                secret_ref: None,
            }),
            ..Default::default()
        };
        let tree = vec![folder("f", key, vec![node(c.clone())])];
        let t = build_target(&tree, &none(), None, "c", Some("frase".into())).unwrap();
        assert!(
            matches!(t.auth, Auth::Key { ref path, passphrase: Some(ref p) } if path == "/pasta/id" && p == "frase")
        );

        let agent = FolderDefaults {
            auth: Some(AuthDefaults {
                method: AuthMethod::Agent,
                key_path: None,
                secret_ref: None,
            }),
            ..Default::default()
        };
        let tree = vec![folder("f", agent, vec![node(c)])];
        assert!(matches!(
            build_target(&tree, &none(), None, "c", None).unwrap().auth,
            Auth::Agent
        ));
    }

    #[test]
    fn the_target_uses_the_host_completed_by_the_folder_and_its_known_key() {
        let mut c = conn("c");
        c.host = "21".into();
        c.port = 22;
        c.user = "ana".into();
        c.use_agent = true;
        c.inherit.host = true;
        let d = FolderDefaults {
            host_prefix: Some("10.51.10.".into()),
            ..Default::default()
        };
        let tree = vec![folder("f", d, vec![node(c)])];
        let mut known = none();
        known.insert("10.51.10.21:22".into(), "SHA256:abc".into());
        let t = build_target(&tree, &known, None, "c", None).unwrap();
        assert_eq!(t.host, "10.51.10.21");
        assert_eq!(t.known_fingerprint.as_deref(), Some("SHA256:abc"));
    }

    #[test]
    fn key_auth_without_a_path_is_an_error() {
        let mut c = conn("c");
        c.inherit.auth = true;
        let d = FolderDefaults {
            auth: Some(AuthDefaults {
                method: AuthMethod::Key,
                key_path: None,
                secret_ref: None,
            }),
            ..Default::default()
        };
        let tree = vec![folder("f", d, vec![node(c)])];
        assert_eq!(
            build_target(&tree, &none(), None, "c", None).unwrap_err(),
            TargetError::KeyWithoutPath("conn-c".into())
        );
    }

    #[test]
    fn empty_user_is_reported_instead_of_trying_an_anonymous_login() {
        let v = vault_with(&[("s", "x")]);
        let mut c = with_pw("c", "s");
        c.user = "  ".into();
        let tree = vec![node(c)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "c", None).unwrap_err(),
            TargetError::NoUser("conn-c".into())
        );
    }

    #[test]
    fn passphrase_applies_only_to_the_destination_not_to_hops() {
        let mut hop = conn("hop");
        hop.key_path = Some("/hop".into());
        let mut dest = conn("dest");
        dest.key_path = Some("/dest".into());
        dest.jump_host = Some("hop".into());
        let tree = vec![node(hop), node(dest)];
        let t = build_target(&tree, &none(), None, "dest", Some("p".into())).unwrap();
        assert!(matches!(
            t.auth,
            Auth::Key {
                passphrase: Some(_),
                ..
            }
        ));
        assert!(matches!(
            t.via[0].auth,
            Auth::Key {
                passphrase: None,
                ..
            }
        ));
    }

    #[test]
    fn jump_inherited_from_the_folder_with_the_bastion_inside_it() {
        let v = vault_with(&[("pw-b", "senha-bastiao"), ("pw-a", "senha-app")]);
        let mut bastion = with_pw("bastion", "pw-b");
        bastion.user = "bast".into();
        bastion.inherit.jump_host = true; // herda o próprio id -> suprimido
        let mut app = with_pw("app", "pw-a");
        app.inherit.jump_host = true;
        let d = FolderDefaults {
            jump_host: Some("bastion".into()),
            ..Default::default()
        };
        let tree = vec![folder("lab", d, vec![node(bastion), node(app)])];
        let t = build_target(&tree, &none(), Some(&v.vault), "app", None).unwrap();
        assert_eq!(t.via.len(), 1);
        assert_eq!(
            (t.via[0].host.as_str(), t.via[0].user.as_str()),
            ("bastion.example", "bast")
        );
        assert!(matches!(t.via[0].auth, Auth::Password(ref p) if p == "senha-bastiao"));
        assert!(
            build_target(&tree, &none(), Some(&v.vault), "bastion", None)
                .unwrap()
                .via
                .is_empty()
        );
    }

    #[test]
    fn two_hop_chain_is_ordered_first_hop_to_last() {
        let v = vault_with(&[("s", "x")]);
        let a = with_pw("a", "s");
        let mut b = with_pw("b", "s");
        b.jump_host = Some("a".into());
        let mut dest = with_pw("dest", "s");
        dest.jump_host = Some("b".into());
        let tree = vec![node(a), node(b), node(dest)];
        let t = build_target(&tree, &none(), Some(&v.vault), "dest", None).unwrap();
        let hosts: Vec<_> = t.via.iter().map(|h| h.host.as_str()).collect();
        assert_eq!(hosts, ["a.example", "b.example"]);
    }

    #[test]
    fn cycles_are_detected_however_they_arise() {
        let v = vault_with(&[("s", "x")]);
        // A -> B -> A
        let mut a = with_pw("a", "s");
        a.jump_host = Some("b".into());
        let mut b = with_pw("b", "s");
        b.jump_host = Some("a".into());
        let tree = vec![node(a), node(b)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "a", None).unwrap_err(),
            TargetError::JumpCycle
        );

        // Auto-referência explícita.
        let mut s = with_pw("s1", "s");
        s.jump_host = Some("s1".into());
        let tree = vec![node(s)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "s1", None).unwrap_err(),
            TargetError::JumpCycle
        );

        // Via herança: a pasta manda passar por X, e X (fora da pasta) passa por uma conexão da pasta.
        let mut app = with_pw("app", "s");
        app.inherit.jump_host = true;
        let mut x = with_pw("x", "s");
        x.jump_host = Some("app".into());
        let d = FolderDefaults {
            jump_host: Some("x".into()),
            ..Default::default()
        };
        let tree = vec![folder("f", d, vec![node(app)]), node(x)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "app", None).unwrap_err(),
            TargetError::JumpCycle
        );
    }

    #[test]
    fn chain_length_limit_is_enforced_exactly() {
        let v = vault_with(&[("s", "x")]);
        let chain = |n: usize| -> Vec<Node> {
            // c0 <- c1 <- ... <- cn (cn é o destino; cada um salta pelo anterior)
            (0..=n)
                .map(|i| {
                    let mut c = with_pw(&format!("c{i}"), "s");
                    if i > 0 {
                        c.jump_host = Some(format!("c{}", i - 1));
                    }
                    node(c)
                })
                .collect()
        };
        let ok = chain(MAX_HOPS);
        assert_eq!(
            build_target(&ok, &none(), Some(&v.vault), &format!("c{MAX_HOPS}"), None)
                .unwrap()
                .via
                .len(),
            MAX_HOPS
        );
        let too_long = chain(MAX_HOPS + 1);
        assert_eq!(
            build_target(
                &too_long,
                &none(),
                Some(&v.vault),
                &format!("c{}", MAX_HOPS + 1),
                None
            )
            .unwrap_err(),
            TargetError::TooManyHops
        );
    }

    #[test]
    fn missing_destination_and_missing_hop() {
        let v = vault_with(&[("s", "x")]);
        let mut c = with_pw("c", "s");
        c.jump_host = Some("fantasma".into());
        let tree = vec![node(c)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "nada", None).unwrap_err(),
            TargetError::NotFound
        );
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "c", None).unwrap_err(),
            TargetError::JumpNotFound("fantasma".into())
        );
        // Pasta com o id pedido não é conexão.
        let tree = vec![folder("f", Default::default(), vec![])];
        assert_eq!(
            build_target(&tree, &none(), None, "f", None).unwrap_err(),
            TargetError::NotFound
        );
    }

    #[test]
    fn a_wsl_connection_never_becomes_an_ssh_target() {
        let v = vault_with(&[("s", "x")]);
        let mut w = with_pw("w", "s");
        w.protocol = Protocol::Wsl;
        w.host = "Ubuntu".into();
        let tree = vec![node(w)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "w", None).unwrap_err(),
            TargetError::Wsl("conn-w".into())
        );
        assert!(TargetError::Wsl("x".into()).to_string().contains("WSL"));
    }

    #[test]
    fn ssh1_is_rejected_for_the_destination_and_for_hops() {
        let v = vault_with(&[("s", "x")]);
        let mut old = with_pw("old", "s");
        old.protocol = Protocol::Ssh1;
        let mut dest = with_pw("dest", "s");
        dest.jump_host = Some("old".into());
        let tree = vec![node(old), node(dest)];
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "old", None).unwrap_err(),
            TargetError::Ssh1("conn-old".into())
        );
        assert_eq!(
            build_target(&tree, &none(), Some(&v.vault), "dest", None).unwrap_err(),
            TargetError::Ssh1("conn-old".into())
        );
    }

    #[test]
    fn each_hop_gets_its_own_known_fingerprint_by_effective_port() {
        let v = vault_with(&[("s", "x")]);
        let mut hop = with_pw("hop", "s");
        hop.port = 2201;
        let mut dest = with_pw("dest", "s");
        dest.jump_host = Some("hop".into());
        let tree = vec![node(hop), node(dest)];
        let known = HashMap::from([
            ("hop.example:2201".to_string(), "SHA256:hop".to_string()),
            ("dest.example:22".to_string(), "SHA256:dest".to_string()),
        ]);
        let t = build_target(&tree, &known, Some(&v.vault), "dest", None).unwrap();
        assert_eq!(t.known_fingerprint.as_deref(), Some("SHA256:dest"));
        assert_eq!(t.via[0].known_fingerprint.as_deref(), Some("SHA256:hop"));
    }

    #[test]
    fn property_chain_matches_an_independent_walk_on_random_trees() {
        let v = vault_with(&[]);
        let mut ok = 0;
        let mut errs: HashMap<String, usize> = HashMap::new();
        for seed in 1..=2000u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let mut tree = random_tree(&mut r, 5, &mut n);
            // Aponta os jump hosts "jN" para conexões que existem (gera cadeias e ciclos de verdade).
            let ids: Vec<String> = all_connections(&tree)
                .iter()
                .map(|c| c.id.clone())
                .collect();
            fn fix(nodes: &mut [Node], ids: &[String]) {
                let map = |j: &mut Option<String>| {
                    if let Some(s) = j {
                        let i: usize = s.trim_start_matches('j').parse().unwrap_or(0);
                        *s = ids[i % ids.len()].clone();
                    }
                };
                for n in nodes {
                    match n {
                        Node::Connection(c) => {
                            map(&mut c.jump_host);
                            // Tudo com agente: o foco aqui é a cadeia, não o cofre.
                            c.use_agent = true;
                            c.key_path = None;
                            c.inherit.auth = false;
                            // O foco é a cadeia: o host fica como está (a conclusão pela pasta tem teste próprio).
                            c.inherit.host = false;
                        }
                        Node::Folder(f) => {
                            map(&mut f.defaults.jump_host);
                            f.defaults.auth = None;
                            fix(&mut f.children, ids);
                        }
                    }
                }
            }
            fix(&mut tree, &ids);
            for id in &ids {
                // Caminhada independente seguindo o jump efetivo.
                let mut walk = Vec::new();
                let mut cur = effective(&tree, id).unwrap().jump_host.value;
                let mut seen = vec![id.clone()];
                let mut expected: Result<(), TargetError> = Ok(());
                while let Some(j) = cur {
                    if seen.contains(&j) {
                        expected = Err(TargetError::JumpCycle);
                        break;
                    }
                    if walk.len() >= MAX_HOPS {
                        expected = Err(TargetError::TooManyHops);
                        break;
                    }
                    walk.push(j.clone());
                    seen.push(j.clone());
                    cur = effective(&tree, &j).unwrap().jump_host.value;
                }
                let got = build_target(&tree, &none(), Some(&v.vault), id, None);
                match (expected, got) {
                    (Ok(()), Ok(t)) => {
                        let hosts: Vec<String> = t.via.iter().map(|h| h.host.clone()).collect();
                        let want: Vec<String> =
                            walk.iter().rev().map(|j| format!("{j}.example")).collect();
                        assert_eq!(hosts, want, "semente {seed} {id}");
                        ok += 1;
                    }
                    (Err(e), Err(g)) => {
                        assert_eq!(e, g, "semente {seed} {id}");
                        *errs.entry(format!("{g:?}")).or_default() += 1;
                    }
                    (e, g) => panic!(
                        "semente {seed} {id}: esperado {e:?}, obtido {:?}",
                        g.map(|t| t.via.len())
                    ),
                }
            }
        }
        assert!(ok > 3000, "poucos casos ok: {ok}");
        assert!(
            errs.get("JumpCycle").copied().unwrap_or(0) > 100,
            "ciclos raros demais: {errs:?}"
        );
    }
}
