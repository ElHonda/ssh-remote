//! Merge de uma importação na árvore existente, por id (os `Id` do mRemoteNG são estáveis, então
//! reimportar o mesmo arquivo reconhece o que já existe em vez de duplicar).
//!
//! Função pura: `existing + importado -> plano`. A prévia e a aplicação usam o mesmo plano.
//!
//! - `AddOnly`: só acrescenta o que é novo; nada do que já existe é tocado.
//! - `AddAndUpdate`: além disso, atualiza o que veio do arquivo (nome, endereço, porta, usuário,
//!   protocolo, descrição, painel e flags de herança de usuário/porta/senha). Preserva o que só
//!   existe aqui (chave, agente, jump host, reconexão automática) e a posição na árvore.

use crate::model::{AuthDefaults, AuthMethod, Connection, Folder, Node};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MergeMode {
    AddOnly,
    AddAndUpdate,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct MergeSummary {
    pub added_folders: usize,
    pub added_connections: usize,
    pub updated_folders: usize,
    pub updated_connections: usize,
    /// Itens do arquivo que já existiam e ficaram como estavam.
    pub unchanged: usize,
    /// Itens do arquivo cujo id já existe com OUTRO tipo (pasta x conexão): entram com id novo.
    pub id_conflicts: usize,
    /// Senhas que serão gravadas no cofre (só as que mudam).
    pub secrets_to_store: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MergePlan {
    pub roots: Vec<Node>,
    /// id final do item -> senha em texto claro a gravar no cofre (nunca logar).
    pub secrets: HashMap<String, String>,
    pub summary: MergeSummary,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Folder,
    Connection,
}

/// Nó no caminho de índices `path` (raiz -> item). Os nós só são ACRESCENTADOS ao fim das listas
/// durante o merge, então os caminhos já indexados continuam válidos.
fn node_mut<'a>(roots: &'a mut [Node], path: &[usize]) -> &'a mut Node {
    let (first, rest) = path.split_first().expect("caminho não vazio");
    let mut node = &mut roots[*first];
    for i in rest {
        match node {
            Node::Folder(f) => node = &mut f.children[*i],
            Node::Connection(_) => unreachable!("caminho passa por uma conexão"),
        }
    }
    node
}

/// Lista de filhos da pasta em `path` (None = raiz).
fn children_at<'a>(roots: &'a mut Vec<Node>, path: Option<&[usize]>) -> &'a mut Vec<Node> {
    match path {
        None => roots,
        Some(p) => match node_mut(roots, p) {
            Node::Folder(f) => &mut f.children,
            Node::Connection(_) => unreachable!("destino é uma pasta"),
        },
    }
}

fn index_nodes(
    nodes: &[Node],
    prefix: &[usize],
    kinds: &mut HashMap<String, Kind>,
    paths: &mut HashMap<String, Vec<usize>>,
) {
    for (i, n) in nodes.iter().enumerate() {
        let mut path = prefix.to_vec();
        path.push(i);
        match n {
            Node::Connection(c) => {
                kinds.insert(c.id.clone(), Kind::Connection);
                paths.insert(c.id.clone(), path);
            }
            Node::Folder(f) => {
                kinds.insert(f.id.clone(), Kind::Folder);
                paths.insert(f.id.clone(), path.clone());
                index_nodes(&f.children, &path, kinds, paths);
            }
        }
    }
}

struct Ctx<'a> {
    mode: MergeMode,
    kinds: HashMap<String, Kind>,
    paths: HashMap<String, Vec<usize>>,
    import_secrets: &'a HashMap<String, String>,
    current_secret: &'a dyn Fn(&str) -> Option<String>,
    secrets: HashMap<String, String>,
    summary: MergeSummary,
}

impl Ctx<'_> {
    /// Registra uma senha a gravar se ela difere da que o cofre já tem.
    fn store_if_changed(&mut self, id: &str, password: &str) {
        if (self.current_secret)(id).as_deref() != Some(password) {
            self.secrets.insert(id.to_string(), password.to_string());
        }
    }
}

fn uses_password_auth(c: &Connection) -> bool {
    c.key_path.is_none() && !c.use_agent
}

