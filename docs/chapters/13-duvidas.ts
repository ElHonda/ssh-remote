import type { Chapter } from "../lib/manual";
import { SHORTCUTS } from "../../src/lib/shortcuts";

const chapter: Chapter = {
  id: "duvidas",
  title: "Dúvidas frequentes",
  intro: `Respostas rápidas para as situações mais comuns.`,
  async run(m) {
    // Capítulo só de texto: cada pergunta é um passo, sem captura de tela.
    const page = await m.open();
    const q = (title: string, text: string) => m.step(page, { title, text });

    await q("Esqueci a senha mestra do cofre", `Ela **não pode ser recuperada**: é isso que protege as suas senhas. Feche o aplicativo, apague o arquivo \`vault.json\` (veja *Onde ficam os seus dados*) e crie um cofre novo. As conexões continuam na árvore, mas você precisará informar as senhas de novo.`);
    await q("A conexão tem uma marca “v1” e não abre", `A marca indica **SSH-1**, um protocolo antigo que foi removido dos servidores modernos e que este aplicativo **não suporta**. Edite a conexão e use **SSH-2**; se o servidor só aceita SSH-1, ele precisa ser atualizado.`);
    await q("“Cofre bloqueado” ao abrir uma conexão", `Conexões que usam senha precisam do cofre **aberto**. Clique no indicador **Bloqueado** no topo da barra lateral (ou abra a conexão de novo) e informe a senha mestra. Conexões por chave ou agente funcionam mesmo com o cofre bloqueado, a menos que passem por um **jump host que use senha**.`);
    await q("Apareceu um alerta de chave de host alterada", `A conexão foi interrompida de propósito, antes de enviar qualquer senha. Pode ser um servidor reinstalado, mas também alguém se passando por ele. **Confirme com o administrador** antes de continuar.`);
    await q("A sessão caiu e não reconectou sozinha", `A reconexão automática precisa estar **ligada** na conexão (ou na pasta) e só vale para **quedas e falhas de rede** (inclusive ao conectar: tempo esgotado ou conexão recusada). Não acontece se você digitou \`exit\`, se a senha foi recusada ou se a chave do servidor mudou. Se a sessão foi encerrada, use **Reconectar** (ou **Enter** no terminal); se a senha foi recusada, **Tentar de novo**. Se a chave do servidor mudou, não há como reconectar na mesma aba: confirme a nova chave com o administrador e abra a conexão de novo.`);
    await q("Reabri o aplicativo e as abas não voltaram", `A faixa de reabertura aparece **ao abrir o aplicativo**, se havia sessões abertas da última vez (o cofre é pedido ao abrir ou ao clicar em **Reabrir**, se alguma conexão usar senha). Se você a ignorou, a disposição antiga continua guardada até você escolher **Reabrir** ou **Descartar**. Conexões excluídas nesse meio-tempo são omitidas.`);
    await q("Posso usar a mesma senha em várias conexões?", `Sim, e sem repetir: defina o usuário e a senha **na pasta** e marque **Herdar da pasta** nas conexões (capítulo *Pastas que passam valores adiante*).`);
    await q("O servidor pede um código de verificação (2FA)", `Use a autenticação **Interativa** na conexão (capítulo *Servidores com código de verificação*). O aplicativo mostra as perguntas do servidor e envia as suas respostas; a senha guardada, se houver, responde sozinha ao pedido de senha.`);
    await q("Já uso o OpenSSH: posso trazer meus hosts?", `Sim. O botão **Importar do ~/.ssh/config** lê o arquivo (incluindo \`Include\`, \`Host *\` e \`ProxyJump\`) e cria as conexões numa pasta. Veja o capítulo *Importando do ~/.ssh/config*.`);
    await q("Como faço backup ou levo as conexões para outro computador?", `Use **Exportar conexões** e depois **Importar** no outro computador (capítulo *Exportar e importar as suas conexões*). As **senhas não vão** no arquivo: informe-as de novo depois de importar.`);
    await q("Como rodo o mesmo comando em vários servidores?", `Use a **transmissão de digitação** (**Ctrl+Shift+B**): marque as sessões e o que você digitar vai para todas. Veja o capítulo *Digitar em várias sessões ao mesmo tempo*.`);
    await q("Como guardo comandos que uso sempre?", `Crie **snippets** (**Ctrl+Shift+P**): comandos salvos que você envia à sessão ativa com dois toques, executando ou só colando no prompt. Veja o capítulo *Snippets: comandos salvos*.`);
    await q("Dá para rodar comandos sozinho quando conecto?", `Dá: o **script de inicialização** da conexão (ou da pasta, herdado) digita as linhas na sessão quando o terminal inicia e a cada reconexão. Veja o capítulo *Script de inicialização do terminal*.`);
    await q("As sessões ficam gravadas? Onde estão os logs?", `Sim, por padrão cada sessão é gravada em um arquivo de log **neste computador** (aparece o selo **REC** no terminal). Clique no selo para abrir a pasta. Dá para desligar, trocar o formato e a pasta em **Preferências > Logs das sessões**, e cada conexão pode escolher o contrário. Veja o capítulo *Logs das sessões*.`);
    await q("Como envio ou baixo arquivos?", `Clique com o botão direito na conexão e escolha **Abrir arquivos (SFTP)**. O painel lista as pastas do servidor e deixa **enviar**, **baixar**, **criar pasta**, **renomear** e **apagar** (sempre com confirmação). Veja o capítulo *Arquivos (SFTP)*.`);
    await q("Não consigo copiar o texto no sbx claude (ou no vim, tmux, htop)", `Programas de tela cheia **capturam o mouse**: arrastar passa a ser dele, e o terminal não seleciona. Segure **Shift** enquanto arrasta, ou ligue **Preferências > Terminal > Sempre selecionar com o mouse** (também por conexão). A cópia **feita pelo próprio programa** (o realce do sbx claude, o \`"+y\` do vim, o tmux) usa a sequência **OSC 52** e funciona com **Permitir que programas copiem para a área de transferência** ligado.`);
    await q("Dá para copiar arquivos de um servidor para outro?", `Dá. Abra os arquivos (botão direito na conexão, **Abrir arquivos (SFTP)**), troque a visão para **Dois painéis** no topo do painel, escolha um servidor em cada lado e copie com **F5** ou arrastando. Também copia **pastas inteiras** e entre **este computador** e os servidores. Veja o capítulo *Arquivos em dois painéis*.`);
    await q("Posso levar uma sessão para outro monitor?", `Sim (recurso experimental): **Abrir em janela separada**, no canto do painel, transforma a **aba ativa** numa janela do sistema que você move para onde quiser (as outras abas ficam onde estão). A sessão continua conectada e fechar a janela a traz de volta. Conexões novas sempre abrem na janela principal. Veja o capítulo *Sessões, abas e painéis*.`);
    await q("Como completo um comando que já usei, em qualquer conexão?", `Digite o começo e aperte **Ctrl+Espaço**: a lista mostra os comandos lembrados de **todas as conexões** (cada um uma vez, com o total de usos). **Enter**, **Tab** ou **→** completam sem executar; **Ctrl+Espaço de novo** alterna entre **mais recentes** e **mais usados**. Veja o capítulo *Lembrar e sugerir comandos*.`);
    await q("Como apago, fixo ou reaproveito os comandos que o aplicativo lembrou?", `Em **Preferências > Assistente de comandos > Gerenciar comandos…**: busque, **fixe** (o comando aparece primeiro nas sugestões), adicione, edite, copie para outra conexão, crie um **snippet** ou remova. Veja o capítulo *Lembrar e sugerir comandos*.`);
    await q("Como acesso um banco de dados ou painel que só o servidor enxerga?", `Crie um **túnel** na aba **Túneis** da conexão: uma **porta local** vira o **host:porta** que o servidor enxerga (ou um proxy **SOCKS5**). Escuta só em **127.0.0.1** e fecha com a sessão. Os túneis **Remotos** (em que o servidor é quem escuta uma porta) não abrem sozinhos: abra-os na lista de túneis da sessão. Veja o capítulo *Túneis*.`);
    await q("Como deixo as conexões iguais em dois computadores?", `Em **Preferências > Sincronização**, escolha uma **pasta compartilhada** (Dropbox, OneDrive, Syncthing…) e uma **senha de sincronização**, a mesma nos dois computadores. O aplicativo grava ali um arquivo **cifrado** com as conexões e as senhas. Veja o capítulo *Sincronizar entre computadores*.`);
    await q("Posso usar outros temas além de claro e escuro? E importar um tema?", `Sim. Em **Preferências > Aparência**, escolha entre os temas prontos (Dracula, Nord, Solarized…), o **Personalizado** (você escolhe as cores) ou **Importe** um arquivo de tema (formato do SSH Remote, Windows Terminal, Base16 ou iTerm2). Um tema é só um arquivo de cores: nada é executado. Veja o capítulo *Temas da interface*.`);
    await q("Como destaco o ambiente de produção para não me confundir?", `Dê uma **cor** à pasta ou conexão (faixa na árvore, bolinha e faixa na aba) e, se quiser, um **esquema de cores do terminal só para ela**: na aba **Terminal** do cadastro, em *Esquema de cores do terminal* (a pasta também tem o campo e as conexões de dentro herdam). Veja o capítulo *Tema, cores do terminal e preferências*.`);
    await q("Como renomeio uma aba?", `Dê **dois cliques** no título da aba (ou aperte **F2** na aba ativa, ou use **Renomear** no menu do botão direito): o nome vira um campo ali mesmo. **Enter** confirma, **Esc** cancela e em branco volta ao nome da conexão. Veja o capítulo *Sessões, abas e painéis*.`);
    await q("O aplicativo lembra o que eu digito? E as senhas?", `Lembra **os comandos que deram certo** (para sugerir e repetir; os que mostram erro, como *command not found*, ficam de fora), só **neste computador**, e nunca grava **senhas**: o que se digita depois de um pedido de senha, comandos com tokens ou senhas e linhas que começam com espaço ficam de fora. Dá para desligar, guardar só na memória ou apagar tudo em **Preferências > Assistente de comandos**. Veja o capítulo *Lembrar e sugerir comandos*.`);
    await q("Atalhos e gestos úteis", `| Quero… | Faça |
|---|---|
| Abrir o manual | **F1** (ou o botão **?** da barra de ferramentas) |
| Abrir uma conexão | **Dois cliques** no nome |
| Abrir todas as de uma pasta | **Botão direito** na pasta, **Abrir todas** |
| Ver só o conteúdo de uma pasta | **Botão direito** na pasta, **Focar nesta pasta** (ou **Alt+→**); **Alt+←** sobe um nível |
| Conectar a um endereço na hora | Digite \`usuario@host:porta\` na busca e aperte **Enter** |
| Reconectar uma sessão encerrada ou caída | **Enter** no terminal |
| Dividir a tela | Arraste uma **aba** (ou uma **conexão** da barra lateral) para a borda de um painel |
| Ver as ações de uma conexão ou pasta | **Botão direito** no item |
| Marcar uma conexão ou pasta com uma cor | **Botão direito** > **Cor** (ou o campo **Cor** em **Editar**) |
| Mais um terminal no mesmo servidor | **Duplicar sessão** no canto do painel, ou **Duplicar** no botão direito da conexão |
| Alternar entre tema claro e escuro | Botão do **sol/lua** na barra de ferramentas (ou **Preferências** > **Aparência** > **Tema da interface** > **Sistema**) |
| Mudar as cores ou a fonte do terminal | **Preferências** (a engrenagem) |
| Renomear, duplicar ou fechar uma aba | **Botão direito** na aba |
| Fechar uma aba rapidamente | **Botão do meio** do mouse no título da aba |
| Soltar um painel sobre a tela | **Destacar como painel flutuante** no canto do painel |
| Mover conexões entre pastas | **Arraste** e solte na pasta |
| Ver o que vale numa conexão que herda | **Editar** na conexão |`);
    await q("Atalhos de teclado", `Os atalhos do aplicativo usam **Ctrl+Shift+…** para **não tomar** as teclas que os programas de terminal usam (Ctrl+C, Ctrl+D, Ctrl+W, Ctrl+F…).

| Atalho | O que faz |
|---|---|
${SHORTCUTS.map((s) => `| **${s.keys}** | ${s.label} |`).join("\n")}
| **Ctrl+Shift+C** | Copiar a seleção do terminal (Ctrl+C continua sendo o interrupt) |
| **Ctrl+Shift+V** | Colar no terminal |
| **F1** | Abrir o manual |

Com uma caixa de diálogo aberta, os atalhos ficam desativados.`);
    await q("O que este aplicativo ainda não faz", `Ele é um cliente **SSH-2**, e já faz terminal, **arquivos por SFTP** e **túneis** (redirecionamento de portas). O que **não** faz:

- **RDP, VNC e outros protocolos**: só SSH. Ao importar do mRemoteNG, só as conexões SSH vêm.
- **SSH-1**: é importado e marcado com **v1**, mas não conecta.
- Do \`~/.ssh/config\`, não representa \`ProxyCommand\`, blocos \`Match\` nem \`ProxyJump\` com vários saltos (só o último é usado); ao importar, isso é avisado.

Ainda com ressalvas: o **macOS** é experimental (sem validação em Mac), as **janelas separadas** são experimentais e os **instaladores não são assinados**, então o Windows e o macOS mostram um aviso na primeira abertura.`);
  },
};
export default chapter;
