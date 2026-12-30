//! Valores efetivos de uma conexão: o que ela define por conta própria ou herda das pastas.
//!
//! Regra: se a conexão marca `inherit.<campo>`, vale o valor da pasta MAIS PRÓXIMA (subindo a
//! partir da pasta que a contém) que define o campo; pastas que não o definem deixam passar.
//! Se nenhuma pasta o define, vale o valor da própria conexão. Este módulo é a única fonte de
//! verdade para isso: é ele que decide com quais credenciais o app conecta.

use crate::model::{AuthDefaults, AuthMethod, Connection, Folder, FolderDefaults, Node};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Source {
    /// Valor da própria conexão.
    Own,
    /// Herdado desta pasta.
    Folder { id: String, name: String },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Resolved<T> {
    pub value: T,
    pub source: Source,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Effective {
    pub user: Resolved<String>,
    pub port: Resolved<u16>,
    pub auth: Resolved<AuthDefaults>,
    pub jump_host: Resolved<Option<String>>,
    pub auto_reconnect: Resolved<bool>,
    /// Texto do script de inicialização (vazio = nenhum).
    pub startup_script: Resolved<String>,
    /// Esquema de cores do terminal (vazio = o das Preferências).
    pub terminal_scheme: Resolved<String>,
    /// Host completo (prefixo da pasta + host da conexão + sufixo da pasta) usado para conectar.
    pub host: Resolved<String>,
}

/// O que uma conexão nova colocada numa pasta herdaria (nada = nenhuma pasta define o campo).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct FolderView {
    pub user: Option<Resolved<String>>,
    pub port: Option<Resolved<u16>>,
    pub auth: Option<Resolved<AuthDefaults>>,
    pub jump_host: Option<Resolved<String>>,
    pub auto_reconnect: Option<Resolved<bool>>,
    pub startup_script: Option<Resolved<String>>,
    pub terminal_scheme: Option<Resolved<String>>,
    pub host_prefix: Option<Resolved<String>>,
    pub host_suffix: Option<Resolved<String>>,
}

/// Autenticação definida na própria conexão.
pub fn own_auth(c: &Connection) -> AuthDefaults {
    let method = if c.use_agent {
        AuthMethod::Agent
    } else if c.interactive {
        AuthMethod::Interactive
    } else if c.key_path.is_some() {
        AuthMethod::Key
    } else {
        AuthMethod::Password
    };
    AuthDefaults {
        method,
        key_path: c.key_path.clone(),
        secret_ref: c.secret_ref.clone(),
    }
}

fn from_folder(f: &Folder) -> Source {
    Source::Folder {
        id: f.id.clone(),
        name: f.name.clone(),
    }
}

/// Pasta mais próxima (último elemento do caminho) que define o campo escolhido por `pick`.
fn nearest<'a, T>(
    ancestors: &[&'a Folder],
    pick: impl Fn(&'a FolderDefaults) -> Option<T>,
) -> Option<(T, &'a Folder)> {
    ancestors
        .iter()
        .rev()
        .find_map(|f| pick(&f.defaults).map(|v| (v, *f)))
}

/// O valor herdado, só se a conexão marcou "herdar" e alguma pasta o define.
fn pick_or_own<T>(inherit: bool, picked: Option<(T, &Folder)>) -> Option<(T, Source)> {
    if inherit {
        picked.map(|(v, f)| (v, from_folder(f)))
    } else {
        None
    }
}

/// Resolve uma conexão dado o caminho de pastas que a contém (da raiz para a mais próxima).
pub fn resolve(c: &Connection, ancestors: &[&Folder]) -> Effective {
    let user = pick_or_own(c.inherit.user, nearest(ancestors, |d| d.user.clone()));
    let port = pick_or_own(c.inherit.port, nearest(ancestors, |d| d.port));
    let auth = pick_or_own(c.inherit.auth, nearest(ancestors, |d| d.auth.clone()));
    let jump = pick_or_own(
        c.inherit.jump_host,
        nearest(ancestors, |d| d.jump_host.clone()),
    );
    let auto = pick_or_own(
        c.inherit.auto_reconnect,
        nearest(ancestors, |d| d.auto_reconnect),
    );

    let (jump_value, jump_source) = match jump {
        // Um jump host herdado nunca aponta para a própria conexão (o bastião não passa por si).
        Some((j, src)) => ((j != c.id).then_some(j), src),
        None => (c.jump_host.clone(), Source::Own),
    };
    let (user_v, user_s) = user.unwrap_or_else(|| (c.user.clone(), Source::Own));
    let (port_v, port_s) = port.unwrap_or((c.port, Source::Own));
    let (auth_v, auth_s) = auth.unwrap_or_else(|| (own_auth(c), Source::Own));
    let (auto_v, auto_s) = auto.unwrap_or((c.auto_reconnect, Source::Own));
    let script = pick_or_own(
        c.inherit.startup_script,
        nearest(ancestors, |d| d.startup_script.clone()),
    );
    let (script_v, script_s) =
        script.unwrap_or_else(|| (c.startup_script.clone().unwrap_or_default(), Source::Own));
    let scheme = pick_or_own(
        c.inherit.terminal_scheme,
        nearest(ancestors, |d| d.terminal_scheme.clone()),
    );
    let (scheme_v, scheme_s) =
        scheme.unwrap_or_else(|| (c.terminal_scheme.clone().unwrap_or_default(), Source::Own));
    let (host_v, host_s) = complete_host(c, ancestors);

    Effective {
        user: Resolved {
            value: user_v,
            source: user_s,
        },
        port: Resolved {
            value: port_v,
            source: port_s,
        },
        auth: Resolved {
            value: auth_v,
            source: auth_s,
        },
        jump_host: Resolved {
            value: jump_value,
            source: jump_source,
        },
        auto_reconnect: Resolved {
            value: auto_v,
            source: auto_s,
        },
        startup_script: Resolved {
            value: script_v,
            source: script_s,
        },
        terminal_scheme: Resolved {
            value: scheme_v,
            source: scheme_s,
        },
        host: Resolved {
            value: host_v,
            source: host_s,
        },
    }
}

/// Host usado para conectar: com «completar pela pasta» ligado, prefixo e sufixo vêm da pasta mais
/// próxima que define cada um; sem nenhum, vale o host da própria conexão.
fn complete_host(c: &Connection, ancestors: &[&Folder]) -> (String, Source) {
    if !c.inherit.host {
        return (c.host.clone(), Source::Own);
    }
    let prefix = nearest(ancestors, |d| d.host_prefix.clone());
    let suffix = nearest(ancestors, |d| d.host_suffix.clone());
    let source = prefix
        .as_ref()
        .map(|(_, f)| from_folder(f))
        .or_else(|| suffix.as_ref().map(|(_, f)| from_folder(f)))
        .unwrap_or(Source::Own);
    let host = format!(
        "{}{}{}",
        prefix.map(|(p, _)| p).unwrap_or_default(),
        c.host.trim(),
        suffix.map(|(s, _)| s).unwrap_or_default()
    );
    (host, source)
}

/// Conexão e o caminho de pastas até ela.
pub fn find_with_path<'a>(
    roots: &'a [Node],
    id: &str,
) -> Option<(&'a Connection, Vec<&'a Folder>)> {
    fn go<'a>(nodes: &'a [Node], id: &str, stack: &mut Vec<&'a Folder>) -> Option<&'a Connection> {
        for n in nodes {
            match n {
                Node::Connection(c) if c.id == id => return Some(c),
                Node::Folder(f) => {
                    stack.push(f);
                    if let Some(c) = go(&f.children, id, stack) {
                        return Some(c);
                    }
                    stack.pop();
                }
                _ => {}
            }
        }
        None
    }
    let mut stack = Vec::new();
    go(roots, id, &mut stack).map(|c| (c, stack))
}

pub fn effective(roots: &[Node], conn_id: &str) -> Option<Effective> {
    find_with_path(roots, conn_id).map(|(c, path)| resolve(c, &path))
}

/// Valor efetivo de todas as conexões em uma só passagem.
pub fn effective_all(roots: &[Node]) -> HashMap<String, Effective> {
    fn go<'a>(
        nodes: &'a [Node],
        stack: &mut Vec<&'a Folder>,
        out: &mut HashMap<String, Effective>,
    ) {
        for n in nodes {
            match n {
                Node::Connection(c) => {
                    out.insert(c.id.clone(), resolve(c, stack));
                }
                Node::Folder(f) => {
                    stack.push(f);
                    go(&f.children, stack, out);
                    stack.pop();
                }
            }
        }
    }
    let mut out = HashMap::new();
    go(roots, &mut Vec::new(), &mut out);
    out
}