fn update_connection(ctx: &mut Ctx, dst: &mut Connection, src: &Connection) -> bool {
    let before = dst.clone();
    dst.name = src.name.clone();
    dst.host = src.host.clone();
    dst.port = src.port;
    dst.user = src.user.clone();
    dst.protocol = src.protocol.clone();
    dst.description = src.description.clone();
    dst.panel = src.panel.clone();
    dst.inherit.user = src.inherit.user;
    dst.inherit.port = src.inherit.port;
    dst.inherit.auth = src.inherit.auth;
    // A senha só é atualizada se a conexão daqui realmente usa senha (chave/agente local vencem).
    if uses_password_auth(dst) {
        if let Some(pw) = ctx.import_secrets.get(&src.id) {
            dst.secret_ref = Some(dst.id.clone());
            let id = dst.id.clone();
            ctx.store_if_changed(&id, pw);
        }
    }
    *dst != before
}

fn update_folder(ctx: &mut Ctx, dst: &mut Folder, src: &Folder) -> bool {
    let before = (dst.name.clone(), dst.defaults.clone());
    dst.name = src.name.clone();
    // Só sobrescreve o que o arquivo define; padrões criados aqui (jump host, reconexão) ficam.
    if src.defaults.user.is_some() {
        dst.defaults.user = src.defaults.user.clone();
    }
    if src.defaults.port.is_some() {
        dst.defaults.port = src.defaults.port;
    }
    if let Some(auth) = &src.defaults.auth {
        let local_is_password_or_unset = dst
            .defaults
            .auth
            .as_ref()
            .is_none_or(|a| a.method == AuthMethod::Password);
        if local_is_password_or_unset {
            dst.defaults.auth = Some(AuthDefaults {
                method: AuthMethod::Password,
                key_path: None,
                secret_ref: Some(dst.id.clone()),
            });
            if let Some(pw) = auth
                .secret_ref
                .as_ref()
                .and_then(|r| ctx.import_secrets.get(r))
            {
                let id = dst.id.clone();
                ctx.store_if_changed(&id, pw);
            }
        }
    }
    (dst.name.clone(), dst.defaults.clone()) != before
}

/// Copia um item importado para a árvore com o id final `new_id`, remapeando a referência de senha.
fn fresh_connection(ctx: &mut Ctx, src: &Connection, new_id: &str) -> Connection {
    let mut c = src.clone();
    c.id = new_id.to_string();
    if let Some(pw) = ctx.import_secrets.get(&src.id) {
        c.secret_ref = Some(new_id.to_string());
        ctx.secrets.insert(new_id.to_string(), pw.clone());
    }
    c
}

fn fresh_folder(ctx: &mut Ctx, src: &Folder, new_id: &str) -> Folder {
    let mut defaults = src.defaults.clone();
    if let Some(a) = defaults.auth.as_mut() {
        if let Some(pw) = a
            .secret_ref
            .as_ref()
            .and_then(|r| ctx.import_secrets.get(r))
        {
            a.secret_ref = Some(new_id.to_string());
            ctx.secrets.insert(new_id.to_string(), pw.clone());
        }
    }
    Folder {
        id: new_id.to_string(),
        name: src.name.clone(),
        children: vec![],
        defaults,
        color: src.color.clone(),
    }
}

/// Acrescenta `node` ao fim dos filhos de `dest_parent` e indexa o caminho dele.
fn push_node(
    ctx: &mut Ctx,
    roots: &mut Vec<Node>,
    dest_parent: Option<&[usize]>,
    id: &str,
    node: Node,
) {
    let list = children_at(roots, dest_parent);
    let mut path = dest_parent.map(<[usize]>::to_vec).unwrap_or_default();
    path.push(list.len());
    list.push(node);
    ctx.paths.insert(id.to_string(), path);
}

