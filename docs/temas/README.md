# Temas do SSH Remote

Um tema é **um arquivo de cores**: nada nele é executado e o aplicativo só aplica cores validadas.
Em **Preferências > Aparência > Importar tema…** (ou copiando o arquivo para a pasta de temas, aberta por
**Abrir pasta de temas**) o tema aparece na lista de «Tema da interface».

## Formato próprio (`ssh-remote-theme`, versão 1)

Arquivo `.json` (de preferência `nome.sshr-theme.json`):

| Campo | Obrigatório | Descrição |
|-------|-------------|-----------|
| `format` | sim | sempre `"ssh-remote-theme"` |
| `version` | sim | sempre `1` |
| `name` | sim | nome mostrado (até 60 caracteres) |
| `kind` | sim | `"dark"` ou `"light"` (dica; o tipo efetivo segue a luminância do fundo) |
| `author` | não | autor |
| `ui.bg`, `ui.fg`, `ui.accent` | sim | fundo, texto e destaque da interface |
| `ui.surface`, `ui.elevated`, `ui.hover`, `ui.line`, `ui.muted`, `ui.ok`, `ui.err`, `ui.warn`, `ui.folder` | não | sobrescrevem o que o aplicativo deriva |
| `terminal` | não | as 20 cores abaixo, todas juntas; vira um esquema extra na lista do terminal |

`terminal`: `background`, `foreground`, `cursor`, `selectionBackground`, `black`, `red`, `green`, `yellow`,
`blue`, `magenta`, `cyan`, `white` e as oito `bright*` (`brightBlack` … `brightWhite`).

Cores: `#rgb` ou `#rrggbb`. Limite do arquivo: 256 KB.

O aplicativo **deriva** os demais tons e **garante a legibilidade**: se o texto ou o destaque não tiverem
contraste suficiente com o fundo, são aproximados do extremo claro/escuro (e o tema continua utilizável).
Escolher o tema da interface **nunca** muda o esquema do terminal: o esquema vindo do arquivo só é usado
quando você o escolhe em «Esquema de cores».

Exemplos: [`tokyo-night.sshr-theme.json`](tokyo-night.sshr-theme.json) (completo) e
[`papel.sshr-theme.json`](papel.sshr-theme.json) (mínimo).

## Outros formatos aceitos (convertidos na importação)

- **Windows Terminal** (`.json`): um esquema (`name`, `background`, `foreground`, `black` … `brightWhite`, com
  `purple`/`brightPurple` no lugar de magenta), uma lista deles ou a seção `schemes` do `settings.json`. A interface
  usa o fundo e o texto do esquema e o **azul** como destaque; as 16 cores viram o esquema do terminal.
- **Base16** (`.yaml`/`.yml`): linhas `scheme:`, `author:` e `base00` … `base0F`.
- **iTerm2** (`.itermcolors`): `Ansi 0–15 Color`, `Background Color`, `Foreground Color` e, se houver, `Cursor Color`
  e `Selection Color`; o nome vem do nome do arquivo.
