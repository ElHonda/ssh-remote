/**
 * O app não vê o código de saída do comando (isso exigiria configurar o shell no servidor). Por isso reconhece
 * a **mensagem de erro** na saída: «command not found», «No such file…», erros do próprio shell (`bash: …`) etc.
 * É uma heurística: um comando que falha em silêncio é lembrado, e um erro impresso por um comando que deu certo
 * (raro) faz o comando não ser lembrado.
 */
const FAILURE = [
  /command not found/i,
  /comando não encontrado/i,
  /^command '.+' not found/im,
  /not recognized as an (internal|external) command/i,
  /no such file or directory/i,
  /arquivo ou diretório (inexistente|não encontrado)/i,
  /permission denied/i,
  /permissão negada/i,
  /operation not permitted/i,
  /syntax error/i,
  /erro de sintaxe/i,
  /\b(unrecognized|unknown|illegal) (option|argument|command|flag|subcommand)\b/i,
  /\binvalid (option|argument|command|flag|usage)\b/i,
  /opção inválida|opção desconhecida/i,
  /missing (operand|argument)/i,
  /operando ausente|argumento ausente/i,
  /\bcannot (access|open|stat|remove|create|find|execute|chdir)\b/i,
  /\bis a directory\b/i,
  /\bnot a directory\b/i,
  // Erro do próprio shell: «bash: x: …», «-bash: …», «zsh: …», «sh: …».
  /^-?(ba|z|da|k|c|fi|tc|a)?sh: /im,
];

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b./g;

/** A saída de um comando mostra que ele falhou? */
export function looksFailed(output: string): boolean {
  const clean = output.replace(ANSI, "").replace(/\r/g, "");
  return FAILURE.some((re) => re.test(clean));
}
