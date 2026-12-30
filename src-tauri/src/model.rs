use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Ssh2,
    /// Importado do mRemoteNG, mas não suportado (OpenSSH removeu o SSH-1).
    Ssh1,
    /// Uma distribuição do WSL deste computador (Windows): o campo `host` guarda o nome da distro. Sem SSH.
    Wsl,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Node {
    Folder(Folder),
    Connection(Connection),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub children: Vec<Node>,
    /// Valores que as conexões abaixo herdam (quando marcam "herdar" no campo).
    #[serde(default)]
    pub defaults: FolderDefaults,
    /// Cor de destaque (as conexões de dentro sem cor própria a herdam, só na aparência).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthMethod {
    Password,
    Key,
    Agent,
    /// Keyboard-interactive: o servidor (PAM, 2FA…) faz as perguntas e o usuário responde.
    Interactive,
}

/// Autenticação padrão de uma pasta.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AuthDefaults {
    pub method: AuthMethod,
    #[serde(default)]
    pub key_path: Option<String>,
    /// Referência no cofre (a senha da pasta fica sob o id da própria pasta).
    #[serde(default)]
    pub secret_ref: Option<String>,
}

/// Campos que uma pasta pode definir para as conexões abaixo. `None` = a pasta não define
/// (o valor passa para a pasta de cima).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct FolderDefaults {
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub auth: Option<AuthDefaults>,
    #[serde(default)]
    pub jump_host: Option<String>,
    #[serde(default)]
    pub auto_reconnect: Option<bool>,
    /// Script de inicialização do terminal (várias linhas) que as conexões da pasta herdam.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub startup_script: Option<String>,
    /// Esquema de cores do terminal das conexões da pasta (id embutido ou `ext:<nome>`); ausente = a pasta não define.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_scheme: Option<String>,
    /// Começo do host que as conexões da pasta completam (ex.: «10.51.10.» + «21» = 10.51.10.21).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_prefix: Option<String>,
    /// Fim do host que as conexões da pasta completam (ex.: «web» + «.corp.local»).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_suffix: Option<String>,
}

impl FolderDefaults {
    pub fn is_empty(&self) -> bool {
        *self == FolderDefaults::default()
    }
}

/// Por campo: `true` = a conexão usa o valor definido pela pasta mais próxima que o tem.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Inherit {
    #[serde(default)]
    pub user: bool,
    #[serde(default)]
    pub port: bool,
    /// Método de autenticação, chave e senha andam juntos.
    #[serde(default)]
    pub auth: bool,
    #[serde(default)]
    pub jump_host: bool,
    #[serde(default)]
    pub auto_reconnect: bool,
    #[serde(default)]
    pub startup_script: bool,
    #[serde(default)]
    pub terminal_scheme: bool,
    /// O host da conexão é só a parte do meio: o prefixo e o sufixo vêm da pasta.
    #[serde(default)]
    pub host: bool,
}

/// Tipo de túnel: `Local` (-L: porta local → host:porta visto pelo servidor), `Dynamic` (-D: proxy SOCKS5 local)
/// ou `Remote` (-R: o SERVIDOR escuta uma porta e leva cada conexão a um destino deste computador).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ForwardKind {
    Local,
    Dynamic,
    Remote,
}

/// Túnel salvo na conexão: abre junto com a sessão e fecha com ela.
/// Local e SOCKS5 escutam só em 127.0.0.1 neste computador; remoto (-R) usa `bind_host` no servidor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Forward {
    pub kind: ForwardKind,
    /// Porta onde o túnel escuta: neste computador (`Local`, `Dynamic`) ou no servidor (`Remote`).
    pub bind_port: u16,
    /// Endereço de escuta no servidor (`Remote` only). Vazio = `127.0.0.1`. Ignorado nos outros tipos.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub bind_host: String,
    /// Destino (`Local` e `Remote`): visto pelo servidor no `Local`; visto por ESTE computador no `Remote`.
    #[serde(default)]
    pub dest_host: String,
    #[serde(default)]
    pub dest_port: u16,
}

impl Forward {
    /// Endereço que o servidor deve escutar no túnel remoto (trim; vazio → `127.0.0.1`).
    pub fn listen_host(&self) -> &str {
        let h = self.bind_host.trim();
        if h.is_empty() {
            "127.0.0.1"
        } else {
            h
        }
    }

    /// O endereço de escuta do túnel remoto é aceitável? Vazio vale (= 127.0.0.1). Aceita nome de host ou IP
    /// (`localhost`, `0.0.0.0`, `::`, `[::1]`, `10.0.0.5`, `*`): só letras, dígitos e `. : _ - [ ] *`, até 253.
    fn bind_host_ok(&self) -> bool {
        let h = self.bind_host.trim();
        h.is_empty()
            || (h.len() <= 253
                && h.chars()
                    .all(|c| c.is_ascii_alphanumeric() || ".:_-[]*".contains(c)))
    }

