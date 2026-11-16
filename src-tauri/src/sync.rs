//! Sincronização entre máquinas por uma pasta compartilhada (Dropbox, OneDrive, Syncthing, rede…).
//!
//! A pasta recebe UM arquivo cifrado (Argon2id + XChaCha20-Poly1305) com as conexões e as senhas.
//! A mesclagem é de três pontas (a cópia local, a do arquivo e a «base», o resultado da última
//! sincronização), por conexão/pasta: quem mudou só de um lado vence; mudança dos dois lados
//! mantém a versão local e guarda a da outra máquina como cópia «(outra máquina)», sem perder nada.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use chacha20poly1305::aead::rand_core::RngCore;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};

use crate::model::Node;
use crate::vault::derive;

/// Nome do arquivo dentro da pasta de sincronização.
pub const FILE_NAME: &str = "ssh-remote-sync.json";

/// Chave reservada do cofre onde fica a senha de sincronização.
pub const VAULT_KEY: &str = "sync:password";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub parent: Option<String>,
    /// O nó sem filhos (a árvore é reconstruída pelos `parent`).
    pub node: Node,
    /// Senha guardada no cofre sob a referência do nó.
    pub secret: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    pub entries: BTreeMap<String, Entry>,
    /// Ordem dos filhos por pai (a raiz usa a chave vazia).
    pub order: BTreeMap<String, Vec<String>>,
}

pub fn node_id(n: &Node) -> &str {
    match n {
        Node::Folder(f) => &f.id,
        Node::Connection(c) => &c.id,
    }
}

fn node_name(n: &Node) -> &str {
    match n {
        Node::Folder(f) => &f.name,
        Node::Connection(c) => &c.name,
    }
}

/// Referência do cofre de um nó (senha da conexão ou senha padrão da pasta).
pub fn secret_ref(n: &Node) -> Option<&str> {
    match n {
        Node::Connection(c) => c.secret_ref.as_deref(),
        Node::Folder(f) => f
            .defaults
            .auth
            .as_ref()
            .and_then(|a| a.secret_ref.as_deref()),
    }
}

fn shallow(n: &Node) -> Node {
    match n {
        Node::Folder(f) => {
            let mut f = f.clone();
            f.children.clear();
            Node::Folder(f)
        }
        c => c.clone(),
    }
}

pub fn snapshot_of(roots: &[Node], secret_of: &dyn Fn(&str) -> Option<String>) -> Snapshot {
    fn walk(
        nodes: &[Node],
        parent: Option<&str>,
        secret_of: &dyn Fn(&str) -> Option<String>,
        s: &mut Snapshot,
    ) {
        let key = parent.unwrap_or("").to_string();
        for n in nodes {
            let id = node_id(n).to_string();
            if s.entries.contains_key(&id) {
                continue; // id repetido: vale o primeiro
            }
            s.order.entry(key.clone()).or_default().push(id.clone());
            s.entries.insert(
                id.clone(),
                Entry {
                    parent: parent.map(str::to_string),
                    node: shallow(n),
                    secret: secret_ref(n).and_then(secret_of),
                },
            );
            if let Node::Folder(f) = n {
                walk(&f.children, Some(&id), secret_of, s);
            }
        }
    }
    let mut s = Snapshot::default();
    walk(roots, None, secret_of, &mut s);
    s
}