/// O que herdaria uma conexão colocada em `parent` (None = raiz: nada). `None` se a pasta não existe.
pub fn folder_view(roots: &[Node], parent: Option<&str>) -> Option<FolderView> {
    let Some(parent) = parent else {
        return Some(FolderView::default());
    };
    fn path_to<'a>(nodes: &'a [Node], id: &str, stack: &mut Vec<&'a Folder>) -> bool {
        for n in nodes {
            if let Node::Folder(f) = n {
                stack.push(f);
                if f.id == id || path_to(&f.children, id, stack) {
                    return true;
                }
                stack.pop();
            }
        }
        false
    }
    let mut path = Vec::new();
    if !path_to(roots, parent, &mut path) {
        return None;
    }
    Some(FolderView {
        user: wrap(nearest(&path, |d| d.user.clone())),
        port: wrap(nearest(&path, |d| d.port)),
        auth: wrap(nearest(&path, |d| d.auth.clone())),
        jump_host: wrap(nearest(&path, |d| d.jump_host.clone())),
        auto_reconnect: wrap(nearest(&path, |d| d.auto_reconnect)),
        startup_script: wrap(nearest(&path, |d| d.startup_script.clone())),
        terminal_scheme: wrap(nearest(&path, |d| d.terminal_scheme.clone())),
        host_prefix: wrap(nearest(&path, |d| d.host_prefix.clone())),
        host_suffix: wrap(nearest(&path, |d| d.host_suffix.clone())),
    })
}

fn wrap<T>(p: Option<(T, &Folder)>) -> Option<Resolved<T>> {
    p.map(|(value, f)| Resolved {
        value,
        source: from_folder(f),
    })
}

/// Campos de pasta que a poda enxerga (os que o importador do mRemoteNG preenche).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Field {
    User,
    Port,
    Auth,
}

