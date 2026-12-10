//! Temas externos da interface: **só dados** (cores e nome), nunca código nem CSS livre.
//!
//! O formato próprio é o `ssh-remote-theme` (JSON, versão 1). Também se importam esquemas do **Windows Terminal**
//! (`.json`), **Base16** (`.yaml`/`.yml`) e **iTerm2** (`.itermcolors`), convertidos para o formato próprio. Cada
//! tema vira um arquivo na pasta `<dados do app>/themes/`; o frontend deriva dali todos os tokens de cor
//! (com contraste garantido) e, se o arquivo trouxer as 16 cores ANSI, um esquema extra para o terminal.

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const FORMAT: &str = "ssh-remote-theme";
pub const VERSION: u64 = 1;
/// Tamanho máximo de um arquivo de tema.
pub const MAX_BYTES: u64 = 256 * 1024;
/// Quantos arquivos a pasta de temas lê.
pub const MAX_FILES: usize = 200;
const MAX_NAME: usize = 60;

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum ThemeError {
    #[error("o arquivo é grande demais para um tema (máximo 256 KB)")]
    TooBig,
    #[error("o arquivo não é um texto UTF-8 válido")]
    NotText,
    #[error("formato de tema não reconhecido (use .json do SSH Remote ou do Windows Terminal, .yaml do Base16 ou .itermcolors)")]
    UnknownFormat,
    #[error("{0}")]
    Invalid(String),
}

fn invalid<T>(msg: impl Into<String>) -> Result<T, ThemeError> {
    Err(ThemeError::Invalid(msg.into()))
}

/// Cores da interface: só `bg`, `fg` e `accent` são obrigatórias; o resto o frontend deriva.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct UiColors {
    pub bg: String,
    pub fg: String,
    pub accent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elevated: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hover: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muted: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ok: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub err: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warn: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

/// As 16 cores ANSI mais fundo, texto, cursor e seleção (os nomes são os do xterm.js).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalColors {
    pub background: String,
    pub foreground: String,
    pub cursor: String,
    pub selection_background: String,
    pub black: String,
    pub red: String,
    pub green: String,
    pub yellow: String,
    pub blue: String,
    pub magenta: String,
    pub cyan: String,
    pub white: String,
    pub bright_black: String,
    pub bright_red: String,
    pub bright_green: String,
    pub bright_yellow: String,
    pub bright_blue: String,
    pub bright_magenta: String,
    pub bright_cyan: String,
    pub bright_white: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExternalTheme {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    /// «dark» ou «light».
    pub kind: String,
    pub ui: UiColors,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<TerminalColors>,
}

// ---------- cores ----------

/// `#rgb`/`#rrggbb` (com ou sem `#`) → `#rrggbb` minúsculo.
pub fn hex(v: &str) -> Option<String> {
    let t = v.trim();
    let body = t.strip_prefix('#').unwrap_or(t);
    if !body.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match body.len() {
        3 => Some(format!(
            "#{}",
            body.chars()
                .flat_map(|c| [c, c])
                .collect::<String>()
                .to_lowercase()
        )),
        6 => Some(format!("#{}", body.to_lowercase())),
        _ => None,
    }
}

fn rgb(h: &str) -> [f64; 3] {
    let p = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).unwrap_or(0) as f64;
    [p(1), p(3), p(5)]
}

fn to_hex(c: [f64; 3]) -> String {
    format!(
        "#{:02x}{:02x}{:02x}",
        c[0].round().clamp(0.0, 255.0) as u8,
        c[1].round().clamp(0.0, 255.0) as u8,
        c[2].round().clamp(0.0, 255.0) as u8
    )
}

fn mix(a: &str, b: &str, t: f64) -> String {
    let (x, y) = (rgb(a), rgb(b));
    to_hex([
        x[0] * (1.0 - t) + y[0] * t,
        x[1] * (1.0 - t) + y[1] * t,
        x[2] * (1.0 - t) + y[2] * t,
    ])
}

fn luminance(h: &str) -> f64 {
    let c = rgb(h).map(|v| {
        let v = v / 255.0;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    });
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/// Escuro se o fundo tem mais contraste com o branco que com o preto.
fn kind_of_bg(bg: &str) -> &'static str {
    let l = luminance(bg);
    if 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 {
        "dark"
    } else {
        "light"
    }
}

// ---------- nomes ----------

/// Nome apresentável: sem controles, aparado e com no máximo 60 caracteres.
fn clean_name(n: &str, fallback: &str) -> String {
    let t: String = n
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(MAX_NAME)
        .collect();
    let t = t.trim().to_string();
    if t.is_empty() {
        fallback.to_string()
    } else {
        t
    }
}

fn clean_author(n: &str) -> Option<String> {
    let t = clean_name(n, "");
    (!t.is_empty()).then_some(t)
}

