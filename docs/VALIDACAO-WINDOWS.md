# Validação manual no Windows: terminal local e WSL

O CI e o simulador (`docs/mock/tauri-mock.js`) cobrem o parser do `wsl.exe`, o mapeamento de caminhos, a interface e o
contrato do PTY. O que **só se confirma numa máquina Windows** está neste roteiro. Marque cada item e anote o que
destoar na issue #28.

Pré-requisitos: Windows 10 (build recente) ou 11, WSL instalado com **uma distribuição WSL 2** (ex.: Ubuntu) e,
se possível, **outra em WSL 1** e **uma parada** (`wsl --terminate <distro>`). Compile com `mise run build`.

## Terminal local (PowerShell)
- [ ] O botão do terminal na barra lateral mostra «Terminal local (PowerShell)» e abre uma aba com `PowerShell`.
- [ ] Cores, acentos e o cursor corretos; `Get-ChildItem` lista a pasta pessoal.
- [ ] Redimensionar a janela/painel muda o tamanho do terminal (`$Host.UI.RawUI.WindowSize`).
- [ ] **Ctrl+C** interrompe um comando longo (`ping -t 127.0.0.1`) sem fechar a aba.
- [ ] `exit` encerra a aba com o aviso de fim de sessão; fechar a aba pelo **×** encerra o processo (Gerenciador de Tarefas).
- [ ] Sem `pwsh`, usa `powershell.exe`; sem os dois, `cmd.exe`.
- [ ] Com o log ligado, o REC aparece e o arquivo fica em `logs/Terminal local/`.

## Copiar em programas de tela cheia (#43)
- [ ] No terminal da distro, rode `sbx claude`: selecionar um texto no programa e soltar mostra na aba «Um programa copiou N caracteres…» e o texto **cola** no Windows (Ctrl+V no Bloco de Notas).
- [ ] Texto com acentos e emoji chega intacto.
- [ ] Com o programa aberto, **Shift + arrastar** seleciona o texto do terminal; **Ctrl+Shift+C** copia.
- [ ] **Preferências > Terminal > Sempre selecionar com o mouse** ligado: arrastar seleciona sem Shift (nos três modos de mouse).
- [ ] **Permitir que programas copiem** desligado (global ou na conexão): a cópia é recusada e a aba avisa.
- [ ] Num SSH, `printf '\033]52;c;?\a'` **não** devolve a área de transferência (a leitura nunca é atendida).

## Descoberta e cadastro
- [ ] **Nova conexão → Protocolo** mostra «WSL (neste computador)» e a lista das distros (padrão primeiro, estado e versão corretos).
- [ ] Com o WSL desativado (recurso do Windows desligado) ou sem distros, a opção WSL **não** aparece e nada quebra.
- [ ] Salvar cria a conexão com o selo **WSL**; Acesso e Túneis não existem para ela.

## Shell da distribuição
- [ ] Dois cliques abre `wsl.exe -d <distro> --cd ~` numa aba, sem pedir o cofre, **já na pasta pessoal da distro** (`pwd` mostra `/home/<usuário>`, não `/mnt/c/…`).
- [ ] Um tema do oh-my-zsh/powerlevel10k aparece como no Windows Terminal (se os símbolos faltarem, é a fonte: Nerd Font).
- [ ] O **esquema de cores** da conexão (aba Terminal) muda o fundo só dessa distribuição.
- [ ] Cores, `htop`/`vim`, redimensionar, Ctrl+C e `exit` funcionam; acentos e UTF-8 ok.
- [ ] Distribuição **parada** é ligada ao abrir; distribuição removida mostra erro claro (não uma aba morta).
- [ ] Nome de distro com espaço ou ponto (ex.: `Ubuntu-22.04`) abre normalmente.

## Arquivos da distribuição (dois painéis)
- [ ] «Abrir arquivos (WSL)» abre direto nos dois painéis; a visão **Lista** fica desativada.
- [ ] A origem direita mostra a distro; a pasta inicial é a do usuário (`/home/<usuário>`) e os caminhos são Linux.
- [ ] Listar, criar pasta, renomear, mover, apagar e **copiar nos dois sentidos** (arquivo e pasta) funcionam; nomes com acento e espaço ok.
- [ ] Copiar uma pasta para dentro dela mesma é recusado; apagar `/` é recusado.
- [ ] **Permissões…** (chmod) muda o modo: confira no shell da distro com `ls -l`. Em pasta, «aplicar a tudo» funciona (`-R`).
- [ ] Link simbólico dentro da distro: aparece sem travar e o app não o segue ao copiar uma pasta.
- [ ] Pasta grande (10 mil arquivos): a lista abre em tempo razoável (anote o tempo; o 9P é mais lento que o disco).
- [ ] **WSL 1** e **WSL 2**: os dois funcionam; em um Windows 10 antigo, onde `\\wsl.localhost\` não existe, o app deve cair sozinho para `\\wsl$\`.

## Segurança
- [ ] Nada executa sozinho: reabrir a última sessão só abre o shell local/WSL quando o usuário aceita o «Reabrir».
- [ ] Um nome de distro com `;` ou `&` digitado à mão no `connections.json` é recusado (erro «nome inválido»), não executado.
