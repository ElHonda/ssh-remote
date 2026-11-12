/**
 * Detecção de segredos para o histórico de comandos. Em caso de dúvida, **não grava**: perder um
 * comando do histórico custa pouco, gravar uma senha em disco custa muito.
 */

const SENSITIVE: RegExp[] = [
  // Opções e palavras que carregam segredo.
  /(^|[\s=_-])(pass(word|wd|phrase)?|senha|secret|segredo|token|api[-_]?key|apikey|auth(orization)?|bearer|credential|private[-_]?key)([\s=:_-]|$)/i,
  // `-p<senha>` colado (mysql -psegredo) e `-p senha` em ferramentas conhecidas.
  /\bmysql\w*\s+.*\s-p\S/i,
  /\b(sshpass|openssl|gpg|7z|zip|unzip|rar)\b.*\s(-p|-P|--pass\w*)\b/i,
  // Credenciais na URL: https://usuario:senha@host
  /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
  // curl/wget com usuário:senha.
  /\b(curl|wget|http|https)\b.*\s(-u|--user|--http-user|--password)\b/i,
  // Variável de ambiente com cara de segredo: export X_KEY=..., TOKEN=...
  /\b[A-Z0-9_]*(KEY|TOKEN|SECRET|PASS(WORD)?|PWD|CREDENTIAL)[A-Z0-9_]*=/,
  // `sudo -S` lê a senha da entrada padrão.
  /\bsudo\s+(-\w*S\w*|--stdin)\b/,
  // Cabeçalhos de autenticação.
  /\b(x-api-key|x-auth-token|authorization)\s*:/i,
];

/**
 * Chave ou token colado na linha: uma palavra de 32+ caracteres com maiúsculas, minúsculas e dígitos
 * misturados. Caminhos e nomes longos (só minúsculas, ou sem dígitos) não contam.
 */
function hasTokenLikeWord(command: string): boolean {
  return command.split(/\s+/).some((raw) => {
    const w = raw.replace(/^['"=]+|['"]+$/g, "");
    return w.length >= 32 && /^[A-Za-z0-9+/_=.:-]+$/.test(w) && /[A-Z]/.test(w) && /[a-z]/.test(w) && /\d/.test(w);
  });
}

/** A linha parece conter um segredo (ou um comando que costuma recebê-lo)? */
export function looksSensitive(command: string): boolean {
  return SENSITIVE.some((re) => re.test(command)) || hasTokenLikeWord(command);
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[()][A-Za-z0-9]|\x1b[=>]|\x07/g;

const SECRET_PROMPT = /(pass(word|phrase|code)?|senha|pin|token|verification code|código|codigo|secret)[^\n]{0,60}[:?]\s*$/i;

/**
 * O fim da saída é um pedido de senha (sudo, ssh, passwd…)? O que se digita em seguida **não tem
 * eco** e nunca deve ser gravado nem sugerido.
 */
export function endsWithSecretPrompt(tail: string): boolean {
  const clean = tail.replace(ANSI, "");
  const lastLine = clean.split(/\r\n|\r|\n/).filter((l) => l.length > 0).at(-1) ?? "";
  return SECRET_PROMPT.test(lastLine);
}

/**
 * O texto da linha do cursor antes de digitar parece o prompt de um shell? Em vez de exigir um
 * formato (`$`, `#`, `%`…), que recusaria prompts enfeitados como o do oh-my-zsh (`➜  ~ `), só
 * **exclui** o que claramente não é shell: perguntas e pedidos de dado (terminam em `:` ou `?`,
 * ou têm `[Y/n]`) e prompts de REPL (python `>>>`, mysql `mysql>`, psql `db=>`, irb…).
 */
export function looksLikeShellPrompt(rowText: string): boolean {
  const t = rowText.replace(/\s+$/, "");
  if (!t) return false;
  if (/[:?]$/.test(t)) return false; // "Password:", "Continue?", "Enter name:"
  if (/\[[YyNn]\/[YyNn]\]/.test(t)) return false; // "[Y/n]"
  if (/(^|\s)(>>>|\.\.\.)$/.test(t)) return false; // python
  // Termina em `>`: shell só se parecer caminho ou usuário (`user@host ~>`, `C:\>`); "mysql>", "db=>" e "irb(main):001:0>" não.
  if (/>$/.test(t)) return /[@~/\\]/.test(t);
  return true;
}