/// `Tokyo Night — Storm` → `tokyo-night-storm` (a-z, 0-9 e `-`; acentos viram a letra simples).
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        let c = match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' | 'Á' | 'À' | 'Â' | 'Ã' | 'Ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' | 'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
            'ç' | 'Ç' => 'c',
            'ñ' | 'Ñ' => 'n',
            c => c,
        };
        let c = c.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out: String = out.trim_matches('-').chars().take(40).collect();
    let out = out.trim_matches('-').to_string();
    if out.is_empty() {
        "tema".into()
    } else {
        out
    }
}

// ---------- formato próprio ----------

const TERMINAL_KEYS: [&str; 20] = [
    "background",
    "foreground",
    "cursor",
    "selectionBackground",
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];

fn color_field(
    obj: &serde_json::Map<String, Value>,
    key: &str,
    ctx: &str,
) -> Result<Option<String>, ThemeError> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => hex(s).map(Some).ok_or_else(|| {
            ThemeError::Invalid(format!("{ctx}.{key}: «{s}» não é uma cor #rgb ou #rrggbb"))
        }),
        Some(_) => invalid(format!("{ctx}.{key} deve ser um texto com a cor")),
    }
}

fn need(obj: &serde_json::Map<String, Value>, key: &str, ctx: &str) -> Result<String, ThemeError> {
    color_field(obj, key, ctx)?.ok_or_else(|| ThemeError::Invalid(format!("falta {ctx}.{key}")))
}

fn parse_native(v: &Value) -> Result<ExternalTheme, ThemeError> {
    let obj = v
        .as_object()
        .ok_or_else(|| ThemeError::Invalid("o tema deve ser um objeto JSON".into()))?;
    if obj.get("version").and_then(Value::as_u64) != Some(VERSION) {
        return invalid(format!(
            "versão do formato não suportada (esperado {VERSION})"
        ));
    }
    let name = clean_name(obj.get("name").and_then(Value::as_str).unwrap_or(""), "");
    if name.is_empty() {
        return invalid("falta o nome do tema (`name`)");
    }
    let kind = match obj.get("kind").and_then(Value::as_str) {
        Some(k @ ("dark" | "light")) => k.to_string(),
        _ => return invalid("`kind` deve ser \"dark\" ou \"light\""),
    };
    let ui_obj = obj
        .get("ui")
        .and_then(Value::as_object)
        .ok_or_else(|| ThemeError::Invalid("falta o objeto `ui` (com bg, fg e accent)".into()))?;
    let ui = UiColors {
        bg: need(ui_obj, "bg", "ui")?,
        fg: need(ui_obj, "fg", "ui")?,
        accent: need(ui_obj, "accent", "ui")?,
        surface: color_field(ui_obj, "surface", "ui")?,
        elevated: color_field(ui_obj, "elevated", "ui")?,
        hover: color_field(ui_obj, "hover", "ui")?,
        line: color_field(ui_obj, "line", "ui")?,
        muted: color_field(ui_obj, "muted", "ui")?,
        ok: color_field(ui_obj, "ok", "ui")?,
        err: color_field(ui_obj, "err", "ui")?,
        warn: color_field(ui_obj, "warn", "ui")?,
        folder: color_field(ui_obj, "folder", "ui")?,
    };
    let terminal = match obj.get("terminal") {
        None | Some(Value::Null) => None,
        Some(Value::Object(t)) => {
            let mut m = BTreeMap::new();
            for k in TERMINAL_KEYS {
                m.insert(k, need(t, k, "terminal")?);
            }
            Some(terminal_from(&m))
        }
        Some(_) => return invalid("`terminal` deve ser um objeto com as cores"),
    };
    Ok(ExternalTheme {
        name,
        author: obj
            .get("author")
            .and_then(Value::as_str)
            .and_then(clean_author),
        kind,
        ui,
        terminal,
    })
}

fn terminal_from(m: &BTreeMap<&str, String>) -> TerminalColors {
    let g = |k: &str| m.get(k).cloned().unwrap_or_default();
    TerminalColors {
        background: g("background"),
        foreground: g("foreground"),
        cursor: g("cursor"),
        selection_background: g("selectionBackground"),
        black: g("black"),
        red: g("red"),
        green: g("green"),
        yellow: g("yellow"),
        blue: g("blue"),
        magenta: g("magenta"),
        cyan: g("cyan"),
        white: g("white"),
        bright_black: g("brightBlack"),
        bright_red: g("brightRed"),
        bright_green: g("brightGreen"),
        bright_yellow: g("brightYellow"),
        bright_blue: g("brightBlue"),
        bright_magenta: g("brightMagenta"),
        bright_cyan: g("brightCyan"),
        bright_white: g("brightWhite"),
    }
}