/// Remove padrões de pasta que nenhuma conexão realmente herda (o mRemoteNG grava, por exemplo,
/// a porta 3389 em toda pasta). Devolve os ids de pastas cuja autenticação padrão foi mantida.
pub fn prune_unused_defaults(roots: &mut [Node]) -> HashSet<String> {
    fn collect<'a>(
        nodes: &'a [Node],
        stack: &mut Vec<&'a Folder>,
        used: &mut HashSet<(String, Field)>,
    ) {
        for n in nodes {
            match n {
                Node::Connection(c) => {
                    let mut mark =
                        |inherit: bool, field: Field, has: &dyn Fn(&FolderDefaults) -> bool| {
                            if inherit {
                                if let Some(f) = stack.iter().rev().find(|f| has(&f.defaults)) {
                                    used.insert((f.id.clone(), field));
                                }
                            }
                        };
                    mark(c.inherit.user, Field::User, &|d| d.user.is_some());
                    mark(c.inherit.port, Field::Port, &|d| d.port.is_some());
                    mark(c.inherit.auth, Field::Auth, &|d| d.auth.is_some());
                }
                Node::Folder(f) => {
                    stack.push(f);
                    collect(&f.children, stack, used);
                    stack.pop();
                }
            }
        }
    }
    fn apply(nodes: &mut [Node], used: &HashSet<(String, Field)>, kept_auth: &mut HashSet<String>) {
        for n in nodes {
            if let Node::Folder(f) = n {
                let keep = |field| used.contains(&(f.id.clone(), field));
                if !keep(Field::User) {
                    f.defaults.user = None;
                }
                if !keep(Field::Port) {
                    f.defaults.port = None;
                }
                if !keep(Field::Auth) {
                    f.defaults.auth = None;
                } else {
                    kept_auth.insert(f.id.clone());
                }
                apply(&mut f.children, used, kept_auth);
            }
        }
    }
    let mut used = HashSet::new();
    collect(roots, &mut Vec::new(), &mut used);
    let mut kept_auth = HashSet::new();
    apply(roots, &used, &mut kept_auth);
    kept_auth
}

#[cfg(test)]
pub(crate) mod testkit {
    //! Construtores e gerador aleatório de árvores, compartilhados pelos testes de resolve/target/merge.
    use crate::model::*;

