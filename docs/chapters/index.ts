import type { Chapter } from "../lib/manual";
import visaoGeral from "./01-visao-geral";
import cofre from "./02-cofre";
import criarConexoes from "./03-criar-conexoes";
import conexaoRapida from "./04-conexao-rapida";
import pastas from "./05-pastas";
import sessoes from "./06-sessoes";
import reconexao from "./07-reconexao";
import reabrir from "./08-reabrir";
import heranca from "./09-heranca";
import jumpHost from "./10-jump-host";
import importar from "./11-importar";
import seguranca from "./12-seguranca";
import duvidas from "./13-duvidas";
import ajuda from "./14-ajuda";
import preferencias from "./15-preferencias";
import autenticacaoInterativa from "./16-autenticacao-interativa";
import importarSshConfig from "./17-importar-ssh-config";
import exportar from "./18-exportar";
import transmitir from "./19-transmitir";
import snippets from "./20-snippets";
import assistente from "./21-assistente-de-comandos";
import arquivos from "./22-arquivos-sftp";
import doisPaineis from "./23-arquivos-dois-paineis";
import logs from "./24-logs-das-sessoes";
import scriptInicial from "./25-script-de-inicializacao";
import tuneis from "./26-tuneis";
import sincronizacao from "./27-sincronizacao";
import temas from "./28-temas";
import wsl from "./29-wsl";

/** Ordem do manual. Para incluir um capítulo novo, crie o arquivo e acrescente-o aqui. */
export const chapters: Chapter[] = [
  visaoGeral, cofre, criarConexoes, conexaoRapida, pastas, sessoes, reconexao,
  reabrir, heranca, jumpHost, importar, seguranca, duvidas, ajuda, preferencias, autenticacaoInterativa, importarSshConfig, exportar, transmitir, snippets, assistente, arquivos, doisPaineis, logs, scriptInicial, tuneis, sincronizacao, temas, wsl,
];