/// O formato próprio, pronto para gravar em arquivo.
pub fn to_native_json(t: &ExternalTheme) -> Value {
    let mut v = serde_json::to_value(t).unwrap_or(Value::Null);
    if let Value::Object(o) = &mut v {
        o.insert("format".into(), FORMAT.into());
        o.insert("version".into(), VERSION.into());
    }
    v
}

// ---------- terminal → interface ----------

/// Tema de interface derivado de um esquema de terminal (bg/fg do esquema, destaque = azul).
fn from_terminal(name: String, author: Option<String>, t: TerminalColors) -> ExternalTheme {
    ExternalTheme {
        kind: kind_of_bg(&t.background).into(),
        ui: UiColors {
            bg: t.background.clone(),
            fg: t.foreground.clone(),
            accent: t.blue.clone(),
            ok: Some(t.green.clone()),
            err: Some(t.red.clone()),
            warn: Some(t.yellow.clone()),
            ..Default::default()
        },
        terminal: Some(t),
        name,
        author,
    }
}

// ---------- Windows Terminal ----------

const WT_KEYS: [(&str, &str); 20] = [
    ("background", "background"),
    ("foreground", "foreground"),
    ("cursorColor", "cursor"),
    ("selectionBackground", "selectionBackground"),
    ("black", "black"),
    ("red", "red"),
    ("green", "green"),
    ("yellow", "yellow"),
    ("blue", "blue"),
    ("purple", "magenta"),
    ("cyan", "cyan"),
    ("white", "white"),
    ("brightBlack", "brightBlack"),
    ("brightRed", "brightRed"),
    ("brightGreen", "brightGreen"),
    ("brightYellow", "brightYellow"),
    ("brightBlue", "brightBlue"),
    ("brightPurple", "brightMagenta"),
    ("brightCyan", "brightCyan"),
    ("brightWhite", "brightWhite"),
];

fn parse_windows_terminal_one(
    o: &serde_json::Map<String, Value>,
    fallback: &str,
) -> Result<ExternalTheme, ThemeError> {
    let mut m: BTreeMap<&str, String> = BTreeMap::new();
    for (wt, ours) in WT_KEYS {
        let c = color_field(o, wt, "esquema")?;
        if let Some(c) = c {
            m.insert(ours, c);
        }
    }
    for k in ["background", "foreground"] {
        if !m.contains_key(k) {
            return invalid(format!("falta {k} no esquema"));
        }
    }
    // Um esquema de terminal só vale completo: as 16 cores ANSI (cursor e seleção podem faltar).
    if let Some(k) = WT_KEYS
        .iter()
        .map(|(_, k)| *k)
        .find(|k| !m.contains_key(k) && !matches!(*k, "cursor" | "selectionBackground"))
    {
        return invalid(format!("falta a cor «{k}» do esquema"));
    }
    let fg = m["foreground"].clone();
    let bg = m["background"].clone();
    m.entry("cursor").or_insert(fg.clone());
    m.entry("selectionBackground")
        .or_insert_with(|| mix(&bg, &fg, 0.25));
    let name = clean_name(
        o.get("name").and_then(Value::as_str).unwrap_or(""),
        fallback,
    );
    Ok(from_terminal(name, None, terminal_from(&m)))
}

fn parse_windows_terminal(v: &Value, fallback: &str) -> Result<Vec<ExternalTheme>, ThemeError> {
    let list: Vec<&serde_json::Map<String, Value>> = match v {
        Value::Object(o) if o.contains_key("schemes") => o
            .get("schemes")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_object).collect())
            .unwrap_or_default(),
        Value::Object(o) => vec![o],
        Value::Array(a) => a.iter().filter_map(Value::as_object).collect(),
        _ => vec![],
    };
    if list.is_empty() {
        return invalid("nenhum esquema de cores encontrado no arquivo");
    }
    list.into_iter()
        .map(|o| parse_windows_terminal_one(o, fallback))
        .collect()
}

// ---------- Base16 ----------