    pub fn conn(id: &str) -> Connection {
        Connection {
            id: id.into(),
            name: format!("conn-{id}"),
            host: format!("{id}.example"),
            port: 22,
            user: "own-user".into(),
            protocol: Protocol::Ssh2,
            description: String::new(),
            panel: String::new(),
            secret_ref: None,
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

    pub fn folder(id: &str, defaults: FolderDefaults, children: Vec<Node>) -> Node {
        Node::Folder(Folder {
            id: id.into(),
            name: format!("dir-{id}"),
            children,
            defaults,
            color: None,
        })
    }

    pub fn all_inherit() -> Inherit {
        Inherit {
            user: true,
            port: true,
            auth: true,
            jump_host: true,
            auto_reconnect: true,
            startup_script: true,
            terminal_scheme: true,
            host: true,
        }
    }

    pub fn password_auth(secret: &str) -> AuthDefaults {
        AuthDefaults {
            method: AuthMethod::Password,
            key_path: None,
            secret_ref: Some(secret.into()),
        }
    }

    /// Gerador congruencial linear: determinístico por semente, sem dependências.
    pub struct Rng(pub u64);
    impl Rng {
        pub fn next(&mut self) -> u64 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            self.0 >> 33
        }
        pub fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
        pub fn chance(&mut self, pct: u64) -> bool {
            self.below(100) < pct
        }
    }

    pub fn random_defaults(r: &mut Rng, n: &mut usize) -> FolderDefaults {
        *n += 1;
        FolderDefaults {
            user: r.chance(40).then(|| format!("fu{n}")),
            port: r.chance(40).then(|| 1000 + (*n as u16)),
            auth: r.chance(40).then(|| match r.below(3) {
                0 => password_auth(&format!("fs{n}")),
                1 => AuthDefaults {
                    method: AuthMethod::Key,
                    key_path: Some(format!("/k/{n}")),
                    secret_ref: None,
                },
                _ => AuthDefaults {
                    method: AuthMethod::Agent,
                    key_path: None,
                    secret_ref: None,
                },
            }),
            jump_host: r.chance(30).then(|| format!("j{}", r.below(8))),
            auto_reconnect: r.chance(40).then(|| r.chance(50)),
            startup_script: r.chance(40).then(|| format!("echo f{n}")),
            terminal_scheme: r.chance(40).then(|| format!("nord{n}")),
            host_prefix: r.chance(35).then(|| format!("p{n}.")),
            host_suffix: r.chance(35).then(|| format!(".s{n}")),
        }
    }

    pub fn random_conn(r: &mut Rng, n: &mut usize) -> Connection {
        *n += 1;
        let mut c = conn(&format!("c{n}"));
        c.user = format!("own{n}");
        c.port = 2000 + (*n as u16);
        c.auto_reconnect = r.chance(50);
        c.startup_script = r.chance(50).then(|| format!("echo own{n}"));
        c.terminal_scheme = r.chance(40).then(|| format!("own-scheme{n}"));
        c.jump_host = r.chance(30).then(|| format!("j{}", r.below(8)));
        match r.below(3) {
            0 => c.secret_ref = Some(format!("cs{n}")),
            1 => c.key_path = Some(format!("/own/{n}")),
            _ => c.use_agent = true,
        }
        c.inherit = Inherit {
            user: r.chance(50),
            port: r.chance(50),
            auth: r.chance(50),
            jump_host: r.chance(50),
            auto_reconnect: r.chance(50),
            startup_script: r.chance(50),
            terminal_scheme: r.chance(50),
            host: r.chance(50),
        };
        c
    }

    pub fn random_tree(r: &mut Rng, depth: u32, n: &mut usize) -> Vec<Node> {
        let count = 1 + r.below(4);
        (0..count)
            .map(|_| {
                if depth > 0 && r.chance(45) {
                    *n += 1;
                    let id = format!("f{n}");
                    let defaults = random_defaults(r, n);
                    folder(&id, defaults, random_tree(r, depth - 1, n))
                } else {
                    Node::Connection(random_conn(r, n))
                }
            })
            .collect()
    }

    pub fn all_connections(nodes: &[Node]) -> Vec<&Connection> {
        let mut out = Vec::new();
        for n in nodes {
            match n {
                Node::Connection(c) => out.push(c),
                Node::Folder(f) => out.extend(all_connections(&f.children)),
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::testkit::*;
    use super::*;
    use crate::model::Inherit;

    fn defs() -> FolderDefaults {
        FolderDefaults::default()
    }

    fn eff(roots: &[Node], id: &str) -> Effective {
        effective(roots, id).expect("conexão")
    }

    fn fsrc(id: &str) -> Source {
        Source::Folder {
            id: id.into(),
            name: format!("dir-{id}"),
        }
    }

    #[test]
    fn without_inherit_flags_everything_is_own_even_under_rich_folders() {
        let mut c = conn("c");
        c.user = "meu".into();
        c.port = 2222;
        c.jump_host = Some("j".into());
        c.auto_reconnect = true;
        let d = FolderDefaults {
            user: Some("pasta".into()),
            port: Some(9),
            auth: Some(password_auth("fs")),
            jump_host: Some("pj".into()),
            auto_reconnect: Some(false),
            startup_script: None,
            terminal_scheme: None,
            host_prefix: None,
            host_suffix: None,
        };
        let tree = vec![folder("f", d, vec![Node::Connection(c)])];
        let e = eff(&tree, "c");
        assert_eq!(
            e.user,
            Resolved {
                value: "meu".into(),
                source: Source::Own
            }
        );
        assert_eq!(
            e.port,
            Resolved {
                value: 2222,
                source: Source::Own
            }
        );
        assert_eq!(
            e.jump_host,
            Resolved {
                value: Some("j".into()),
                source: Source::Own
            }
        );
        assert_eq!(
            e.auto_reconnect,
            Resolved {
                value: true,
                source: Source::Own
            }
        );
        assert_eq!(e.auth.source, Source::Own);
    }

    #[test]
    fn inherits_from_the_nearest_defining_ancestor() {
        let mut c = conn("c");
        c.inherit.user = true;
        let tree = vec![folder(
            "a",
            FolderDefaults {
                user: Some("avo".into()),
                ..defs()
            },
            vec![folder(
                "b",
                FolderDefaults {
                    user: Some("pai".into()),
                    ..defs()
                },
                vec![folder("c0", defs(), vec![Node::Connection(c)])],
            )],
        )];
        let e = eff(&tree, "c");
        assert_eq!(
            e.user,
            Resolved {
                value: "pai".into(),
                source: fsrc("b")
            }
        );
    }

    #[test]
    fn folders_that_do_not_define_the_field_pass_it_through() {
        let mut c = conn("c");
        c.inherit.port = true;
        let tree = vec![folder(
            "a",
            FolderDefaults {
                port: Some(2200),
                ..defs()
            },
            vec![folder(
                "b",
                FolderDefaults {
                    user: Some("x".into()),
                    ..defs()
                },
                vec![Node::Connection(c)],
            )],
        )];
        assert_eq!(
            eff(&tree, "c").port,
            Resolved {
                value: 2200,
                source: fsrc("a")
            }
        );
    }

    #[test]
    fn falls_back_to_own_value_when_no_ancestor_defines_it() {
        let mut c = conn("c");
        c.user = "proprio".into();
        c.inherit = all_inherit();
        let tree = vec![folder("a", defs(), vec![Node::Connection(c)])];
        let e = eff(&tree, "c");
        assert_eq!(
            e.user,
            Resolved {
                value: "proprio".into(),
                source: Source::Own
            }
        );
        assert_eq!(e.jump_host.source, Source::Own);
    }

    #[test]
    fn root_level_connection_has_nothing_to_inherit() {
        let mut c = conn("c");
        c.inherit = all_inherit();
        let tree = vec![Node::Connection(c)];
        assert_eq!(eff(&tree, "c").user.source, Source::Own);
    }

    #[test]
    fn each_field_inherits_independently() {
        let mut c = conn("c");
        c.inherit.user = true; // só o usuário
        let d = FolderDefaults {
            user: Some("u".into()),
            port: Some(7),
            ..defs()
        };
        let tree = vec![folder("f", d, vec![Node::Connection(c)])];
        let e = eff(&tree, "c");
        assert_eq!(e.user.value, "u");
        assert_eq!(
            e.port,
            Resolved {
                value: 22,
                source: Source::Own
            }
        );
    }

    #[test]
    fn auth_is_inherited_as_a_unit_replacing_own_key_and_secret() {
        let mut c = conn("c");
        c.key_path = Some("/minha".into());
        c.use_agent = false;
        c.inherit.auth = true;
        let d = FolderDefaults {
            auth: Some(password_auth("fs")),
            ..defs()
        };
        let tree = vec![folder("f", d, vec![Node::Connection(c)])];
        let e = eff(&tree, "c");
        assert_eq!(e.auth.value, password_auth("fs"));
        assert_eq!(e.auth.source, fsrc("f"));
    }

    #[test]
    fn own_auth_method_precedence_is_agent_then_key_then_password() {
        let mut c = conn("c");
        c.secret_ref = Some("s".into());
        assert_eq!(own_auth(&c).method, AuthMethod::Password);
        c.key_path = Some("/k".into());
        assert_eq!(own_auth(&c).method, AuthMethod::Key);
        c.use_agent = true;
        assert_eq!(own_auth(&c).method, AuthMethod::Agent);
    }

    #[test]
    fn inherited_jump_never_points_to_the_connection_itself() {
        let mut bastion = conn("bastion");
        bastion.inherit.jump_host = true;
        let mut other = conn("other");
        other.inherit.jump_host = true;
        let d = FolderDefaults {
            jump_host: Some("bastion".into()),
            ..defs()
        };
        let tree = vec![folder(
            "lab",
            d,
            vec![Node::Connection(bastion), Node::Connection(other)],
        )];
        assert_eq!(
            eff(&tree, "bastion").jump_host.value,
            None,
            "o bastião não passa por si mesmo"
        );
        assert_eq!(eff(&tree, "other").jump_host.value, Some("bastion".into()));
    }

    #[test]
    fn own_jump_pointing_to_itself_is_not_rewritten_here() {
        // Auto-referência explícita é erro de configuração: o resolvedor não a esconde
        // (quem monta o alvo detecta o ciclo e avisa).
        let mut c = conn("c");
        c.jump_host = Some("c".into());
        let tree = vec![Node::Connection(c)];
        assert_eq!(eff(&tree, "c").jump_host.value, Some("c".into()));
    }

    #[test]
    fn host_is_completed_with_the_prefix_and_suffix_of_the_nearest_folders() {
        let mut c = conn("c");
        c.host = "21".into();
        c.inherit.host = true;
        let outer = FolderDefaults {
            host_prefix: Some("10.51.".into()),
            host_suffix: Some(".corp".into()),
            ..Default::default()
        };
        let inner = FolderDefaults {
            host_prefix: Some("10.51.10.".into()), // vence o de fora
            ..Default::default()
        };
        let tree = vec![folder(
            "o",
            outer,
            vec![folder("i", inner, vec![Node::Connection(c.clone())])],
        )];
        let e = eff(&tree, "c");
        assert_eq!(e.host.value, "10.51.10.21.corp"); // prefixo de dentro, sufixo de fora
        assert!(matches!(&e.host.source, Source::Folder { id, .. } if id == "i"));
        // sem "completar": vale o host da conexão como está
        c.inherit.host = false;
        let tree = vec![folder(
            "o",
            FolderDefaults {
                host_prefix: Some("x.".into()),
                ..Default::default()
            },
            vec![Node::Connection(c.clone())],
        )];
        assert_eq!(eff(&tree, "c").host.value, "21");
        assert_eq!(eff(&tree, "c").host.source, Source::Own);
        // ligado, mas nenhuma pasta define: o host da conexão
        c.inherit.host = true;
        let tree = vec![folder(
            "o",
            FolderDefaults::default(),
            vec![Node::Connection(c)],
        )];
        assert_eq!(eff(&tree, "c").host.value, "21");
    }

    #[test]
    fn startup_script_is_inherited_from_the_nearest_folder_or_stays_own() {
        let mut c = conn("c");
        c.startup_script = Some("echo proprio".into());
        let d = FolderDefaults {
            startup_script: Some("cd /srv\nls".into()),
            ..Default::default()
        };
        // sem herdar: vale o da conexão
        let tree = vec![folder("f", d.clone(), vec![Node::Connection(c.clone())])];
        let e = eff(&tree, "c");
        assert_eq!(e.startup_script.value, "echo proprio");
        assert_eq!(e.startup_script.source, Source::Own);
        // herdando: vale o da pasta, e a pasta é a origem
        c.inherit.startup_script = true;
        let tree = vec![folder("f", d, vec![Node::Connection(c.clone())])];
        let e = eff(&tree, "c");
        assert_eq!(e.startup_script.value, "cd /srv\nls");
        assert!(matches!(e.startup_script.source, Source::Folder { .. }));
        // herdando de uma pasta que não define nada: volta para o da conexão
        let tree = vec![folder(
            "f",
            FolderDefaults::default(),
            vec![Node::Connection(c)],
        )];
        assert_eq!(eff(&tree, "c").startup_script.value, "echo proprio");
    }

    #[test]
    fn auto_reconnect_false_in_folder_overrides_own_true() {
        let mut c = conn("c");
        c.auto_reconnect = true;
        c.inherit.auto_reconnect = true;
        let d = FolderDefaults {
            auto_reconnect: Some(false),
            ..defs()
        };
        let tree = vec![folder("f", d, vec![Node::Connection(c)])];
        assert!(!eff(&tree, "c").auto_reconnect.value);
    }

    #[test]
    fn moving_a_connection_changes_what_it_inherits() {
        let mut c = conn("c");
        c.inherit.user = true;
        let mk = |parent_user: &str, other: &str| {
            vec![
                folder(
                    "a",
                    FolderDefaults {
                        user: Some(parent_user.into()),
                        ..defs()
                    },
                    vec![],
                ),
                folder(
                    "b",
                    FolderDefaults {
                        user: Some(other.into()),
                        ..defs()
                    },
                    vec![],
                ),
            ]
        };
        let mut t = mk("ua", "ub");
        if let Node::Folder(f) = &mut t[0] {
            f.children.push(Node::Connection(c.clone()));
        }
        assert_eq!(eff(&t, "c").user.value, "ua");
        let mut t = mk("ua", "ub");
        if let Node::Folder(f) = &mut t[1] {
            f.children.push(Node::Connection(c.clone()));
        }
        assert_eq!(eff(&t, "c").user.value, "ub");
        c.inherit.user = false;
        let mut t = mk("ua", "ub");
        if let Node::Folder(f) = &mut t[1] {
            f.children.push(Node::Connection(c));
        }
        assert_eq!(eff(&t, "c").user.value, "own-user");
    }

    #[test]
    fn unknown_connection_has_no_effective_value() {
        assert!(effective(&[], "nada").is_none());
        let tree = vec![folder("f", defs(), vec![])];
        assert!(effective(&tree, "f").is_none(), "pasta não é conexão");
    }

    #[test]
    fn effective_all_matches_effective_for_every_connection() {
        let mut r = Rng(7);
        for _ in 0..200 {
            let mut n = 0;
            let tree = random_tree(&mut r, 5, &mut n);
            let all = effective_all(&tree);
            let conns = all_connections(&tree);
            assert_eq!(all.len(), conns.len());
            for c in conns {
                assert_eq!(all[&c.id], effective(&tree, &c.id).unwrap());
            }
        }
    }

    // ---- oráculo: implementação independente (sobe pelos pais em vez de descer carregando pilha) ----

    fn oracle(roots: &[Node], id: &str) -> Effective {
        let mut parent: HashMap<String, Option<&Folder>> = HashMap::new();
        let mut conns: HashMap<String, &Connection> = HashMap::new();
        fn index<'a>(
            nodes: &'a [Node],
            up: Option<&'a Folder>,
            parent: &mut HashMap<String, Option<&'a Folder>>,
            conns: &mut HashMap<String, &'a Connection>,
        ) {
            for n in nodes {
                match n {
                    Node::Connection(c) => {
                        parent.insert(c.id.clone(), up);
                        conns.insert(c.id.clone(), c);
                    }
                    Node::Folder(f) => {
                        parent.insert(f.id.clone(), up);
                        index(&f.children, Some(f), parent, conns);
                    }
                }
            }
        }
        index(roots, None, &mut parent, &mut conns);
        let c = conns[id];
        let climb = |has: &dyn Fn(&FolderDefaults) -> bool| -> Option<&Folder> {
            let mut cur = parent[id];
            while let Some(f) = cur {
                if has(&f.defaults) {
                    return Some(f);
                }
                cur = parent[f.id.as_str()];
            }
            None
        };
        let src = |f: &Folder| Source::Folder {
            id: f.id.clone(),
            name: f.name.clone(),
        };

        let user = match (c.inherit.user, climb(&|d| d.user.is_some())) {
            (true, Some(f)) => Resolved {
                value: f.defaults.user.clone().unwrap(),
                source: src(f),
            },
            _ => Resolved {
                value: c.user.clone(),
                source: Source::Own,
            },
        };
        let port = match (c.inherit.port, climb(&|d| d.port.is_some())) {
            (true, Some(f)) => Resolved {
                value: f.defaults.port.unwrap(),
                source: src(f),
            },
            _ => Resolved {
                value: c.port,
                source: Source::Own,
            },
        };
        let auth = match (c.inherit.auth, climb(&|d| d.auth.is_some())) {
            (true, Some(f)) => Resolved {
                value: f.defaults.auth.clone().unwrap(),
                source: src(f),
            },
            _ => Resolved {
                value: own_auth(c),
                source: Source::Own,
            },
        };
        let jump_host = match (c.inherit.jump_host, climb(&|d| d.jump_host.is_some())) {
            (true, Some(f)) => {
                let j = f.defaults.jump_host.clone().unwrap();
                Resolved {
                    value: if j == c.id { None } else { Some(j) },
                    source: src(f),
                }
            }
            _ => Resolved {
                value: c.jump_host.clone(),
                source: Source::Own,
            },
        };
        let auto_reconnect = match (
            c.inherit.auto_reconnect,
            climb(&|d| d.auto_reconnect.is_some()),
        ) {
            (true, Some(f)) => Resolved {
                value: f.defaults.auto_reconnect.unwrap(),
                source: src(f),
            },
            _ => Resolved {
                value: c.auto_reconnect,
                source: Source::Own,
            },
        };
        let startup_script = match (
            c.inherit.startup_script,
            climb(&|d| d.startup_script.is_some()),
        ) {
            (true, Some(f)) => Resolved {
                value: f.defaults.startup_script.clone().unwrap(),
                source: src(f),
            },
            _ => Resolved {
                value: c.startup_script.clone().unwrap_or_default(),
                source: Source::Own,
            },
        };
        let terminal_scheme = match (
            c.inherit.terminal_scheme,
            climb(&|d| d.terminal_scheme.is_some()),
        ) {
            (true, Some(f)) => Resolved {
                value: f.defaults.terminal_scheme.clone().unwrap(),
                source: src(f),
            },
            _ => Resolved {
                value: c.terminal_scheme.clone().unwrap_or_default(),
                source: Source::Own,
            },
        };
        // Oráculo: prefixo e sufixo vêm, cada um, da pasta mais próxima que o define.
        let host = if c.inherit.host {
            let pf = climb(&|d| d.host_prefix.is_some());
            let sf = climb(&|d| d.host_suffix.is_some());
            let source = match (pf, sf) {
                (Some(f), _) | (None, Some(f)) => src(f),
                _ => Source::Own,
            };
            Resolved {
                value: format!(
                    "{}{}{}",
                    pf.map(|f| f.defaults.host_prefix.clone().unwrap())
                        .unwrap_or_default(),
                    c.host.trim(),
                    sf.map(|f| f.defaults.host_suffix.clone().unwrap())
                        .unwrap_or_default()
                ),
                source,
            }
        } else {
            Resolved {
                value: c.host.clone(),
                source: Source::Own,
            }
        };
        Effective {
            user,
            port,
            auth,
            jump_host,
            auto_reconnect,
            startup_script,
            terminal_scheme,
            host,
        }
    }

    #[test]
    fn agrees_with_the_independent_oracle_on_3000_random_trees() {
        let mut checked = 0;
        for seed in 1..=3000u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let tree = random_tree(&mut r, 6, &mut n);
            for c in all_connections(&tree) {
                assert_eq!(
                    effective(&tree, &c.id).unwrap(),
                    oracle(&tree, &c.id),
                    "semente {seed}, conexão {}",
                    c.id
                );
                checked += 1;
            }
        }
        assert!(checked > 10_000, "só {checked} conexões verificadas");
    }

    #[test]
    fn handles_very_deep_nesting() {
        let mut c = conn("c");
        c.inherit = all_inherit();
        let mut node = Node::Connection(c);
        for i in (0..400).rev() {
            let d = if i == 0 {
                FolderDefaults {
                    user: Some("raiz".into()),
                    ..defs()
                }
            } else {
                defs()
            };
            node = folder(&format!("f{i}"), d, vec![node]);
        }
        let tree = vec![node];
        assert_eq!(
            eff(&tree, "c").user,
            Resolved {
                value: "raiz".into(),
                source: fsrc("f0")
            }
        );
    }

    #[test]
    fn legacy_connections_json_loads_with_no_inheritance() {
        let legacy = r#"[
          {"kind":"folder","id":"f","name":"Antiga","children":[
            {"kind":"connection","id":"c","name":"srv","host":"h","port":22,"user":"u","protocol":"ssh2"}
          ]}
        ]"#;
        let tree: Vec<Node> = serde_json::from_str(legacy).expect("arquivo antigo");
        let c = all_connections(&tree)[0];
        assert_eq!(c.inherit, Inherit::default());
        if let Node::Folder(f) = &tree[0] {
            assert!(f.defaults.is_empty());
        }
        assert_eq!(
            eff(&tree, "c").user,
            Resolved {
                value: "u".into(),
                source: Source::Own
            }
        );
    }

    #[test]
    fn model_roundtrips_through_json() {
        let mut r = Rng(99);
        for _ in 0..100 {
            let mut n = 0;
            let tree = random_tree(&mut r, 5, &mut n);
            let json = serde_json::to_string(&tree).unwrap();
            let back: Vec<Node> = serde_json::from_str(&json).unwrap();
            assert_eq!(tree, back);
        }
    }

    // ---- folder_view ----

    #[test]
    fn folder_view_reports_what_a_new_child_would_inherit_with_provenance() {
        let tree = vec![folder(
            "a",
            FolderDefaults {
                user: Some("ua".into()),
                port: Some(2000),
                ..defs()
            },
            vec![folder(
                "b",
                FolderDefaults {
                    user: Some("ub".into()),
                    ..defs()
                },
                vec![],
            )],
        )];
        let v = folder_view(&tree, Some("b")).unwrap();
        assert_eq!(
            v.user,
            Some(Resolved {
                value: "ub".into(),
                source: fsrc("b")
            })
        );
        assert_eq!(
            v.port,
            Some(Resolved {
                value: 2000,
                source: fsrc("a")
            })
        );
        assert_eq!(v.auth, None);
        assert_eq!(v.jump_host, None);
    }

    #[test]
    fn folder_view_of_root_is_empty_and_unknown_folder_is_none() {
        let tree = vec![folder(
            "a",
            FolderDefaults {
                user: Some("x".into()),
                ..defs()
            },
            vec![],
        )];
        assert_eq!(folder_view(&tree, None), Some(FolderView::default()));
        assert_eq!(folder_view(&tree, Some("nao-existe")), None);
    }

    #[test]
    fn folder_view_matches_the_effective_value_of_a_real_child() {
        let mut r = Rng(5);
        for _ in 0..300 {
            let mut n = 0;
            let mut tree = random_tree(&mut r, 4, &mut n);
            // Coloca um filho que herda tudo na primeira pasta que existir e compara.
            fn first_folder(nodes: &mut [Node]) -> Option<&mut Folder> {
                for n in nodes {
                    if let Node::Folder(f) = n {
                        return Some(f);
                    }
                }
                None
            }
            let Some(f) = first_folder(&mut tree) else {
                continue;
            };
            let fid = f.id.clone();
            let mut probe = conn("probe");
            probe.inherit = all_inherit();
            f.children.push(Node::Connection(probe));
            let view = folder_view(&tree, Some(&fid)).unwrap();
            let e = effective(&tree, "probe").unwrap();
            match view.user {
                Some(v) => assert_eq!(e.user, v),
                None => assert_eq!(e.user.source, Source::Own),
            }
            match view.port {
                Some(v) => assert_eq!(e.port, v),
                None => assert_eq!(e.port.source, Source::Own),
            }
            match view.auth {
                Some(v) => assert_eq!(e.auth, v),
                None => assert_eq!(e.auth.source, Source::Own),
            }
        }
    }

    // ---- poda de padrões não usados (importador) ----

    #[test]
    fn prune_keeps_only_defaults_that_some_connection_really_inherits() {
        let mut c = conn("c");
        c.inherit.user = true; // herda só o usuário
        let d = FolderDefaults {
            user: Some("u".into()),
            port: Some(3389), // ruído do mRemoteNG
            auth: Some(password_auth("f")),
            ..defs()
        };
        let mut tree = vec![folder("f", d, vec![Node::Connection(c)])];
        let kept_auth = prune_unused_defaults(&mut tree);
        let Node::Folder(f) = &tree[0] else { panic!() };
        assert_eq!(f.defaults.user.as_deref(), Some("u"));
        assert_eq!(f.defaults.port, None);
        assert_eq!(f.defaults.auth, None);
        assert!(kept_auth.is_empty());
    }

    #[test]
    fn prune_removes_each_unused_field_independently() {
        // Cada campo definido na pasta só sobrevive se alguma conexão o herda.
        let d = || FolderDefaults {
            user: Some("u".into()),
            port: Some(1),
            auth: Some(password_auth("f")),
            ..defs()
        };
        for (flag, keep_user, keep_port, keep_auth) in [
            (
                Inherit {
                    user: true,
                    ..Default::default()
                },
                true,
                false,
                false,
            ),
            (
                Inherit {
                    port: true,
                    ..Default::default()
                },
                false,
                true,
                false,
            ),
            (
                Inherit {
                    auth: true,
                    ..Default::default()
                },
                false,
                false,
                true,
            ),
            (Inherit::default(), false, false, false),
        ] {
            let mut c = conn("c");
            c.inherit = flag;
            let mut tree = vec![folder("f", d(), vec![Node::Connection(c)])];
            prune_unused_defaults(&mut tree);
            let Node::Folder(f) = &tree[0] else { panic!() };
            assert_eq!(f.defaults.user.is_some(), keep_user, "{flag:?} user");
            assert_eq!(f.defaults.port.is_some(), keep_port, "{flag:?} port");
            assert_eq!(f.defaults.auth.is_some(), keep_auth, "{flag:?} auth");
        }
    }

    #[test]
    fn prune_credits_the_nearest_defining_folder_and_clears_the_shadowed_one() {
        let mut c = conn("c");
        c.inherit.port = true;
        let tree_defaults = |p| FolderDefaults {
            port: Some(p),
            ..defs()
        };
        let mut tree = vec![folder(
            "outer",
            tree_defaults(1111),
            vec![folder(
                "inner",
                tree_defaults(2222),
                vec![Node::Connection(c)],
            )],
        )];
        prune_unused_defaults(&mut tree);
        let Node::Folder(outer) = &tree[0] else {
            panic!()
        };
        assert_eq!(outer.defaults.port, None, "sombreada pela pasta de dentro");
        let Node::Folder(inner) = &outer.children[0] else {
            panic!()
        };
        assert_eq!(inner.defaults.port, Some(2222));
    }

    #[test]
    fn prune_reports_folders_whose_auth_default_survived() {
        let mut c = conn("c");
        c.inherit.auth = true;
        let d = FolderDefaults {
            auth: Some(password_auth("f")),
            ..defs()
        };
        let mut tree = vec![folder("f", d, vec![Node::Connection(c)])];
        assert_eq!(
            prune_unused_defaults(&mut tree),
            HashSet::from(["f".to_string()])
        );
    }

    #[test]
    fn prune_never_changes_the_effective_values_of_any_connection() {
        // Propriedade: podar só remove o que ninguém usa, então o efetivo (user/port/auth) não muda.
        for seed in 1..=1500u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let mut tree = random_tree(&mut r, 5, &mut n);
            let before = effective_all(&tree);
            prune_unused_defaults(&mut tree);
            let after = effective_all(&tree);
            for (id, b) in &before {
                let a = &after[id];
                assert_eq!(a.user, b.user, "semente {seed} {id}");
                assert_eq!(a.port, b.port, "semente {seed} {id}");
                assert_eq!(a.auth, b.auth, "semente {seed} {id}");
            }
        }
    }