/// Reconstrói a árvore. Filho de pai que não existe (ou que forma ciclo) vai para a raiz.
pub fn rebuild(s: &Snapshot) -> Vec<Node> {
    let direct = |id: &str| -> Option<&str> {
        s.entries
            .get(id)
            .and_then(|e| e.parent.as_deref())
            .filter(|p| s.entries.contains_key(*p))
    };
    let reaches_root = |start: &str| {
        let mut cur = start;
        for _ in 0..=s.entries.len() {
            match direct(cur) {
                Some(p) => cur = p,
                None => return true,
            }
        }
        false
    };
    // Pai efetivo de cada item ("" = raiz).
    let eff: BTreeMap<&str, &str> = s
        .entries
        .keys()
        .map(|id| {
            let p = if reaches_root(id) {
                direct(id).unwrap_or("")
            } else {
                ""
            };
            (id.as_str(), p)
        })
        .collect();
    let ordered = |key: &str| -> Vec<String> {
        let mut out: Vec<String> = s
            .order
            .get(key)
            .into_iter()
            .flatten()
            .filter(|i| eff.get(i.as_str()) == Some(&key))
            .cloned()
            .collect();
        for (id, p) in &eff {
            if *p == key && !out.iter().any(|o| o == id) {
                out.push(id.to_string());
            }
        }
        out
    };
    fn build(id: &str, s: &Snapshot, ordered: &dyn Fn(&str) -> Vec<String>) -> Node {
        let mut node = s.entries[id].node.clone();
        if let Node::Folder(f) = &mut node {
            f.children = ordered(id).iter().map(|c| build(c, s, ordered)).collect();
        }
        node
    }
    ordered("")
        .iter()
        .map(|id| build(id, s, &ordered))
        .collect()
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct SyncSummary {
    /// Itens que vieram do arquivo e ainda não existiam aqui.
    pub added_here: usize,
    /// Itens daqui alterados pelo que veio do arquivo.
    pub updated_here: usize,
    /// Itens removidos aqui porque foram apagados em outra máquina.
    pub removed_here: usize,
    /// Itens enviados ao arquivo (novos, alterados ou removidos de lá).
    pub pushed: usize,
    /// Scripts de inicialização que vieram de outra máquina (o app os digitará nos servidores).
    pub scripts_from_remote: usize,
    /// O que exigiu uma decisão automática (conflitos), em texto para o usuário.
    pub conflicts: Vec<String>,
}

pub struct Merged {
    pub result: Snapshot,
    pub summary: SyncSummary,
}

fn script_of(e: &Entry) -> Option<&str> {
    match &e.node {
        Node::Connection(c) => c.startup_script.as_deref(),
        Node::Folder(f) => f.defaults.startup_script.as_deref(),
    }
    .filter(|s| !s.trim().is_empty())
}

fn orders_of<'a>(s: &'a Snapshot, key: &str) -> &'a [String] {
    s.order.get(key).map(Vec::as_slice).unwrap_or(&[])
}