fn parse_base16(text: &str, fallback: &str) -> Result<ExternalTheme, ThemeError> {
    let mut base: BTreeMap<String, String> = BTreeMap::new();
    let (mut name, mut author) = (None, None);
    for line in text.lines() {
        let Some((k, v)) = line.trim().split_once(':') else {
            continue;
        };
        let k = k.trim().to_lowercase();
        let v = v.trim().trim_matches(|c| c == '"' || c == '\'').trim();
        let is_base = k.len() == 6
            && k.starts_with("base0")
            && k.chars().nth(5).is_some_and(|c| c.is_ascii_hexdigit());
        if is_base {
            match hex(v) {
                Some(c) => {
                    base.insert(k, c);
                }
                None => return invalid(format!("{k}: «{v}» não é uma cor")),
            }
        } else if (k == "scheme" || k == "name") && name.is_none() {
            name = Some(v.to_string());
        } else if k == "author" && author.is_none() {
            author = Some(v.to_string());
        }
    }
    let b = |n: &str| -> Result<String, ThemeError> {
        base.get(&format!("base{}", n.to_lowercase()))
            .cloned()
            .ok_or_else(|| ThemeError::Invalid(format!("falta a cor base{n} do esquema Base16")))
    };
    for n in ["04", "06", "09", "0F"] {
        b(n)?; // um Base16 completo tem as 16 cores
    }
    let (b00, b01, b02, b03, b05, b07) =
        (b("00")?, b("01")?, b("02")?, b("03")?, b("05")?, b("07")?);
    let (b08, b0a, b0b, b0c, b0d, b0e) =
        (b("08")?, b("0A")?, b("0B")?, b("0C")?, b("0D")?, b("0E")?);
    let terminal = TerminalColors {
        background: b00.clone(),
        foreground: b05.clone(),
        cursor: b05.clone(),
        selection_background: b02.clone(),
        black: b00.clone(),
        red: b08.clone(),
        green: b0b.clone(),
        yellow: b0a.clone(),
        blue: b0d.clone(),
        magenta: b0e.clone(),
        cyan: b0c.clone(),
        white: b05.clone(),
        bright_black: b03.clone(),
        bright_red: b08.clone(),
        bright_green: b0b.clone(),
        bright_yellow: b0a.clone(),
        bright_blue: b0d.clone(),
        bright_magenta: b0e,
        bright_cyan: b0c,
        bright_white: b07,
    };
    Ok(ExternalTheme {
        name: clean_name(name.as_deref().unwrap_or(""), fallback),
        author: author.as_deref().and_then(clean_author),
        kind: kind_of_bg(&b00).into(),
        ui: UiColors {
            bg: b00,
            fg: b05,
            accent: b0d,
            surface: Some(b01),
            elevated: Some(b02),
            line: Some(b03),
            ok: Some(b0b),
            err: Some(b08),
            warn: Some(b0a),
            ..Default::default()
        },
        terminal: Some(terminal),
    })
}

// ---------- iTerm2 (.itermcolors, plist XML) ----------

fn parse_iterm(xml: &str, fallback: &str) -> Result<ExternalTheme, ThemeError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    // chave de nível 1 → (componente → valor)
    let mut colors: BTreeMap<String, BTreeMap<String, f64>> = BTreeMap::new();
    let mut depth = 0usize;
    let mut outer_key: Option<String> = None;
    let mut inner_key: Option<String> = None;
    let mut reading: Option<&'static str> = None; // "key" | "real"
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.name().as_ref() {
                b"dict" => depth += 1,
                b"key" => reading = Some("key"),
                b"real" | b"integer" => reading = Some("real"),
                _ => {}
            },
            Ok(Event::End(e)) => match e.name().as_ref() {
                b"dict" => {
                    depth = depth.saturating_sub(1);
                    if depth == 1 {
                        outer_key = None;
                    }
                }
                b"key" | b"real" | b"integer" => reading = None,
                _ => {}
            },
            Ok(Event::Text(t)) => {
                let text = t
                    .unescape()
                    .map_err(|e| ThemeError::Invalid(format!("XML inválido: {e}")))?
                    .into_owned();
                match (reading, depth) {
                    (Some("key"), 1) => outer_key = Some(text),
                    (Some("key"), 2) => inner_key = Some(text),
                    (Some("real"), 2) => {
                        if let (Some(o), Some(i)) = (&outer_key, inner_key.take()) {
                            if let Ok(v) = text.trim().parse::<f64>() {
                                colors.entry(o.clone()).or_default().insert(i, v);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return invalid(format!("XML inválido: {e}")),
            _ => {}
        }
    }
    let color = |key: &str| -> Option<String> {
        let c = colors.get(key)?;
        let ch = |n: &str| c.get(n).map(|v| (v.clamp(0.0, 1.0) * 255.0).round());
        Some(to_hex([
            ch("Red Component")?,
            ch("Green Component")?,
            ch("Blue Component")?,
        ]))
    };
    let need = |key: &str| {
        color(key).ok_or_else(|| ThemeError::Invalid(format!("falta «{key}» no arquivo do iTerm2")))
    };
    let ansi = |n: usize| need(&format!("Ansi {n} Color"));
    let bg = need("Background Color")?;
    let fg = need("Foreground Color")?;
    let terminal = TerminalColors {
        cursor: color("Cursor Color").unwrap_or_else(|| fg.clone()),
        selection_background: color("Selection Color").unwrap_or_else(|| mix(&bg, &fg, 0.25)),
        black: ansi(0)?,
        red: ansi(1)?,
        green: ansi(2)?,
        yellow: ansi(3)?,
        blue: ansi(4)?,
        magenta: ansi(5)?,
        cyan: ansi(6)?,
        white: ansi(7)?,
        bright_black: ansi(8)?,
        bright_red: ansi(9)?,
        bright_green: ansi(10)?,
        bright_yellow: ansi(11)?,
        bright_blue: ansi(12)?,
        bright_magenta: ansi(13)?,
        bright_cyan: ansi(14)?,
        bright_white: ansi(15)?,
        background: bg,
        foreground: fg,
    };
    Ok(from_terminal(clean_name("", fallback), None, terminal))
}

// ---------- entrada ----------

/// Lê um arquivo de tema em qualquer dos formatos aceitos. `file_name` decide o formato (e o nome, quando o arquivo não tem).
pub fn parse_any(bytes: &[u8], file_name: &str) -> Result<Vec<ExternalTheme>, ThemeError> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err(ThemeError::TooBig);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| ThemeError::NotText)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let path = Path::new(file_name);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("tema");
    // «meu.sshr-theme» → «meu»
    let stem = stem.strip_suffix(".sshr-theme").unwrap_or(stem);
    let fallback = clean_name(&stem.replace(['_', '-'], " "), "Tema importado");
    match ext.as_str() {
        "itermcolors" => parse_iterm(text, &fallback).map(|t| vec![t]),
        "yaml" | "yml" => parse_base16(text, &fallback).map(|t| vec![t]),
        "json" => {
            let v: Value = serde_json::from_str(text)
                .map_err(|e| ThemeError::Invalid(format!("JSON inválido: {e}")))?;
            if v.get("format").and_then(Value::as_str) == Some(FORMAT) {
                parse_native(&v).map(|t| vec![t])
            } else if matches!(&v, Value::Object(o) if o.contains_key("background") || o.contains_key("schemes"))
                || v.is_array()
            {
                parse_windows_terminal(&v, &fallback)
            } else {
                Err(ThemeError::UnknownFormat)
            }
        }
        _ => Err(ThemeError::UnknownFormat),
    }
}