    #[test]
    fn prune_is_idempotent() {
        for seed in 1..=300u64 {
            let mut r = Rng(seed);
            let mut n = 0;
            let mut tree = random_tree(&mut r, 5, &mut n);
            prune_unused_defaults(&mut tree);
            let once = tree.clone();
            prune_unused_defaults(&mut tree);
            assert_eq!(once, tree);
        }
    }

    #[test]
    fn inherit_default_is_all_false() {
        assert_eq!(
            Inherit::default(),
            Inherit {
                user: false,
                port: false,
                auth: false,
                jump_host: false,
                auto_reconnect: false,
                startup_script: false,
                terminal_scheme: false,
                host: false
            }
        );
    }
}

#[cfg(test)]
mod terminal_scheme_tests {
    use super::testkit::*;
    use super::*;

    fn eff(roots: &[Node], id: &str) -> Effective {
        effective(roots, id).expect("conexão")
    }

    fn dir(scheme: Option<&str>) -> FolderDefaults {
        FolderDefaults {
            terminal_scheme: scheme.map(str::to_string),
            ..Default::default()
        }
    }

    #[test]
    fn scheme_is_inherited_from_the_nearest_folder_and_empty_means_the_global_one() {
        let mut c = conn("c");
        // Sem herdar e sem esquema próprio: vazio = o das Preferências.
        let tree = vec![folder(
            "f",
            dir(Some("nord")),
            vec![Node::Connection(c.clone())],
        )];
        let e = eff(&tree, "c");
        assert_eq!(e.terminal_scheme.value, "");
        assert_eq!(e.terminal_scheme.source, Source::Own);
        // Esquema próprio vence a pasta quando não herda.
        c.terminal_scheme = Some("dracula".into());
        let tree = vec![folder(
            "f",
            dir(Some("nord")),
            vec![Node::Connection(c.clone())],
        )];
        assert_eq!(eff(&tree, "c").terminal_scheme.value, "dracula");
        // Herdando: vale a pasta mais próxima que define; pastas que não definem deixam passar.
        c.inherit.terminal_scheme = true;
        let inner = folder("inner", dir(None), vec![Node::Connection(c.clone())]);
        let tree = vec![folder("outer", dir(Some("solarized-dark")), vec![inner])];
        let e = eff(&tree, "c");
        assert_eq!(e.terminal_scheme.value, "solarized-dark");
        assert!(matches!(e.terminal_scheme.source, Source::Folder { .. }));
        // Pasta mais próxima define: vence a de cima.
        let inner = folder(
            "inner",
            dir(Some("gruvbox-dark")),
            vec![Node::Connection(c.clone())],
        );
        let tree = vec![folder("outer", dir(Some("solarized-dark")), vec![inner])];
        assert_eq!(eff(&tree, "c").terminal_scheme.value, "gruvbox-dark");
        // Herdar sem nenhuma pasta definindo cai no valor próprio (aqui, o global).
        c.terminal_scheme = None;
        let tree = vec![folder("f", dir(None), vec![Node::Connection(c)])];
        assert_eq!(eff(&tree, "c").terminal_scheme.value, "");
    }

    #[test]
    fn old_files_without_the_field_still_load_and_none_is_not_written() {
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2"}"#,
        )
        .unwrap();
        assert_eq!(c.terminal_scheme, None);
        assert!(!c.inherit.terminal_scheme);
        assert!(!serde_json::to_string(&c)
            .unwrap()
            .contains("terminal_scheme\":\""));
        let f: FolderDefaults = serde_json::from_str(r#"{"terminal_scheme":"nord"}"#).unwrap();
        assert_eq!(f.terminal_scheme.as_deref(), Some("nord"));
        assert!(!FolderDefaults::default().terminal_scheme.is_some());
    }
}