    /// Erro de configuração (texto para o usuário) ou `None` se o túnel é válido.
    pub fn validate(&self) -> Option<String> {
        if self.bind_port == 0 {
            return Some(if self.kind == ForwardKind::Remote {
                "a porta do túnel remoto (no servidor) deve ser entre 1 e 65535".into()
            } else {
                "a porta local do túnel deve ser entre 1 e 65535".into()
            });
        }
        if self.kind == ForwardKind::Remote && !self.bind_host_ok() {
            return Some(format!(
                "o endereço de escuta do túnel remoto da porta {} é inválido (use um nome ou IP, como 127.0.0.1 ou 0.0.0.0)",
                self.bind_port
            ));
        }
        if self.kind != ForwardKind::Dynamic {
            if self.dest_host.trim().is_empty() {
                return Some(format!(
                    "o túnel da porta {} precisa de um host de destino",
                    self.bind_port
                ));
            }
            if self.dest_port == 0 {
                return Some(format!(
                    "o túnel da porta {} precisa de uma porta de destino",
                    self.bind_port
                ));
            }
        }
        None
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Connection {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub protocol: Protocol,
    #[serde(default)]
    pub description: String,
    /// Painel de origem no mRemoteNG; usado para agrupar ao abrir.
    #[serde(default)]
    pub panel: String,
    /// Referência no cofre; a senha nunca fica neste arquivo.
    #[serde(default)]
    pub secret_ref: Option<String>,
    /// Caminho de chave privada (alternativa à senha).
    #[serde(default)]
    pub key_path: Option<String>,
    /// Usa as chaves do agente SSH (`SSH_AUTH_SOCK`).
    #[serde(default)]
    pub use_agent: bool,
    /// Autenticação interativa (keyboard-interactive): senha + código do 2FA, por exemplo.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub interactive: bool,
    /// Id de outra conexão usada como jump host (ProxyJump).
    #[serde(default)]
    pub jump_host: Option<String>,
    /// Reconecta sozinho quando a conexão cai (não quando o shell termina nem em falha de autenticação).
    #[serde(default)]
    pub auto_reconnect: bool,
    #[serde(default)]
    pub inherit: Inherit,
    /// Cor de destaque na árvore e nas abas (id da paleta do frontend, ex.: "blue"). Só visual.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Mouse no terminal desta conexão ("menu", "putty" ou "windows"); ausente = usa a preferência global.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_mouse: Option<String>,
    /// Programas do terminal podem copiar para a área de transferência (OSC 52, só gravação): ausente = usa a preferência global.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_clipboard: Option<bool>,
    /// Sempre selecionar com o mouse, ignorando o relato de mouse dos programas de tela cheia: ausente = usa a preferência global.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_force_select: Option<bool>,
    /// Gravar a sessão em arquivo de log: ausente = usa a preferência global.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_log: Option<bool>,
    /// Formato do log desta conexão ("text" legível ou "raw" bruto); ausente = usa a preferência global.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub log_format: Option<String>,
    /// Limpar sozinho os logs antigos desta conexão (mais de 30 dias e acima de 500 MB no total).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub log_cleanup: bool,
    /// Script de inicialização: linhas digitadas na sessão sempre que o terminal inicia (inclusive ao reconectar).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub startup_script: Option<String>,
    /// Esquema de cores do terminal desta conexão (id embutido ou `ext:<nome>`); ausente = o esquema das Preferências.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_scheme: Option<String>,
    /// Túneis (port forwarding) desta conexão. Não são herdados nem importados.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forwards: Vec<Forward>,
}

#[derive(Debug, Default, Serialize)]
pub struct ImportReport {
    pub imported: usize,
    pub skipped_non_ssh: usize,
    pub unsupported_ssh1: usize,
    pub passwords_decrypted: usize,
    pub passwords_failed: usize,
    /// Pastas que ficaram com padrões herdáveis (usuário, porta ou senha).
    pub folder_defaults: usize,
    /// Avisos da importação (o que foi ignorado ou aproximado), para o usuário revisar.
    pub warnings: Vec<String>,
}

#[cfg(test)]
mod color_tests {
    use super::*;

    #[test]
    fn old_files_without_color_still_load_and_none_is_not_written() {
        let f: Folder = serde_json::from_str(r#"{"id":"f","name":"p","children":[]}"#).unwrap();
        assert_eq!(f.color, None);
        assert!(!serde_json::to_string(&f).unwrap().contains("color"));
    }

    #[test]
    fn color_roundtrips_on_folders_and_connections() {
        let f: Folder =
            serde_json::from_str(r#"{"id":"f","name":"p","children":[],"color":"red"}"#).unwrap();
        assert_eq!(f.color.as_deref(), Some("red"));
        let again: Folder = serde_json::from_str(&serde_json::to_string(&f).unwrap()).unwrap();
        assert_eq!(again, f);
    }

    #[test]
    fn color_none_sentinel_roundtrips() {
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2","color":"none"}"#,
        )
        .unwrap();
        assert_eq!(c.color.as_deref(), Some("none"));
        let again: Connection = serde_json::from_str(&serde_json::to_string(&c).unwrap()).unwrap();
        assert_eq!(again.color.as_deref(), Some("none"));
    }

    #[test]
    fn log_fields_are_optional_and_omitted_when_unset() {
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2"}"#,
        )
        .unwrap();
        assert_eq!(
            (c.session_log, c.log_format.clone(), c.log_cleanup),
            (None, None, false)
        );
        let json = serde_json::to_string(&c).unwrap();
        assert!(
            !json.contains("session_log")
                && !json.contains("log_format")
                && !json.contains("log_cleanup")
        );
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2","session_log":false,"log_format":"raw","log_cleanup":true}"#,
        )
        .unwrap();
        assert_eq!(
            (c.session_log, c.log_format.as_deref(), c.log_cleanup),
            (Some(false), Some("raw"), true)
        );
    }

    #[test]
    fn terminal_mouse_is_optional_and_omitted_when_unset() {
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2"}"#,
        )
        .unwrap();
        assert_eq!(c.terminal_mouse, None);
        assert!(!serde_json::to_string(&c)
            .unwrap()
            .contains("terminal_mouse"));
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2","terminal_mouse":"putty"}"#,
        )
        .unwrap();
        assert_eq!(c.terminal_mouse.as_deref(), Some("putty"));
    }

    #[test]
    fn clipboard_and_force_select_are_optional_and_omitted_when_unset() {
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2"}"#,
        )
        .unwrap();
        assert_eq!(
            (c.terminal_clipboard, c.terminal_force_select),
            (None, None)
        );
        let json = serde_json::to_string(&c).unwrap();
        assert!(!json.contains("terminal_clipboard") && !json.contains("terminal_force_select"));
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2","terminal_clipboard":false,"terminal_force_select":true}"#,
        )
        .unwrap();
        assert_eq!(
            (c.terminal_clipboard, c.terminal_force_select),
            (Some(false), Some(true))
        );
    }
}

