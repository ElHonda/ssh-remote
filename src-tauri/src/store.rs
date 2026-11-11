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

/// Preferências do usuário (`settings.json`). Campos ausentes ou arquivo ilegível voltam ao padrão.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// Pergunta antes de fechar uma aba com sessão conectada.
    pub confirm_close_session: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            confirm_close_session: true,
        }
    }
}

fn parse_settings(bytes: &[u8]) -> Settings {
    serde_json::from_slice(bytes).unwrap_or_default()
}

pub fn load_settings() -> Settings {
    std::fs::read(data_dir().join("settings.json"))
        .map(|b| parse_settings(&b))
        .unwrap_or_default()
}

pub fn save_settings(settings: &Settings) -> std::io::Result<()> {
    write_atomic(
        &data_dir().join("settings.json"),
        &serde_json::to_vec_pretty(settings).unwrap(),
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
}