fn merge_level(ctx: &mut Ctx, roots: &mut Vec<Node>, dest_parent: Option<&[usize]>, src: &[Node]) {
    for node in src {
        match node {
            Node::Folder(sf) => {
                let dest_id: String = match ctx.kinds.get(&sf.id) {
                    Some(Kind::Folder) => {
                        if ctx.mode == MergeMode::AddAndUpdate {
                            let path = ctx.paths[&sf.id].clone();
                            let Node::Folder(df) = node_mut(roots, &path) else {
                                unreachable!()
                            };
                            let mut tmp = df.clone();
                            let changed = update_folder(ctx, &mut tmp, sf);
                            let Node::Folder(df) = node_mut(roots, &path) else {
                                unreachable!()
                            };
                            *df = tmp;
                            if changed {
                                ctx.summary.updated_folders += 1;
                            } else {
                                ctx.summary.unchanged += 1;
                            }
                        } else {
                            ctx.summary.unchanged += 1;
                        }
                        sf.id.clone()
                    }
                    other => {
                        let new_id = if other.is_some() {
                            ctx.summary.id_conflicts += 1;
                            uuid::Uuid::new_v4().to_string()
                        } else {
                            sf.id.clone()
                        };
                        let f = fresh_folder(ctx, sf, &new_id);
                        push_node(ctx, roots, dest_parent, &new_id, Node::Folder(f));
                        ctx.kinds.insert(new_id.clone(), Kind::Folder);
                        ctx.summary.added_folders += 1;
                        new_id
                    }
                };
                let path = ctx.paths[&dest_id].clone();
                merge_level(ctx, roots, Some(&path), &sf.children);
            }
            Node::Connection(sc) => match ctx.kinds.get(&sc.id) {
                Some(Kind::Connection) => {
                    if ctx.mode == MergeMode::AddAndUpdate {
                        let path = ctx.paths[&sc.id].clone();
                        let Node::Connection(dc) = node_mut(roots, &path) else {
                            unreachable!()
                        };
                        let mut tmp = dc.clone();
                        let changed = update_connection(ctx, &mut tmp, sc);
                        let Node::Connection(dc) = node_mut(roots, &path) else {
                            unreachable!()
                        };
                        *dc = tmp;
                        if changed {
                            ctx.summary.updated_connections += 1;
                        } else {
                            ctx.summary.unchanged += 1;
                        }
                    } else {
                        ctx.summary.unchanged += 1;
                    }
                }
                other => {
                    let new_id = if other.is_some() {
                        ctx.summary.id_conflicts += 1;
                        uuid::Uuid::new_v4().to_string()
                    } else {
                        sc.id.clone()
                    };
                    let c = fresh_connection(ctx, sc, &new_id);
                    push_node(ctx, roots, dest_parent, &new_id, Node::Connection(c));
                    ctx.kinds.insert(new_id, Kind::Connection);
                    ctx.summary.added_connections += 1;
                }
            },
        }
    }
}

