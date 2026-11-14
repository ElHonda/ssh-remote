//! Histórico de comandos digitados no app (assistente de comandos). Fica em `history.json`, **só neste
//! computador**. O frontend filtra segredos antes de gravar; aqui se aplicam os limites e se descarta o
//! que não for um comando válido, sem confiar no arquivo.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MAX_SCOPES: usize = 500;
pub const MAX_PER_SCOPE: usize = 1000;
pub const MAX_COMMAND_CHARS: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    /// O comando.
    pub c: String,
    /// Quantas vezes foi usado.
    pub n: u32,
    /// Quando foi usado pela última vez (ms desde 1970).
    pub t: i64,
    /// Fixado: nunca sai pelo limite e aparece primeiro nas sugestões.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub p: bool,
}

/// escopo (id da conexão ou "global") -> comandos. `BTreeMap` para o arquivo sair sempre na mesma ordem.
pub type History = BTreeMap<String, Vec<Entry>>;

fn valid(e: &Entry) -> bool {
    !e.c.trim().is_empty()
        && !e.c.starts_with(' ')
        && !e.c.contains(['\r', '\n'])
        && e.c.chars().count() <= MAX_COMMAND_CHARS
        && e.n >= 1
}

/// Aplica os limites: descarta entradas inválidas e repetidas (fica a mais recente), mantém as
/// `MAX_PER_SCOPE` mais recentes de cada escopo e no máximo `MAX_SCOPES` escopos.
pub fn sanitize(history: History) -> History {
    let mut out = History::new();
    for (scope, entries) in history.into_iter().take(MAX_SCOPES) {
        let mut best: BTreeMap<String, Entry> = BTreeMap::new();
        for e in entries.into_iter().filter(valid) {
            match best.get(&e.c) {
                Some(cur) if cur.t >= e.t => {}
                _ => {
                    best.insert(e.c.clone(), e);
                }
            }
        }
        let mut kept: Vec<Entry> = best.into_values().collect();
        // Fixados primeiro: ao cortar no limite são os últimos a sair.
        kept.sort_by(|a, b| {
            b.p.cmp(&a.p)
                .then_with(|| b.t.cmp(&a.t))
                .then_with(|| a.c.cmp(&b.c))
        });
        kept.truncate(MAX_PER_SCOPE);
        if !kept.is_empty() {
            out.insert(scope, kept);
        }
    }
    out
}

/// Lê o arquivo; qualquer problema vira histórico vazio (nunca impede o app de abrir).
pub fn parse_lenient(bytes: &[u8]) -> History {
    serde_json::from_slice::<History>(bytes)
        .map(sanitize)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(c: &str, n: u32, t: i64) -> Entry {
        Entry {
            c: c.into(),
            n,
            t,
            p: false,
        }
    }

    fn one(scope: &str, entries: Vec<Entry>) -> History {
        History::from([(scope.to_string(), entries)])
    }

    #[test]
    fn keeps_valid_entries_sorted_by_recency() {
        let h = sanitize(one(
            "c",
            vec![e("ls", 1, 1), e("pwd", 2, 5), e("uptime", 1, 3)],
        ));
        let order: Vec<_> = h["c"].iter().map(|x| x.c.as_str()).collect();
        assert_eq!(order, vec!["pwd", "uptime", "ls"]);
    }

    #[test]
    fn drops_invalid_entries() {
        let h = sanitize(one(
            "c",
            vec![
                e("", 1, 1),
                e("   ", 1, 1),
                e(" comeca com espaco", 1, 1),
                e("duas\nlinhas", 1, 1),
                e("zero usos", 0, 1),
                e(&"x".repeat(MAX_COMMAND_CHARS + 1), 1, 1),
                e("bom", 1, 1),
            ],
        ));
        assert_eq!(h["c"], vec![e("bom", 1, 1)]);
    }

    #[test]
    fn command_length_counts_characters_not_bytes() {
        let h = sanitize(one("c", vec![e(&"ç".repeat(MAX_COMMAND_CHARS), 1, 1)]));
        assert_eq!(h["c"].len(), 1);
    }

    #[test]
    fn pinned_commands_survive_the_per_scope_cap_and_old_files_have_none_pinned() {
        let mut list: Vec<Entry> = (0..MAX_PER_SCOPE + 5)
            .map(|i| e(&format!("cmd {i}"), 1, 10_000 + i as i64))
            .collect();
        let mut velho = e("fixado e antigo", 1, 1);
        velho.p = true;
        list.push(velho);
        let mut h = History::new();
        h.insert("c1".into(), list);
        let out = sanitize(h);
        let kept = &out["c1"];
        assert_eq!(kept.len(), MAX_PER_SCOPE);
        assert!(
            kept.iter().any(|x| x.c == "fixado e antigo" && x.p),
            "o fixado fica mesmo sendo o mais antigo"
        );
        assert!(
            !kept.iter().any(|x| x.c == "cmd 0"),
            "sai um comum e antigo no lugar"
        );
        // arquivo antigo (sem o campo `p`) e a gravação sem `p` quando não fixado
        let old = parse_lenient(br#"{"c1":[{"c":"ls","n":2,"t":5}]}"#);
        assert!(!old["c1"][0].p);
        assert!(!serde_json::to_string(&old).unwrap().contains("\"p\""));
        let pinned = parse_lenient(br#"{"c1":[{"c":"ls","n":2,"t":5,"p":true}]}"#);
        assert!(
            pinned["c1"][0].p
                && serde_json::to_string(&pinned)
                    .unwrap()
                    .contains("\"p\":true")
        );
    }

    #[test]
    fn duplicates_keep_the_most_recent() {
        let h = sanitize(one("c", vec![e("ls", 1, 1), e("ls", 3, 9), e("ls", 2, 4)]));
        assert_eq!(h["c"], vec![e("ls", 3, 9)]);
    }

    #[test]
    fn caps_entries_per_scope_keeping_the_most_recent() {
        let many: Vec<Entry> = (0..(MAX_PER_SCOPE as i64 + 50))
            .map(|i| e(&format!("cmd {i}"), 1, i))
            .collect();
        let h = sanitize(one("c", many));
        assert_eq!(h["c"].len(), MAX_PER_SCOPE);
        assert_eq!(h["c"][0].c, format!("cmd {}", MAX_PER_SCOPE as i64 + 49));
        assert!(
            h["c"].iter().all(|x| x.t >= 50),
            "os 50 mais antigos saíram"
        );
    }

    #[test]
    fn caps_the_number_of_scopes_and_drops_empty_ones() {
        let mut h = History::new();
        for i in 0..(MAX_SCOPES + 20) {
            h.insert(format!("s{i:04}"), vec![e("ls", 1, 1)]);
        }
        h.insert("vazio".into(), vec![e("", 1, 1)]);
        let out = sanitize(h);
        assert!(out.len() <= MAX_SCOPES);
        assert!(!out.contains_key("vazio"));
    }

    #[test]
    fn a_damaged_file_never_blocks_startup() {
        assert!(parse_lenient(b"").is_empty());
        assert!(parse_lenient(b"nao e json").is_empty());
        assert!(parse_lenient(br#"["lista", "em vez de mapa"]"#).is_empty());
        assert!(parse_lenient(br#"{"c": "nao e lista"}"#).is_empty());
        assert!(parse_lenient(br#"{"c": [{"c": 5}]}"#).is_empty());
    }

    #[test]
    fn roundtrips_through_json() {
        let h = sanitize(one("c1", vec![e("echo \"oi\"", 2, 7)]));
        assert_eq!(parse_lenient(&serde_json::to_vec(&h).unwrap()), h);
    }
}