// ---------- pasta de temas ----------

pub fn dir() -> PathBuf {
    crate::store::data_dir().join("themes")
}

#[derive(Debug, Clone, Serialize)]
pub struct ThemeEntry {
    /// `ext:<slug>` (único na pasta).
    pub id: String,
    /// Arquivo de onde veio.
    pub file: String,
    pub theme: ExternalTheme,
}

#[derive(Debug, Clone, Serialize)]
pub struct ThemeFileError {
    pub file: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ThemeListing {
    pub dir: String,
    pub themes: Vec<ThemeEntry>,
    pub errors: Vec<ThemeFileError>,
}

fn is_theme_file(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|e| e.to_str())
            .map(str::to_lowercase)
            .as_deref(),
        Some("json" | "yaml" | "yml" | "itermcolors")
    )
}

/// Lê os temas de uma pasta (até `MAX_FILES` arquivos, em ordem de nome). O que não servir vira erro daquele arquivo.
pub fn list_dir(dir: &Path) -> ThemeListing {
    let mut out = ThemeListing {
        dir: dir.to_string_lossy().into_owned(),
        ..Default::default()
    };
    let Ok(rd) = std::fs::read_dir(dir) else {
        return out;
    };
    let mut files: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_theme_file(p))
        .collect();
    files.sort();
    let mut used: std::collections::HashSet<String> = std::collections::HashSet::new();
    for p in files.into_iter().take(MAX_FILES) {
        let file = p
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let bytes = match std::fs::metadata(&p) {
            Ok(m) if m.len() > MAX_BYTES => {
                out.errors.push(ThemeFileError {
                    file,
                    message: ThemeError::TooBig.to_string(),
                });
                continue;
            }
            Ok(_) => std::fs::read(&p),
            Err(e) => Err(e),
        };
        let parsed = bytes
            .map_err(|e| ThemeError::Invalid(e.to_string()))
            .and_then(|b| parse_any(&b, &file));
        match parsed {
            Ok(themes) => {
                for theme in themes {
                    let mut id = format!("ext:{}", slug(&theme.name));
                    let mut n = 2;
                    while !used.insert(id.clone()) {
                        id = format!("ext:{}-{n}", slug(&theme.name));
                        n += 1;
                    }
                    out.themes.push(ThemeEntry {
                        id,
                        file: file.clone(),
                        theme,
                    });
                }
            }
            Err(e) => out.errors.push(ThemeFileError {
                file,
                message: e.to_string(),
            }),
        }
    }
    out
}