pub fn merge(base: &Snapshot, local: &Snapshot, remote: &Snapshot) -> Merged {
    let mut result = Snapshot::default();
    let mut sum = SyncSummary::default();
    let ids: BTreeSet<&String> = local
        .entries
        .keys()
        .chain(remote.entries.keys())
        .chain(base.entries.keys())
        .collect();
    let mut extra: Vec<(String, Entry)> = Vec::new();
    for id in ids {
        let (b, l, r) = (
            base.entries.get(id),
            local.entries.get(id),
            remote.entries.get(id),
        );
        let take: Option<&Entry> = if l == r {
            l
        } else if b == l {
            r
        } else if b == r {
            l
        } else {
            match (l, r) {
                // Mudou de um lado e foi apagado do outro: a mudança vence (nada se perde).
                (Some(x), None) | (None, Some(x)) => {
                    sum.conflicts.push(format!(
                        "«{}» foi apagado em um lado e alterado no outro: foi mantido",
                        node_name(&x.node)
                    ));
                    Some(x)
                }
                (Some(lx), Some(rx)) => {
                    if matches!(lx.node, Node::Connection(_)) {
                        // Os dois lados mudaram: fica a daqui e a outra vira cópia.
                        let new_id = uuid::Uuid::new_v4().to_string();
                        let mut copy = rx.clone();
                        if let Node::Connection(c) = &mut copy.node {
                            c.id = new_id.clone();
                            c.name = format!("{} (outra máquina)", c.name);
                            if copy.secret.is_some() {
                                c.secret_ref = Some(new_id.clone());
                            } else {
                                c.secret_ref = None;
                            }
                        }
                        sum.conflicts.push(format!(
                            "«{}» foi alterada nas duas máquinas: ficou a versão daqui e a da outra máquina virou «{} (outra máquina)»",
                            node_name(&lx.node),
                            node_name(&lx.node)
                        ));
                        extra.push((new_id, copy));
                    } else {
                        sum.conflicts.push(format!(
                            "a pasta «{}» foi alterada nas duas máquinas: ficou a versão daqui",
                            node_name(&lx.node)
                        ));
                    }
                    Some(lx)
                }
                (None, None) => None,
            }
        };
        if let Some(e) = take {
            result.entries.insert(id.clone(), e.clone());
        }
        // Contagens (do ponto de vista desta máquina).
        let res = result.entries.get(id);
        match (l, res) {
            (None, Some(_)) => sum.added_here += 1,
            (Some(_), None) => sum.removed_here += 1,
            (Some(a), Some(b)) if a != b => sum.updated_here += 1,
            _ => {}
        }
        if res != r {
            sum.pushed += 1;
        }
        if let (Some(res), true) = (res, res != l) {
            if script_of(res).is_some() && l.and_then(script_of) != script_of(res) {
                sum.scripts_from_remote += 1;
            }
        }
    }
    for (id, e) in extra {
        sum.added_here += 1;
        sum.pushed += 1;
        result.entries.insert(id, e);
    }
    // Ordem: se aqui nada mudou na lista de filhos, vale a do arquivo; senão a daqui, e o novo no fim.
    let parents: BTreeSet<String> = local
        .order
        .keys()
        .chain(remote.order.keys())
        .chain(base.order.keys())
        .cloned()
        .collect();
    for p in parents {
        let (lb, ll, lr) = (
            orders_of(base, &p),
            orders_of(local, &p),
            orders_of(remote, &p),
        );
        let (first, second) = if ll == lb { (lr, ll) } else { (ll, lr) };
        let mut list: Vec<String> = Vec::new();
        for id in first.iter().chain(second.iter()) {
            let belongs = result
                .entries
                .get(id)
                .is_some_and(|e| e.parent.as_deref().unwrap_or("") == p);
            if belongs && !list.contains(id) {
                list.push(id.clone());
            }
        }
        if !list.is_empty() {
            result.order.insert(p, list);
        }
    }
    sum.conflicts.sort();
    Merged {
        result,
        summary: sum,
    }
}

/// Senhas a gravar no cofre e referências a remover, comparando o resultado com o que havia aqui.
pub fn secret_changes(
    result: &Snapshot,
    local: &Snapshot,
) -> (HashMap<String, String>, Vec<String>) {
    let mut set = HashMap::new();
    for e in result.entries.values() {
        if let (Some(r), Some(s)) = (secret_ref(&e.node), &e.secret) {
            let had = local
                .entries
                .values()
                .find(|x| secret_ref(&x.node) == Some(r))
                .and_then(|x| x.secret.as_ref());
            if had != Some(s) {
                set.insert(r.to_string(), s.clone());
            }
        }
    }
    let kept: BTreeSet<&str> = result
        .entries
        .values()
        .filter_map(|e| secret_ref(&e.node))
        .collect();
    let remove = local
        .entries
        .values()
        .filter_map(|e| secret_ref(&e.node).filter(|r| e.secret.is_some() && !kept.contains(r)))
        .map(str::to_string)
        .collect();
    (set, remove)
}

#[derive(Debug, PartialEq, thiserror::Error)]
pub enum SealError {
    #[error("senha de sincronização incorreta ou arquivo corrompido")]
    BadPassword,
    #[error("arquivo de sincronização inválido: {0}")]
    Format(String),
}

#[derive(Serialize, Deserialize)]
struct Envelope {
    app: String,
    version: u8,
    salt: Vec<u8>,
    nonce: Vec<u8>,
    data: Vec<u8>,
}

