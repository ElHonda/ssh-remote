//! Snippets: comandos salvos para enviar à sessão ativa. Guardados em `snippets.json`.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const MAX_SNIPPETS: usize = 500;
pub const MAX_NAME: usize = 80;
pub const MAX_COMMAND: usize = 10_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
    /// Aperta Enter depois de enviar (executa). Desligado, o texto só aparece no prompt para revisar.
    #[serde(default)]
    pub run: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SnippetError {
    TooMany,
    EmptyName(usize),
    NameTooLong(String),
    EmptyCommand(String),
    CommandTooLong(String),
    DuplicateId(String),
}

impl std::fmt::Display for SnippetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SnippetError::TooMany => write!(f, "snippets demais (máximo {MAX_SNIPPETS})"),
            SnippetError::EmptyName(i) => write!(f, "o snippet {} está sem nome", i + 1),
            SnippetError::NameTooLong(n) => {
                write!(f, "“{n}”: nome maior que {MAX_NAME} caracteres")
            }
            SnippetError::EmptyCommand(n) => write!(f, "“{n}” está sem comando"),
            SnippetError::CommandTooLong(n) => {
                write!(f, "“{n}”: comando maior que {MAX_COMMAND} caracteres")
            }
            SnippetError::DuplicateId(id) => write!(f, "id repetido: {id}"),
        }
    }
}

/// Valida a lista inteira antes de gravar (a interface também valida; o arquivo não confia nela).
/// Aparas o nome; o comando é guardado **como está** (espaços e quebras de linha podem importar).
pub fn validate(list: Vec<Snippet>) -> Result<Vec<Snippet>, SnippetError> {
    if list.len() > MAX_SNIPPETS {
        return Err(SnippetError::TooMany);
    }
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(list.len());
    for (i, mut s) in list.into_iter().enumerate() {
        s.name = s.name.trim().to_string();
        if s.name.is_empty() {
            return Err(SnippetError::EmptyName(i));
        }
        if s.name.chars().count() > MAX_NAME {
            return Err(SnippetError::NameTooLong(s.name));
        }
        if s.command.trim().is_empty() {
            return Err(SnippetError::EmptyCommand(s.name));
        }
        if s.command.chars().count() > MAX_COMMAND {
            return Err(SnippetError::CommandTooLong(s.name));
        }
        if !seen.insert(s.id.clone()) {
            return Err(SnippetError::DuplicateId(s.id));
        }
        out.push(s);
    }
    Ok(out)
}

/// Lê o arquivo; qualquer problema (inexistente, corrompido, itens inválidos) vira lista vazia ou
/// só os itens bons, em vez de impedir o app de abrir.
pub fn parse_lenient(bytes: &[u8]) -> Vec<Snippet> {
    let Ok(list) = serde_json::from_slice::<Vec<serde_json::Value>>(bytes) else {
        return vec![];
    };
    let parsed: Vec<Snippet> = list
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect();
    let mut seen = HashSet::new();
    parsed
        .into_iter()
        .filter(|s| {
            !s.name.trim().is_empty() && !s.command.trim().is_empty() && seen.insert(s.id.clone())
        })
        .take(MAX_SNIPPETS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sn(id: &str, name: &str, command: &str) -> Snippet {
        Snippet {
            id: id.into(),
            name: name.into(),
            command: command.into(),
            run: true,
        }
    }

    #[test]
    fn valid_lists_pass_and_names_are_trimmed_but_commands_are_kept_as_typed() {
        let out = validate(vec![
            sn("1", "  Uptime  ", "uptime  "),
            sn("2", "Dois", "echo a\necho b\n"),
        ])
        .unwrap();
        assert_eq!(out[0].name, "Uptime");
        assert_eq!(out[0].command, "uptime  "); // o espaço no fim pode importar
        assert_eq!(out[1].command, "echo a\necho b\n");
    }

    #[test]
    fn rejects_empty_names_and_commands_and_blank_only_commands() {
        assert_eq!(
            validate(vec![sn("1", "  ", "ls")]),
            Err(SnippetError::EmptyName(0))
        );
        assert_eq!(
            validate(vec![sn("1", "a", ""),]),
            Err(SnippetError::EmptyCommand("a".into()))
        );
        assert_eq!(
            validate(vec![sn("1", "a", " \n\t ")]),
            Err(SnippetError::EmptyCommand("a".into()))
        );
    }

    #[test]
    fn enforces_the_limits() {
        assert!(matches!(
            validate(vec![sn("1", &"x".repeat(MAX_NAME + 1), "ls")]),
            Err(SnippetError::NameTooLong(_))
        ));
        assert!(validate(vec![sn("1", &"x".repeat(MAX_NAME), "ls")]).is_ok());
        assert!(matches!(
            validate(vec![sn("1", "a", &"y".repeat(MAX_COMMAND + 1))]),
            Err(SnippetError::CommandTooLong(_))
        ));
        let many: Vec<_> = (0..=MAX_SNIPPETS)
            .map(|i| sn(&i.to_string(), "n", "c"))
            .collect();
        assert_eq!(validate(many), Err(SnippetError::TooMany));
        let exact: Vec<_> = (0..MAX_SNIPPETS)
            .map(|i| sn(&i.to_string(), "n", "c"))
            .collect();
        assert_eq!(validate(exact).unwrap().len(), MAX_SNIPPETS);
    }

    #[test]
    fn rejects_duplicate_ids() {
        assert_eq!(
            validate(vec![sn("1", "a", "x"), sn("1", "b", "y")]),
            Err(SnippetError::DuplicateId("1".into()))
        );
    }

    #[test]
    fn length_limits_count_characters_not_bytes() {
        // "ç" tem 2 bytes em UTF-8: 80 deles cabem no limite de 80 caracteres.
        assert!(validate(vec![sn("1", &"ç".repeat(MAX_NAME), "ls")]).is_ok());
    }

    #[test]
    fn a_damaged_file_never_blocks_startup() {
        assert!(parse_lenient(b"").is_empty());
        assert!(parse_lenient(b"nao e json").is_empty());
        assert!(parse_lenient(br#"{"nao":"uma lista"}"#).is_empty());
    }

    #[test]
    fn lenient_parsing_keeps_the_good_items_and_drops_the_bad_ones() {
        let json = br#"[
            {"id":"1","name":"ok","command":"ls","run":true},
            {"id":"2","name":"","command":"vazio-nome"},
            {"id":"3","name":"sem-comando","command":"  "},
            {"id":"1","name":"repetido","command":"x"},
            {"quebrado":true},
            {"id":"4","name":"sem-run","command":"pwd"}
        ]"#;
        let out = parse_lenient(json);
        let ids: Vec<_> = out.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["1", "4"]);
        assert!(
            !out[1].run,
            "`run` ausente = desligado (o texto só aparece no prompt)"
        );
    }

    #[test]
    fn roundtrips_through_json() {
        let list = vec![
            sn("1", "a", "echo \"oi\"\n"),
            Snippet {
                run: false,
                ..sn("2", "b", "ls")
            },
        ];
        let back = parse_lenient(&serde_json::to_vec(&list).unwrap());
        assert_eq!(back, list);
    }
}