/// Nome do arquivo que guarda um tema importado.
pub fn stored_file_name(theme: &ExternalTheme) -> String {
    format!("{}.sshr-theme.json", slug(&theme.name))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NATIVE: &str = r##"{
      "format": "ssh-remote-theme", "version": 1, "name": "Tokyo Night", "author": "Alguém", "kind": "dark",
      "ui": { "bg": "#1A1B26", "fg": "#c0caf5", "accent": "#7aa2f7", "surface": "#16161e" }
    }"##;

    fn terminal_json() -> String {
        let keys = TERMINAL_KEYS
            .iter()
            .enumerate()
            .map(|(i, k)| format!(r##""{k}": "#{:02x}{:02x}{:02x}""##, i * 10, 20 + i, 30))
            .collect::<Vec<_>>()
            .join(",");
        format!(
            r##"{{ "format":"ssh-remote-theme","version":1,"name":"Com terminal","kind":"light","ui":{{"bg":"#fff","fg":"#000","accent":"#00f"}},"terminal":{{{keys}}} }}"##
        )
    }

    const WT: &str = r##"{
      "name": "Campbell", "foreground": "#CCCCCC", "background": "#0C0C0C", "cursorColor": "#FFFFFF",
      "black": "#0C0C0C", "red": "#C50F1F", "green": "#13A10E", "yellow": "#C19C00", "blue": "#0037DA",
      "purple": "#881798", "cyan": "#3A96DD", "white": "#CCCCCC", "brightBlack": "#767676", "brightRed": "#E74856",
      "brightGreen": "#16C60C", "brightYellow": "#F9F1A5", "brightBlue": "#3B78FF", "brightPurple": "#B4009E",
      "brightCyan": "#61D6D6", "brightWhite": "#F2F2F2"
    }"##;

    const BASE16: &str = r##"scheme: "Tomorrow Night"
author: "Chris Kempson"
base00: "1d1f21"
base01: "282a2e"
base02: "373b41"
base03: "969896"
base04: "b4b7b4"
base05: "c5c8c6"
base06: "e0e0e0"
base07: "ffffff"
base08: "cc6666"
base09: "de935f"
base0A: "f0c674"
base0B: "b5bd68"
base0C: "8abeb7"
base0D: "81a2be"
base0E: "b294bb"
base0F: "a3685a"
"##;

    fn plist() -> String {
        let color = |r: f64, g: f64, b: f64| {
            format!("<dict><key>Alpha Component</key><real>1</real><key>Blue Component</key><real>{b}</real><key>Color Space</key><string>sRGB</string><key>Green Component</key><real>{g}</real><key>Red Component</key><real>{r}</real></dict>")
        };
        let mut body = String::new();
        for n in 0..16 {
            let v = n as f64 / 16.0;
            body += &format!("<key>Ansi {n} Color</key>{}", color(v, 0.5, 1.0 - v));
        }
        body += &format!("<key>Background Color</key>{}", color(1.0, 1.0, 1.0));
        body += &format!("<key>Foreground Color</key>{}", color(0.0, 0.0, 0.0));
        body += &format!("<key>Cursor Color</key>{}", color(1.0, 0.0, 0.0));
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>{body}</dict></plist>"#
        )
    }

    #[test]
    fn colors_are_normalized_and_bad_ones_refused() {
        assert_eq!(hex("#ABC").as_deref(), Some("#aabbcc"));
        assert_eq!(hex(" 1A2b3C ").as_deref(), Some("#1a2b3c"));
        for bad in [
            "",
            "#12",
            "#12345",
            "#gggggg",
            "red",
            "rgb(1,2,3)",
            "#fff; background:red",
            "url(x)",
        ] {
            assert_eq!(hex(bad), None, "{bad}");
        }
    }

    #[test]
    fn native_format_needs_the_basics_and_normalizes() {
        let t = &parse_any(NATIVE.as_bytes(), "tokyo.sshr-theme.json").unwrap()[0];
        assert_eq!((t.name.as_str(), t.kind.as_str()), ("Tokyo Night", "dark"));
        assert_eq!(t.ui.bg, "#1a1b26");
        assert_eq!(t.ui.surface.as_deref(), Some("#16161e"));
        assert_eq!(t.author.as_deref(), Some("Alguém"));
        assert!(t.terminal.is_none());
        let with = &parse_any(terminal_json().as_bytes(), "x.json").unwrap()[0];
        assert_eq!(with.ui.bg, "#ffffff");
        assert_eq!(
            with.terminal.as_ref().unwrap().bright_white,
            to_hex([190.0, 39.0, 30.0])
        );
    }

    #[test]
    fn native_format_errors_are_specific() {
        let cases = [
            (
                r##"{"format":"ssh-remote-theme","version":2,"name":"x","kind":"dark","ui":{"bg":"#000","fg":"#fff","accent":"#fff"}}"##,
                "versão",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"kind":"dark","ui":{"bg":"#000","fg":"#fff","accent":"#fff"}}"##,
                "nome",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"name":"x","kind":"roxo","ui":{"bg":"#000","fg":"#fff","accent":"#fff"}}"##,
                "kind",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"name":"x","kind":"dark"}"##,
                "ui",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"name":"x","kind":"dark","ui":{"bg":"#000","fg":"#fff"}}"##,
                "ui.accent",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"name":"x","kind":"dark","ui":{"bg":"red","fg":"#fff","accent":"#fff"}}"##,
                "ui.bg",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"name":"x","kind":"dark","ui":{"bg":"#000; x:y","fg":"#fff","accent":"#fff"}}"##,
                "ui.bg",
            ),
            (
                r##"{"format":"ssh-remote-theme","version":1,"name":"x","kind":"dark","ui":{"bg":"#000","fg":"#fff","accent":"#fff"},"terminal":{"background":"#000"}}"##,
                "terminal.",
            ),
        ];
        for (json, needle) in cases {
            let e = parse_any(json.as_bytes(), "t.json")
                .unwrap_err()
                .to_string();
            assert!(e.contains(needle), "{needle}: {e}");
        }
    }

    #[test]
    fn name_is_cleaned_and_limited() {
        let long = "x".repeat(200);
        let json = format!(
            r##"{{"format":"ssh-remote-theme","version":1,"name":"  A\u0007B\n{long}","kind":"dark","ui":{{"bg":"#000","fg":"#fff","accent":"#fff"}}}}"##
        );
        let t = &parse_any(json.as_bytes(), "t.json").unwrap()[0];
        assert!(t.name.starts_with("AB"), "{:?}", t.name);
        assert!(t.name.chars().count() <= 60 && !t.name.chars().any(|c| c.is_control()));
    }

    #[test]
    fn windows_terminal_object_array_and_settings_file() {
        let one = &parse_any(WT.as_bytes(), "campbell.json").unwrap()[0];
        assert_eq!((one.name.as_str(), one.kind.as_str()), ("Campbell", "dark"));
        assert_eq!(one.ui.accent, "#0037da"); // azul
        let term = one.terminal.as_ref().unwrap();
        assert_eq!(term.magenta, "#881798"); // purple → magenta
        assert_eq!(term.cursor, "#ffffff");
        assert!(
            hex(&term.selection_background).is_some(),
            "seleção derivada"
        );
        let arr = format!("[{WT},{}]", WT.replace("Campbell", "Outro"));
        assert_eq!(parse_any(arr.as_bytes(), "x.json").unwrap().len(), 2);
        let settings = format!(r#"{{"schemes":[{WT}],"profiles":{{}}}}"#);
        assert_eq!(
            parse_any(settings.as_bytes(), "settings.json")
                .unwrap()
                .len(),
            1
        );
        let light = WT
            .replace("#0C0C0C", "#FFFFFF")
            .replace("#CCCCCC", "#222222");
        assert_eq!(
            parse_any(light.as_bytes(), "c.json").unwrap()[0].kind,
            "light"
        );
        let missing = WT.replace(r##""brightCyan": "#61D6D6","##, "");
        assert!(parse_any(missing.as_bytes(), "c.json")
            .unwrap_err()
            .to_string()
            .contains("brightCyan"));
    }

    #[test]
    fn base16_maps_the_palette() {
        let t = &parse_any(BASE16.as_bytes(), "tomorrow-night.yaml").unwrap()[0];
        assert_eq!(
            (t.name.as_str(), t.author.as_deref(), t.kind.as_str()),
            ("Tomorrow Night", Some("Chris Kempson"), "dark")
        );
        assert_eq!(
            (t.ui.bg.as_str(), t.ui.fg.as_str(), t.ui.accent.as_str()),
            ("#1d1f21", "#c5c8c6", "#81a2be")
        );
        assert_eq!(t.ui.surface.as_deref(), Some("#282a2e"));
        let term = t.terminal.as_ref().unwrap();
        assert_eq!(
            (
                term.red.as_str(),
                term.bright_black.as_str(),
                term.bright_white.as_str()
            ),
            ("#cc6666", "#969896", "#ffffff")
        );
        let hashes = BASE16.replace("\"1d1f21\"", "'#1D1F21'");
        assert_eq!(
            parse_any(hashes.as_bytes(), "x.yml").unwrap()[0].ui.bg,
            "#1d1f21"
        );
        let missing = BASE16.replace("base0D", "xbase0D");
        assert!(parse_any(missing.as_bytes(), "x.yaml")
            .unwrap_err()
            .to_string()
            .contains("base0D"));
        let bad = BASE16.replace("\"1d1f21\"", "\"zzzzzz\"");
        assert!(parse_any(bad.as_bytes(), "x.yaml").is_err());
    }

    #[test]
    fn iterm2_plist_is_converted() {
        let t = &parse_any(plist().as_bytes(), "Meu Tema_Claro.itermcolors").unwrap()[0];
        assert_eq!(t.name, "Meu Tema Claro"); // vem do nome do arquivo
        assert_eq!(t.kind, "light");
        let term = t.terminal.as_ref().unwrap();
        assert_eq!(term.background, "#ffffff");
        assert_eq!(term.foreground, "#000000");
        assert_eq!(term.cursor, "#ff0000");
        assert_eq!(term.black, "#0080ff"); // Ansi 0: r=0, g=0,5, b=1
    }

    #[test]
    fn iterm2_missing_pieces_are_reported() {
        let p = plist().replace("Ansi 7 Color", "Ansi 70 Color");
        let e = parse_any(p.as_bytes(), "x.itermcolors")
            .unwrap_err()
            .to_string();
        assert!(e.contains("Ansi 7 Color"), "{e}");
        assert!(parse_any(b"<plist><dict><key>x</key>", "x.itermcolors").is_err());
    }

    #[test]
    fn size_encoding_and_unknown_formats_are_refused() {
        let big = vec![b' '; (MAX_BYTES + 1) as usize];
        assert_eq!(parse_any(&big, "x.json"), Err(ThemeError::TooBig));
        assert_eq!(
            parse_any(&[0xff, 0xfe, 0x00], "x.json"),
            Err(ThemeError::NotText)
        );
        assert_eq!(parse_any(b"{}", "x.json"), Err(ThemeError::UnknownFormat));
        assert_eq!(
            parse_any(b"{\"a\":1}", "x.txt"),
            Err(ThemeError::UnknownFormat)
        );
        assert!(parse_any(b"{", "x.json").is_err());
    }

    #[test]
    fn slugs_are_safe_and_stable() {
        assert_eq!(slug("Tokyo Night — Storm"), "tokyo-night-storm");
        assert_eq!(slug("Ação & Coração"), "acao-coracao");
        assert_eq!(slug("../../etc/passwd"), "etc-passwd");
        assert_eq!(slug("   "), "tema");
        assert_eq!(slug("日本語"), "tema");
        assert!(slug(&"a".repeat(200)).len() <= 40);
    }

    #[test]
    fn folder_lists_good_files_and_reports_bad_ones_without_failing() {
        let d = std::env::temp_dir().join(format!("sshr-themes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.sshr-theme.json"), NATIVE).unwrap();
        std::fs::write(d.join("b.json"), WT).unwrap();
        std::fs::write(d.join("c.yaml"), BASE16).unwrap();
        std::fs::write(d.join("d.itermcolors"), plist()).unwrap();
        std::fs::write(d.join("quebrado.json"), "{ nao e json").unwrap();
        std::fs::write(d.join("ignorado.txt"), "nada").unwrap();
        std::fs::write(d.join("repetido.json"), NATIVE).unwrap(); // mesmo nome que a.sshr-theme.json
        let l = list_dir(&d);
        let ids: Vec<&str> = l.themes.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(l.themes.len(), 5, "{ids:?}");
        assert!(
            ids.contains(&"ext:tokyo-night") && ids.contains(&"ext:tokyo-night-2"),
            "{ids:?}"
        );
        assert_eq!(l.errors.len(), 1);
        assert_eq!(l.errors[0].file, "quebrado.json");
        assert_eq!(list_dir(&d.join("nao-existe")).themes.len(), 0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn native_json_roundtrips_through_the_parser() {
        for src in [WT, BASE16] {
            let name = if src == WT { "a.json" } else { "a.yaml" };
            let t = parse_any(src.as_bytes(), name).unwrap().remove(0);
            let text = serde_json::to_string(&to_native_json(&t)).unwrap();
            assert!(text.contains("\"format\":\"ssh-remote-theme\""));
            let again = parse_any(text.as_bytes(), &stored_file_name(&t))
                .unwrap()
                .remove(0);
            assert_eq!(again, t);
        }
    }

    #[test]
    fn the_documented_examples_are_valid_themes() {
        let tokyo = include_str!("../../docs/temas/tokyo-night.sshr-theme.json");
        let t = &parse_any(tokyo.as_bytes(), "tokyo-night.sshr-theme.json").unwrap()[0];
        assert_eq!((t.name.as_str(), t.kind.as_str()), ("Tokyo Night", "dark"));
        assert!(t.terminal.is_some());
        let papel = include_str!("../../docs/temas/papel.sshr-theme.json");
        let p = &parse_any(papel.as_bytes(), "papel.sshr-theme.json").unwrap()[0];
        assert_eq!((p.name.as_str(), p.kind.as_str()), ("Papel", "light"));
        assert!(p.terminal.is_none());
    }
}