/// `current_secret(id)` devolve a senha que o cofre já tem para `id` (para não regravar a mesma).
pub fn plan_merge(
    existing: &[Node],
    imported: &[Node],
    import_secrets: &HashMap<String, String>,
    mode: MergeMode,
    current_secret: &dyn Fn(&str) -> Option<String>,
) -> MergePlan {
    let mut roots = existing.to_vec();
    let mut kinds = HashMap::new();
    let mut paths = HashMap::new();
    index_nodes(existing, &[], &mut kinds, &mut paths);
    let mut ctx = Ctx {
        mode,
        kinds,
        paths,
        import_secrets,
        current_secret,
        secrets: HashMap::new(),
        summary: MergeSummary::default(),
    };
    merge_level(&mut ctx, &mut roots, None, imported);
    ctx.summary.secrets_to_store = ctx.secrets.len();
    MergePlan {
        roots,
        secrets: ctx.secrets,
        summary: ctx.summary,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::mremoteng;
    use crate::model::{FolderDefaults, Inherit};
    use crate::resolve::testkit::*;
    use std::collections::HashSet;

    fn nobody(_: &str) -> Option<String> {
        None
    }

    fn plan(
        existing: &[Node],
        imported: &[Node],
        secrets: &HashMap<String, String>,
        mode: MergeMode,
    ) -> MergePlan {
        plan_merge(existing, imported, secrets, mode, &nobody)
    }

    fn no_secrets() -> HashMap<String, String> {
        HashMap::new()
    }

    fn node(c: Connection) -> Node {
        Node::Connection(c)
    }

    fn conn_in<'a>(roots: &'a [Node], id: &str) -> &'a Connection {
        crate::resolve::find_with_path(roots, id).unwrap().0
    }

    fn folder_of<'a>(roots: &'a [Node], id: &str) -> &'a Folder {
        fn go<'a>(nodes: &'a [Node], id: &str) -> Option<&'a Folder> {
            for n in nodes {
                if let Node::Folder(f) = n {
                    if f.id == id {
                        return Some(f);
                    }
                    if let Some(x) = go(&f.children, id) {
                        return Some(x);
                    }
                }
            }
            None
        }
        go(roots, id).unwrap()
    }

    fn all_ids(nodes: &[Node], out: &mut Vec<String>) {
        for n in nodes {
            match n {
                Node::Connection(c) => out.push(c.id.clone()),
                Node::Folder(f) => {
                    out.push(f.id.clone());
                    all_ids(&f.children, out);
                }
            }
        }
    }

    fn count(nodes: &[Node]) -> usize {
        let mut v = Vec::new();
        all_ids(nodes, &mut v);
        v.len()
    }

    fn real_import() -> mremoteng::Import {
        mremoteng::import(
            include_str!("../../../tests/fixtures/mRemoteExport.docker.xml"),
            None,
        )
        .unwrap()
    }

    #[test]
    fn importing_into_an_empty_tree_adds_everything_and_stores_every_secret() {
        let imp = real_import();
        let p = plan(&[], &imp.roots, &imp.secrets, MergeMode::AddOnly);
        assert_eq!(p.roots, imp.roots);
        assert_eq!(p.summary.added_folders, 2);
        assert_eq!(p.summary.added_connections, 3);
        assert_eq!(
            p.summary.unchanged + p.summary.updated_connections + p.summary.updated_folders,
            0
        );
        assert_eq!(p.secrets, imp.secrets);
        assert_eq!(
            p.summary.secrets_to_store, 3,
            "2 conexões + a pasta que define senha"
        );
    }

    #[test]
    fn reimporting_the_same_file_changes_nothing_in_either_mode() {
        let imp = real_import();
        let first = plan(&[], &imp.roots, &imp.secrets, MergeMode::AddOnly);
        let vault = first.secrets.clone();
        let current = move |id: &str| vault.get(id).cloned();
        for mode in [MergeMode::AddOnly, MergeMode::AddAndUpdate] {
            let again = plan_merge(&first.roots, &imp.roots, &imp.secrets, mode, &current);
            assert_eq!(again.roots, first.roots, "{mode:?}: árvore intacta");
            assert_eq!(
                again.summary.unchanged, 5,
                "{mode:?}: 2 pastas + 3 conexões"
            );
            assert_eq!(
                (
                    again.summary.added_folders,
                    again.summary.added_connections,
                    again.summary.updated_folders,
                    again.summary.updated_connections
                ),
                (0, 0, 0, 0),
                "{mode:?}"
            );
            assert!(again.secrets.is_empty(), "{mode:?}: nada novo para o cofre");
        }
    }

    #[test]
    fn add_only_adds_new_items_and_never_touches_existing_ones() {
        let mut existing = conn("a");
        existing.name = "nome-local".into();
        existing.host = "host-local".into();
        let mut imported_a = conn("a");
        imported_a.name = "nome-do-arquivo".into();
        imported_a.host = "host-do-arquivo".into();
        let new = conn("b");
        let p = plan(
            &[node(existing.clone())],
            &[node(imported_a), node(new)],
            &no_secrets(),
            MergeMode::AddOnly,
        );
        assert_eq!(conn_in(&p.roots, "a"), &existing);
        assert_eq!(conn_in(&p.roots, "b").id, "b");
        assert_eq!(
            (
                p.summary.added_connections,
                p.summary.unchanged,
                p.summary.updated_connections
            ),
            (1, 1, 0)
        );
    }

    #[test]
    fn update_keeps_the_terminal_mouse_the_user_picked() {
        let mut local = conn("a");
        local.terminal_mouse = Some("windows".into());
        let mut file = conn("a");
        file.name = "renomeado-no-arquivo".into();
        let p = plan(
            &[node(local)],
            &[node(file)],
            &no_secrets(),
            MergeMode::AddAndUpdate,
        );
        let merged = conn_in(&p.roots, "a");
        assert_eq!(merged.name, "renomeado-no-arquivo");
        assert_eq!(merged.terminal_mouse.as_deref(), Some("windows"));
    }

    #[test]
    fn update_keeps_the_color_the_user_picked() {
        let mut local = conn("a");
        local.color = Some("green".into());
        let mut file = conn("a");
        file.name = "renomeado-no-arquivo".into();
        let p = plan(
            &[node(local)],
            &[node(file)],
            &no_secrets(),
            MergeMode::AddAndUpdate,
        );
        let merged = conn_in(&p.roots, "a");
        assert_eq!(merged.name, "renomeado-no-arquivo");
        assert_eq!(merged.color.as_deref(), Some("green"));
    }

    #[test]
    fn update_overwrites_file_fields_and_keeps_local_only_fields() {
        let mut local = conn("a");
        local.name = "velho".into();
        local.host = "velho.example".into();
        local.port = 22;
        local.user = "velho".into();
        local.description = "desc-local".into();
        local.key_path = Some("/minha/chave".into());
        local.jump_host = Some("bastiao".into());
        local.auto_reconnect = true;
        local.inherit.jump_host = true;
        local.inherit.auto_reconnect = true;

        let mut file = conn("a");
        file.name = "novo".into();
        file.host = "novo.example".into();
        file.port = 2222;
        file.user = "novo".into();
        file.description = "desc-do-arquivo".into();
        file.panel = "painel".into();
        file.inherit = Inherit {
            user: true,
            port: true,
            auth: true,
            jump_host: false,
            auto_reconnect: false,
            startup_script: false,
            terminal_scheme: false,
            host: false,
        };

        let p = plan(
            &[node(local)],
            &[node(file)],
            &no_secrets(),
            MergeMode::AddAndUpdate,
        );
        let c = conn_in(&p.roots, "a");
        assert_eq!(
            (c.name.as_str(), c.host.as_str(), c.port, c.user.as_str()),
            ("novo", "novo.example", 2222, "novo")
        );
        assert_eq!(
            (c.description.as_str(), c.panel.as_str()),
            ("desc-do-arquivo", "painel")
        );
        assert!(c.inherit.user && c.inherit.port && c.inherit.auth);
        // Só existem aqui:
        assert_eq!(c.key_path.as_deref(), Some("/minha/chave"));
        assert_eq!(c.jump_host.as_deref(), Some("bastiao"));
        assert!(c.auto_reconnect && c.inherit.jump_host && c.inherit.auto_reconnect);
        assert_eq!(p.summary.updated_connections, 1);
    }

    #[test]
    fn update_keeps_the_position_the_user_chose() {
        // O usuário moveu "a" para dentro de "x"; o arquivo a traz na raiz.
        let tree = vec![folder(
            "x",
            FolderDefaults::default(),
            vec![node(conn("a"))],
        )];
        let mut file = conn("a");
        file.name = "renomeada".into();
        let p = plan(&tree, &[node(file)], &no_secrets(), MergeMode::AddAndUpdate);
        assert_eq!(folder_of(&p.roots, "x").children.len(), 1);
        assert_eq!(p.roots.len(), 1, "não apareceu uma cópia na raiz");
        assert_eq!(conn_in(&p.roots, "a").name, "renomeada");
    }

    #[test]
    fn new_children_go_under_the_folder_even_after_the_user_moved_it() {
        // Local: pasta "dir" foi movida para dentro de "outra". O arquivo a traz na raiz, com uma conexão nova.
        let tree = vec![folder(
            "outra",
            FolderDefaults::default(),
            vec![folder("dir", FolderDefaults::default(), vec![])],
        )];
        let imported = vec![folder(
            "dir",
            FolderDefaults::default(),
            vec![node(conn("nova"))],
        )];
        let p = plan(&tree, &imported, &no_secrets(), MergeMode::AddOnly);
        assert_eq!(p.roots.len(), 1);
        assert_eq!(folder_of(&p.roots, "dir").children.len(), 1);
        assert_eq!(count(&p.roots), 3);
    }

    #[test]
    fn new_folder_subtree_is_added_with_its_structure() {
        let imported = vec![folder(
            "a",
            FolderDefaults::default(),
            vec![
                folder("b", FolderDefaults::default(), vec![node(conn("c"))]),
                node(conn("d")),
            ],
        )];
        let p = plan(
            &[node(conn("existente"))],
            &imported,
            &no_secrets(),
            MergeMode::AddOnly,
        );
        assert_eq!(p.roots.len(), 2);
        assert_eq!(folder_of(&p.roots, "b").children.len(), 1);
        assert_eq!(folder_of(&p.roots, "a").children.len(), 2);
        assert_eq!(
            (p.summary.added_folders, p.summary.added_connections),
            (2, 2)
        );
    }

    #[test]
    fn kind_conflict_imports_under_a_fresh_id_and_remaps_the_secret() {
        // Existe uma PASTA "x"; o arquivo traz uma CONEXÃO "x" com senha.
        let existing = vec![folder("x", FolderDefaults::default(), vec![])];
        let mut file = conn("x");
        file.secret_ref = Some("x".into());
        let secrets = HashMap::from([("x".to_string(), "senha".to_string())]);
        let p = plan(&existing, &[node(file)], &secrets, MergeMode::AddAndUpdate);
        assert_eq!(p.summary.id_conflicts, 1);
        assert_eq!(p.summary.added_connections, 1);
        let mut ids = Vec::new();
        all_ids(&p.roots, &mut ids);
        assert_eq!(ids.iter().collect::<HashSet<_>>().len(), 2, "ids únicos");
        let newc = crate::resolve::testkit::all_connections(&p.roots)[0];
        assert_ne!(newc.id, "x");
        assert_eq!(newc.secret_ref.as_deref(), Some(newc.id.as_str()));
        assert_eq!(p.secrets.get(&newc.id).map(String::as_str), Some("senha"));
        assert!(
            !p.secrets.contains_key("x"),
            "a senha não vai para o id da pasta"
        );
    }

    #[test]
    fn conflict_in_the_other_direction_also_gets_a_fresh_id() {
        let existing = vec![node(conn("x"))];
        let imported = vec![folder(
            "x",
            FolderDefaults::default(),
            vec![node(conn("filha"))],
        )];
        let p = plan(&existing, &imported, &no_secrets(), MergeMode::AddOnly);
        assert_eq!(p.summary.id_conflicts, 1);
        let mut ids = Vec::new();
        all_ids(&p.roots, &mut ids);
        assert_eq!(ids.len(), 3);
        assert_eq!(ids.iter().collect::<HashSet<_>>().len(), 3);
        // A conexão "filha" ficou dentro da pasta nova, não perdida.
        let f = p
            .roots
            .iter()
            .find_map(|n| {
                if let Node::Folder(f) = n {
                    Some(f)
                } else {
                    None
                }
            })
            .unwrap();
        assert_eq!(f.children.len(), 1);
    }

    #[test]
    fn secrets_follow_the_local_auth_method() {
        let secrets = HashMap::from([
            ("pw".to_string(), "do-arquivo".to_string()),
            ("key".to_string(), "do-arquivo".to_string()),
            ("agent".to_string(), "do-arquivo".to_string()),
        ]);
        let mut pw = conn("pw");
        pw.secret_ref = Some("pw".into());
        let mut key = conn("key");
        key.key_path = Some("/k".into());
        let mut agent = conn("agent");
        agent.use_agent = true;
        let existing = vec![node(pw.clone()), node(key.clone()), node(agent.clone())];
        let file: Vec<Node> = ["pw", "key", "agent"]
            .iter()
            .map(|i| node(conn(i)))
            .collect();

        let vault = HashMap::from([("pw".to_string(), "senha-antiga".to_string())]);
        let current = |id: &str| vault.get(id).cloned();
        let p = plan_merge(
            &existing,
            &file,
            &secrets,
            MergeMode::AddAndUpdate,
            &current,
        );
        assert_eq!(
            p.secrets.len(),
            1,
            "só a conexão que usa senha é atualizada"
        );
        assert_eq!(p.secrets["pw"], "do-arquivo");
        assert_eq!(conn_in(&p.roots, "pw").secret_ref.as_deref(), Some("pw"));
        assert_eq!(conn_in(&p.roots, "key").secret_ref, None);
        assert_eq!(conn_in(&p.roots, "key").key_path.as_deref(), Some("/k"));
        assert!(conn_in(&p.roots, "agent").use_agent);

        // AddOnly nunca toca em senhas de itens existentes.
        let p = plan_merge(&existing, &file, &secrets, MergeMode::AddOnly, &current);
        assert!(p.secrets.is_empty());
    }

    #[test]
    fn unchanged_password_is_not_rewritten() {
        let mut local = conn("a");
        local.secret_ref = Some("a".into());
        let secrets = HashMap::from([("a".to_string(), "igual".to_string())]);
        let vault = HashMap::from([("a".to_string(), "igual".to_string())]);
        let current = |id: &str| vault.get(id).cloned();
        let p = plan_merge(
            &[node(local)],
            &[node(conn("a"))],
            &secrets,
            MergeMode::AddAndUpdate,
            &current,
        );
        assert!(p.secrets.is_empty());
        assert_eq!(p.summary.secrets_to_store, 0);
    }

    #[test]
    fn folder_update_only_overwrites_what_the_file_defines() {
        let local = Folder {
            id: "f".into(),
            name: "local".into(),
            color: None,
            children: vec![],
            defaults: FolderDefaults {
                user: Some("u-local".into()),
                port: Some(1111),
                auth: Some(crate::model::AuthDefaults {
                    method: AuthMethod::Key,
                    key_path: Some("/k".into()),
                    secret_ref: None,
                }),
                jump_host: Some("bastiao".into()),
                auto_reconnect: Some(true),
                startup_script: None,
                terminal_scheme: None,
                host_prefix: None,
                host_suffix: None,
            },
        };
        // O arquivo define só a porta.
        let file = Folder {
            id: "f".into(),
            name: "do-arquivo".into(),
            color: None,
            children: vec![],
            defaults: FolderDefaults {
                port: Some(2222),
                ..Default::default()
            },
        };
        let p = plan(
            &[Node::Folder(local)],
            &[Node::Folder(file)],
            &no_secrets(),
            MergeMode::AddAndUpdate,
        );
        let f = folder_of(&p.roots, "f");
        assert_eq!(f.name, "do-arquivo");
        assert_eq!(f.defaults.port, Some(2222));
        assert_eq!(
            f.defaults.user.as_deref(),
            Some("u-local"),
            "o arquivo não define usuário: o local fica"
        );
        assert_eq!(f.defaults.jump_host.as_deref(), Some("bastiao"));
        assert_eq!(f.defaults.auto_reconnect, Some(true));
        assert_eq!(
            f.defaults.auth.as_ref().unwrap().method,
            AuthMethod::Key,
            "chave local não é trocada por senha"
        );
        assert_eq!(p.summary.updated_folders, 1);
    }

    #[test]
    fn folder_password_secret_is_stored_under_the_final_folder_id() {
        let file = Folder {
            id: "F".into(),
            name: "pasta".into(),
            color: None,
            children: vec![],
            defaults: FolderDefaults {
                auth: Some(password_auth("F")),
                ..Default::default()
            },
        };
        let secrets = HashMap::from([("F".to_string(), "senha-da-pasta".to_string())]);
        let p = plan(&[], &[Node::Folder(file)], &secrets, MergeMode::AddOnly);
        assert_eq!(
            p.secrets.get("F").map(String::as_str),
            Some("senha-da-pasta")
        );
        assert_eq!(
            folder_of(&p.roots, "F")
                .defaults
                .auth
                .as_ref()
                .unwrap()
                .secret_ref
                .as_deref(),
            Some("F")
        );
    }

    #[test]
    fn existing_items_missing_from_the_file_are_kept() {
        let existing = vec![node(conn("so-aqui")), node(conn("em-ambos"))];
        let p = plan(
            &existing,
            &[node(conn("em-ambos"))],
            &no_secrets(),
            MergeMode::AddAndUpdate,
        );
        assert_eq!(count(&p.roots), 2, "importar não apaga nada");
    }

    // ---- propriedades ----

    /// Importação derivada de `existing`: parte dos mesmos ids (alguns alterados), mais itens novos.
    fn derive_import(r: &mut Rng, existing: &[Node], n: &mut usize) -> Vec<Node> {
        let mut out = Vec::new();
        for node_ in existing {
            match node_ {
                Node::Connection(c) if r.chance(60) => {
                    let mut c = c.clone();
                    if r.chance(50) {
                        c.name = format!("{}-arq", c.name);
                        c.host = format!("novo-{}", c.host);
                        c.port = c.port.wrapping_add(1);
                    }
                    c.inherit = Inherit {
                        user: r.chance(50),
                        port: r.chance(50),
                        auth: r.chance(50),
                        jump_host: c.inherit.jump_host,
                        auto_reconnect: c.inherit.auto_reconnect,
                        startup_script: c.inherit.startup_script,
                        terminal_scheme: c.inherit.terminal_scheme,
                        host: c.inherit.host,
                    };
                    out.push(Node::Connection(c));
                }
                Node::Folder(f) if r.chance(60) => {
                    let mut nf = f.clone();
                    nf.children = derive_import(r, &f.children, n);
                    if r.chance(30) {
                        nf.name = format!("{}-arq", nf.name);
                    }
                    out.push(Node::Folder(nf));
                }
                _ => {}
            }
        }
        for _ in 0..r.below(3) {
            *n += 1;
            let mut c = random_conn(r, n);
            c.id = format!("novo{n}");
            out.push(Node::Connection(c));
        }
        out
    }

    fn id_set(nodes: &[Node]) -> HashSet<String> {
        let mut v = Vec::new();
        all_ids(nodes, &mut v);
        v.into_iter().collect()
    }

    #[test]
    fn property_ids_stay_unique_nothing_is_lost_and_counts_add_up() {
        for seed in 1..=1500u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let existing = random_tree(&mut r, 4, &mut n);
            let imported = derive_import(&mut r, &existing, &mut n);
            for mode in [MergeMode::AddOnly, MergeMode::AddAndUpdate] {
                let p = plan(&existing, &imported, &no_secrets(), mode);
                let mut ids = Vec::new();
                all_ids(&p.roots, &mut ids);
                assert_eq!(
                    ids.len(),
                    id_set(&p.roots).len(),
                    "semente {seed} {mode:?}: ids duplicados"
                );
                for id in id_set(&existing) {
                    assert!(
                        id_set(&p.roots).contains(&id),
                        "semente {seed} {mode:?}: perdeu {id}"
                    );
                }
                for id in id_set(&imported) {
                    assert!(
                        id_set(&p.roots).contains(&id),
                        "semente {seed} {mode:?}: não trouxe {id}"
                    );
                }
                let s = &p.summary;
                assert_eq!(
                    s.added_folders
                        + s.added_connections
                        + s.updated_folders
                        + s.updated_connections
                        + s.unchanged,
                    count(&imported),
                    "semente {seed} {mode:?}: contagens"
                );
                assert_eq!(
                    count(&p.roots),
                    count(&existing) + s.added_folders + s.added_connections,
                    "semente {seed} {mode:?}"
                );
                assert_eq!(s.id_conflicts, 0);
                if mode == MergeMode::AddOnly {
                    assert_eq!(s.updated_folders + s.updated_connections, 0);
                }
            }
        }
    }

    #[test]
    fn property_add_only_leaves_every_existing_node_exactly_as_it_was() {
        for seed in 1..=800u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let existing = random_tree(&mut r, 4, &mut n);
            let imported = derive_import(&mut r, &existing, &mut n);
            let p = plan(&existing, &imported, &no_secrets(), MergeMode::AddOnly);
            for c in all_connections(&existing) {
                assert_eq!(conn_in(&p.roots, &c.id), c, "semente {seed}: {}", c.id);
            }
            // Pastas existentes: mesmo nome e padrões (os filhos podem ter crescido).
            fn check(a: &[Node], b: &[Node], seed: u64) {
                for n in a {
                    if let Node::Folder(f) = n {
                        let g = folder_of(b, &f.id);
                        assert_eq!(
                            (&f.name, &f.defaults),
                            (&g.name, &g.defaults),
                            "semente {seed}"
                        );
                        check(&f.children, b, seed);
                    }
                }
            }
            check(&existing, &p.roots, seed);
        }
    }

    #[test]
    fn property_merging_twice_is_the_same_as_merging_once() {
        for seed in 1..=800u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let existing = random_tree(&mut r, 4, &mut n);
            let imported = derive_import(&mut r, &existing, &mut n);
            for mode in [MergeMode::AddOnly, MergeMode::AddAndUpdate] {
                let once = plan(&existing, &imported, &no_secrets(), mode);
                let twice = plan(&once.roots, &imported, &no_secrets(), mode);
                assert_eq!(once.roots, twice.roots, "semente {seed} {mode:?}");
                let s = &twice.summary;
                assert_eq!(
                    s.added_folders
                        + s.added_connections
                        + s.updated_folders
                        + s.updated_connections,
                    0,
                    "semente {seed} {mode:?}"
                );
                assert_eq!(s.unchanged, count(&imported));
            }
        }
    }

    #[test]
    fn update_never_changes_anything_the_file_does_not_control() {
        for seed in 1..=600u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let existing = random_tree(&mut r, 4, &mut n);
            let imported = derive_import(&mut r, &existing, &mut n);
            let p = plan(&existing, &imported, &no_secrets(), MergeMode::AddAndUpdate);
            for c in all_connections(&existing) {
                let after = conn_in(&p.roots, &c.id);
                assert_eq!(
                    (
                        &after.key_path,
                        after.use_agent,
                        &after.jump_host,
                        after.auto_reconnect
                    ),
                    (&c.key_path, c.use_agent, &c.jump_host, c.auto_reconnect),
                    "semente {seed}"
                );
                assert_eq!(
                    (after.inherit.jump_host, after.inherit.auto_reconnect),
                    (c.inherit.jump_host, c.inherit.auto_reconnect)
                );
            }
        }
    }

    #[test]
    fn scales_to_thousands_of_nodes() {
        // 60 pastas x 80 conexões = 4860 nós já existentes; o arquivo traz tudo + 600 novas.
        let build = |extra: bool| -> Vec<Node> {
            (0..60)
                .map(|i| {
                    let mut kids: Vec<Node> = (0..80)
                        .map(|j| {
                            let mut c = conn(&format!("c{i}-{j}"));
                            c.name = format!("nome-{i}-{j}");
                            node(c)
                        })
                        .collect();
                    if extra {
                        kids.extend((0..10).map(|j| node(conn(&format!("novo{i}-{j}")))));
                    }
                    folder(&format!("f{i}"), FolderDefaults::default(), kids)
                })
                .collect()
        };
        let existing = build(false);
        let imported = build(true);
        let t0 = std::time::Instant::now();
        let p = plan(&existing, &imported, &no_secrets(), MergeMode::AddAndUpdate);
        let dt = t0.elapsed();
        assert_eq!(p.summary.added_connections, 600);
        assert_eq!(p.summary.unchanged, 60 + 4800);
        assert_eq!(count(&p.roots), 60 + 4800 + 600);
        assert!(dt.as_secs_f64() < 5.0, "merge lento demais: {dt:?}");
    }
}