pub fn seal(password: &str, s: &Snapshot) -> Result<Vec<u8>, SealError> {
    let mut salt = vec![0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let mut nonce = [0u8; 24];
    OsRng.fill_bytes(&mut nonce);
    let key = derive(password, &salt).map_err(|e| SealError::Format(e.to_string()))?;
    let plain = serde_json::to_vec(s).map_err(|e| SealError::Format(e.to_string()))?;
    let data = XChaCha20Poly1305::new((&key).into())
        .encrypt(XNonce::from_slice(&nonce), plain.as_ref())
        .map_err(|e| SealError::Format(e.to_string()))?;
    serde_json::to_vec(&Envelope {
        app: "ssh-remote-sync".into(),
        version: 1,
        salt,
        nonce: nonce.to_vec(),
        data,
    })
    .map_err(|e| SealError::Format(e.to_string()))
}

pub fn open(password: &str, bytes: &[u8]) -> Result<Snapshot, SealError> {
    let env: Envelope =
        serde_json::from_slice(bytes).map_err(|e| SealError::Format(e.to_string()))?;
    if env.app != "ssh-remote-sync" || env.version != 1 {
        return Err(SealError::Format(
            "não é um arquivo de sincronização".into(),
        ));
    }
    let key = derive(password, &env.salt).map_err(|e| SealError::Format(e.to_string()))?;
    let plain = XChaCha20Poly1305::new((&key).into())
        .decrypt(XNonce::from_slice(&env.nonce), env.data.as_ref())
        .map_err(|_| SealError::BadPassword)?;
    serde_json::from_slice(&plain).map_err(|e| SealError::Format(e.to_string()))
}

/// Tudo o que uma sincronização decidiu, antes de gravar qualquer coisa.
pub struct Outcome {
    pub roots: Vec<Node>,
    pub set_secrets: HashMap<String, String>,
    pub remove_secrets: Vec<String>,
    pub summary: SyncSummary,
    /// Novo conteúdo do arquivo da pasta compartilhada.
    pub remote_bytes: Vec<u8>,
    /// Nova «base» (cifrada), guardada neste computador.
    pub base_bytes: Vec<u8>,
}

/// Calcula a sincronização. `base`/`remote` ausentes = primeira vez / pasta ainda sem arquivo.
/// Uma base que não abre com esta senha é descartada (a união dos dois lados nunca perde nada).
pub fn plan(
    password: &str,
    base: Option<&[u8]>,
    remote: Option<&[u8]>,
    local_roots: &[Node],
    secret_of: &dyn Fn(&str) -> Option<String>,
) -> Result<Outcome, SealError> {
    let remote = match remote {
        Some(b) => open(password, b)?,
        None => Snapshot::default(),
    };
    let base = base
        .and_then(|b| open(password, b).ok())
        .unwrap_or_default();
    let local = snapshot_of(local_roots, secret_of);
    let merged = merge(&base, &local, &remote);
    let (set_secrets, remove_secrets) = secret_changes(&merged.result, &local);
    Ok(Outcome {
        roots: rebuild(&merged.result),
        set_secrets,
        remove_secrets,
        remote_bytes: seal(password, &merged.result)?,
        base_bytes: seal(password, &merged.result)?,
        summary: merged.summary,
    })
}

/// Sincroniza de ponta a ponta. Ordem: cofre, árvore daqui (`save_roots`), arquivo da pasta e por
/// fim a base. Se algo falhar no meio, a base antiga continua e a próxima sincronização refaz a
/// mesclagem sem perder nada.
pub fn run(
    dir: &std::path::Path,
    base_path: &std::path::Path,
    password: &str,
    local_roots: &[Node],
    vault: &mut crate::vault::Vault,
    save_roots: &dyn Fn(&[Node]) -> std::io::Result<()>,
) -> Result<(Vec<Node>, SyncSummary), String> {
    let file = dir.join(FILE_NAME);
    let remote = match std::fs::read(&file) {
        Ok(b) => Some(b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    let base = std::fs::read(base_path).ok();
    let secret_of = |r: &str| vault.get(r).map(str::to_string);
    let out = plan(
        password,
        base.as_deref(),
        remote.as_deref(),
        local_roots,
        &secret_of,
    )
    .map_err(|e| e.to_string())?;
    if !out.set_secrets.is_empty() {
        vault
            .set_many(out.set_secrets.clone())
            .map_err(|e| e.to_string())?;
    }
    for r in &out.remove_secrets {
        vault.remove(r).map_err(|e| e.to_string())?;
    }
    save_roots(&out.roots).map_err(|e| e.to_string())?;
    crate::store::write_bytes_atomic(&file, &out.remote_bytes).map_err(|e| e.to_string())?;
    crate::store::write_bytes_atomic(base_path, &out.base_bytes).map_err(|e| e.to_string())?;
    Ok((out.roots, out.summary))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn(id: &str, name: &str, secret: bool) -> Node {
        let mut v = serde_json::json!({"kind":"connection","id":id,"name":name,"host":"h","port":22,"user":"u","protocol":"ssh2"});
        if secret {
            v["secret_ref"] = id.into();
        }
        serde_json::from_value(v).unwrap()
    }
    fn folder(id: &str, children: Vec<Node>) -> Node {
        serde_json::from_value::<Node>(
            serde_json::json!({"kind":"folder","id":id,"name":id,"children":[]}),
        )
        .map(|mut n| {
            if let Node::Folder(f) = &mut n {
                f.children = children;
            }
            n
        })
        .unwrap()
    }
    fn secrets(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: HashMap<String, String> = pairs
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        move |r| m.get(r).cloned()
    }
    fn snap(roots: &[Node], pairs: &[(&str, &str)]) -> Snapshot {
        snapshot_of(roots, &secrets(pairs))
    }
    fn names(roots: &[Node]) -> Vec<String> {
        fn go(n: &Node, out: &mut Vec<String>) {
            out.push(node_name(n).to_string());
            if let Node::Folder(f) = n {
                f.children.iter().for_each(|c| go(c, out));
            }
        }
        let mut v = vec![];
        roots.iter().for_each(|n| go(n, &mut v));
        v
    }

    #[test]
    fn snapshot_and_rebuild_roundtrip_keeping_order() {
        let roots = vec![
            conn("z", "z", false),
            folder("f", vec![conn("b", "b", false), conn("a", "a", false)]),
        ];
        assert_eq!(rebuild(&snap(&roots, &[])), roots);
    }

    #[test]
    fn first_sync_unites_both_sides_and_loses_nothing() {
        let local = snap(&[conn("a", "a", false)], &[]);
        let remote = snap(&[conn("b", "b", false)], &[]);
        let m = merge(&Snapshot::default(), &local, &remote);
        assert_eq!(names(&rebuild(&m.result)), ["a", "b"]);
        assert_eq!((m.summary.added_here, m.summary.pushed), (1, 1));
        assert!(m.summary.conflicts.is_empty());
    }

    #[test]
    fn change_on_one_side_wins_and_is_carried_to_the_other() {
        let base = snap(&[conn("a", "a", false), conn("b", "b", false)], &[]);
        let local = snap(&[conn("a", "a-novo", false), conn("b", "b", false)], &[]);
        let remote = snap(&[conn("a", "a", false), conn("b", "b-remoto", false)], &[]);
        let m = merge(&base, &local, &remote);
        assert_eq!(names(&rebuild(&m.result)), ["a-novo", "b-remoto"]);
        assert_eq!((m.summary.updated_here, m.summary.pushed), (1, 1));
        assert!(m.summary.conflicts.is_empty());
    }

    #[test]
    fn deletion_propagates_when_the_other_side_did_not_touch_it() {
        let base = snap(&[conn("a", "a", false), conn("b", "b", false)], &[]);
        // Apagada no arquivo: some aqui.
        let m = merge(&base, &base, &snap(&[conn("a", "a", false)], &[]));
        assert_eq!(names(&rebuild(&m.result)), ["a"]);
        assert_eq!(m.summary.removed_here, 1);
        // Apagada aqui: some do arquivo.
        let m = merge(&base, &snap(&[conn("a", "a", false)], &[]), &base);
        assert_eq!(names(&rebuild(&m.result)), ["a"]);
        assert_eq!((m.summary.removed_here, m.summary.pushed), (0, 1));
    }

    #[test]
    fn changed_on_one_side_and_deleted_on_the_other_is_kept() {
        let base = snap(&[conn("a", "a", false)], &[]);
        let changed = snap(&[conn("a", "a2", false)], &[]);
        let gone = Snapshot::default();
        let m = merge(&base, &gone, &changed);
        assert_eq!(names(&rebuild(&m.result)), ["a2"]);
        assert_eq!(m.summary.conflicts.len(), 1);
        let m = merge(&base, &changed, &gone);
        assert_eq!(names(&rebuild(&m.result)), ["a2"]);
    }

    #[test]
    fn both_changed_keeps_local_and_the_other_version_becomes_a_copy_with_its_own_secret() {
        let base = snap(&[conn("a", "a", true)], &[("a", "velha")]);
        let local = snap(&[conn("a", "a-daqui", true)], &[("a", "velha")]);
        let remote = snap(&[conn("a", "a-la", true)], &[("a", "nova")]);
        let m = merge(&base, &local, &remote);
        assert_eq!(
            names(&rebuild(&m.result)),
            ["a-daqui", "a-la (outra máquina)"]
        );
        assert_eq!(m.summary.conflicts.len(), 1);
        let copy = m
            .result
            .entries
            .values()
            .find(|e| node_name(&e.node) == "a-la (outra máquina)")
            .unwrap();
        let new_ref = secret_ref(&copy.node).unwrap();
        assert_ne!(new_ref, "a");
        assert_eq!(copy.secret.as_deref(), Some("nova"));
        let (set, _) = secret_changes(&m.result, &local);
        assert_eq!(set.get(new_ref).map(String::as_str), Some("nova"));
    }

    #[test]
    fn secret_changes_lists_new_values_and_removals_only() {
        let local = snap(
            &[conn("a", "a", true), conn("b", "b", true)],
            &[("a", "1"), ("b", "2")],
        );
        // a mudou de senha no arquivo; b foi apagada; c é nova.
        let remote = snap(
            &[conn("a", "a", true), conn("c", "c", true)],
            &[("a", "9"), ("c", "3")],
        );
        let m = merge(&local, &local, &remote);
        let (set, remove) = secret_changes(&m.result, &local);
        assert_eq!(set.len(), 2);
        assert_eq!(set["a"], "9");
        assert_eq!(set["c"], "3");
        assert_eq!(remove, vec!["b".to_string()]);
    }

    #[test]
    fn remote_reordering_is_taken_when_local_did_not_reorder() {
        let base = snap(&[conn("a", "a", false), conn("b", "b", false)], &[]);
        let remote = snap(&[conn("b", "b", false), conn("a", "a", false)], &[]);
        let m = merge(&base, &base, &remote);
        assert_eq!(names(&rebuild(&m.result)), ["b", "a"]);
        // E o contrário: ordem daqui prevalece e o item novo do arquivo vai para o fim.
        let local = snap(&[conn("b", "b", false), conn("a", "a", false)], &[]);
        let remote = snap(
            &[
                conn("a", "a", false),
                conn("b", "b", false),
                conn("n", "n", false),
            ],
            &[],
        );
        let m = merge(&base, &local, &remote);
        assert_eq!(names(&rebuild(&m.result)), ["b", "a", "n"]);
    }

    #[test]
    fn moving_to_a_folder_deleted_elsewhere_lands_in_the_root_instead_of_vanishing() {
        let base = snap(&[folder("f", vec![conn("a", "a", false)])], &[]);
        let local = snap(
            &[folder(
                "f",
                vec![conn("a", "a", false), conn("n", "n", false)],
            )],
            &[],
        );
        let remote = Snapshot::default();
        let m = merge(&base, &local, &remote);
        let tree = rebuild(&m.result);
        assert!(names(&tree).contains(&"n".to_string()));
        // Pasta mantida (alterada aqui) e «a» apagada no outro lado, intacta aqui: some.
        assert!(!names(&tree).contains(&"a".to_string()) || m.result.entries.contains_key("f"));
    }

    #[test]
    fn broken_parents_and_cycles_never_lose_items() {
        let mut s = snap(
            &[folder("x", vec![folder("y", vec![conn("c", "c", false)])])],
            &[],
        );
        s.entries.get_mut("x").unwrap().parent = Some("y".into()); // ciclo x <-> y
        s.entries.get_mut("c").unwrap().parent = Some("fantasma".into());
        let tree = rebuild(&s);
        let all = names(&tree);
        for n in ["x", "y", "c"] {
            assert!(all.contains(&n.to_string()), "{n} sumiu: {all:?}");
        }
    }

    #[test]
    fn startup_scripts_coming_from_the_other_machine_are_counted() {
        let base = snap(&[conn("a", "a", false)], &[]);
        let mut with_script = conn("a", "a", false);
        if let Node::Connection(c) = &mut with_script {
            c.startup_script = Some("rm -rf /tmp/x".into());
        }
        let m = merge(&base, &base, &snap(&[with_script], &[]));
        assert_eq!(m.summary.scripts_from_remote, 1);
    }

    #[test]
    fn plan_runs_two_machines_to_the_same_state() {
        let pw = "s";
        // Máquina 1 tem a e a senha; sincroniza primeiro (pasta vazia).
        let m1 = vec![conn("a", "a", true)];
        let o1 = plan(pw, None, None, &m1, &secrets(&[("a", "x")])).unwrap();
        assert_eq!(o1.summary.pushed, 1);
        // Máquina 2 tem b; recebe a (com a senha) e envia b.
        let m2 = vec![conn("b", "b", false)];
        let o2 = plan(pw, None, Some(&o1.remote_bytes), &m2, &secrets(&[])).unwrap();
        assert_eq!(names(&o2.roots), ["b", "a"]);
        assert_eq!(o2.set_secrets["a"], "x");
        // Máquina 1 sincroniza de novo: recebe b e nada mais muda.
        let o3 = plan(
            pw,
            Some(&o1.base_bytes),
            Some(&o2.remote_bytes),
            &m1,
            &secrets(&[("a", "x")]),
        )
        .unwrap();
        assert_eq!(names(&o3.roots), ["b", "a"]); // igual à máquina 2
        assert!(o3.set_secrets.is_empty() && o3.remove_secrets.is_empty());
        // Senha errada nunca grava nada.
        assert!(matches!(
            plan("outra", None, Some(&o1.remote_bytes), &m1, &secrets(&[])),
            Err(SealError::BadPassword)
        ));
        // Base ilegível (senha trocada): usa união, sem apagar nada.
        let o4 = plan(
            pw,
            Some(b"lixo"),
            Some(&o2.remote_bytes),
            &m1,
            &secrets(&[("a", "x")]),
        )
        .unwrap();
        assert_eq!(names(&o4.roots).len(), 2);
    }

    struct Tmp(std::path::PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn tmp() -> Tmp {
        let d = std::env::temp_dir().join(format!("sync-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        Tmp(d)
    }

    /// Uma «máquina»: cofre, árvore e base próprios; a pasta compartilhada é de todas.
    struct Machine {
        dir: Tmp,
        vault: crate::vault::Vault,
        roots: std::cell::RefCell<Vec<Node>>,
    }
    impl Machine {
        fn new(roots: Vec<Node>, secrets: &[(&str, &str)]) -> Self {
            let dir = tmp();
            let mut vault = crate::vault::Vault::open(&dir.0.join("vault.json"), "m").unwrap();
            vault
                .set_many(
                    secrets
                        .iter()
                        .map(|(a, b)| (a.to_string(), b.to_string()))
                        .collect(),
                )
                .unwrap();
            Machine {
                dir,
                vault,
                roots: roots.into(),
            }
        }
        fn sync(&mut self, shared: &std::path::Path) -> SyncSummary {
            let local = self.roots.borrow().clone();
            let cell = &self.roots;
            let (roots, sum) = run(
                shared,
                &self.dir.0.join("base.bin"),
                "senha-sync",
                &local,
                &mut self.vault,
                &|r| {
                    *cell.borrow_mut() = r.to_vec();
                    Ok(())
                },
            )
            .unwrap();
            assert_eq!(roots, *self.roots.borrow());
            sum
        }
    }

    #[test]
    fn two_machines_converge_through_the_shared_folder_including_secrets_and_deletions() {
        let shared = tmp();
        let mut a = Machine::new(
            vec![conn("a", "a", true), conn("b", "b", false)],
            &[("a", "pw-a")],
        );
        let mut b = Machine::new(vec![conn("c", "c", true)], &[("c", "pw-c")]);
        a.sync(&shared.0);
        let s = b.sync(&shared.0);
        assert_eq!(s.added_here, 2);
        a.sync(&shared.0);
        assert_eq!(names(&a.roots.borrow()), names(&b.roots.borrow()));
        assert_eq!(b.vault.get("a"), Some("pw-a"));
        assert_eq!(a.vault.get("c"), Some("pw-c"));
        // Apaga «b» em B e muda a senha de «a» em A.
        let kept: Vec<Node> = b
            .roots
            .borrow()
            .iter()
            .filter(|n| node_id(n) != "b")
            .cloned()
            .collect();
        *b.roots.borrow_mut() = kept;
        a.vault
            .set_many([("a".to_string(), "pw-a2".to_string())].into())
            .unwrap();
        a.sync(&shared.0); // envia a nova senha
        b.sync(&shared.0); // recebe a senha e envia a remoção
        assert_eq!(b.vault.get("a"), Some("pw-a2"));
        let s = a.sync(&shared.0);
        assert_eq!(s.removed_here, 1);
        assert_eq!(names(&a.roots.borrow()), names(&b.roots.borrow()));
        assert!(!names(&a.roots.borrow()).contains(&"b".to_string()));
        // Sem mudanças: nada a fazer em nenhuma das duas.
        assert_eq!(b.sync(&shared.0), SyncSummary::default());
        assert_eq!(a.sync(&shared.0), SyncSummary::default());
    }

    #[test]
    fn wrong_password_on_an_existing_file_changes_nothing_here() {
        let shared = tmp();
        let mut a = Machine::new(vec![conn("a", "a", false)], &[]);
        a.sync(&shared.0);
        let mut b = Machine::new(vec![conn("x", "x", false)], &[]);
        let before = b.roots.borrow().clone();
        let r = run(
            &shared.0,
            &b.dir.0.join("base.bin"),
            "errada",
            &before,
            &mut b.vault,
            &|_| Ok(()),
        );
        assert!(r.is_err());
        assert_eq!(*b.roots.borrow(), before);
        assert!(!b.dir.0.join("base.bin").exists());
    }

    #[test]
    fn sealed_file_roundtrips_and_rejects_wrong_password_and_foreign_files() {
        let s = snap(&[conn("a", "a", true)], &[("a", "segredo")]);
        let bytes = seal("senha", &s).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("segredo"));
        assert_eq!(open("senha", &bytes).unwrap(), s);
        assert_eq!(open("outra", &bytes), Err(SealError::BadPassword));
        assert!(matches!(open("senha", b"{}"), Err(SealError::Format(_))));
        assert!(matches!(open("senha", b"lixo"), Err(SealError::Format(_))));
    }
}