#[cfg(test)]
mod forward_tests {
    use super::*;

    #[test]
    fn forwards_are_optional_omitted_when_empty_and_roundtrip() {
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2"}"#,
        )
        .unwrap();
        assert!(c.forwards.is_empty());
        assert!(!serde_json::to_string(&c).unwrap().contains("forwards"));
        let c: Connection = serde_json::from_str(
            r#"{"id":"a","name":"a","host":"h","port":22,"user":"u","protocol":"ssh2","forwards":[{"kind":"local","bind_port":8080,"dest_host":"db","dest_port":5432},{"kind":"dynamic","bind_port":1080}]}"#,
        )
        .unwrap();
        assert_eq!(c.forwards.len(), 2);
        assert_eq!(c.forwards[1].kind, ForwardKind::Dynamic);
        let r: Forward = serde_json::from_str(
            r#"{"kind":"remote","bind_port":9000,"dest_host":"localhost","dest_port":3000}"#,
        )
        .unwrap();
        assert_eq!(r.kind, ForwardKind::Remote);
        assert!(r.bind_host.is_empty());
        assert_eq!(r.listen_host(), "127.0.0.1");
        assert!(serde_json::to_string(&r)
            .unwrap()
            .contains(r#""kind":"remote""#));
        let exposed: Forward = serde_json::from_str(
            r#"{"kind":"remote","bind_port":9090,"bind_host":"0.0.0.0","dest_host":"localhost","dest_port":3000}"#,
        )
        .unwrap();
        assert_eq!(exposed.listen_host(), "0.0.0.0");
        let again: Connection = serde_json::from_str(&serde_json::to_string(&c).unwrap()).unwrap();
        assert_eq!(again, c);
    }

    #[test]
    fn the_wsl_protocol_roundtrips_as_lowercase() {
        assert_eq!(serde_json::to_string(&Protocol::Wsl).unwrap(), "\"wsl\"");
        assert_eq!(
            serde_json::from_str::<Protocol>("\"wsl\"").unwrap(),
            Protocol::Wsl
        );
        assert_eq!(
            serde_json::from_str::<Protocol>("\"ssh2\"").unwrap(),
            Protocol::Ssh2
        );
    }
}
