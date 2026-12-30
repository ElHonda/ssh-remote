# Manual do usuário — SSH Remote

Versão 0.1.0. Este manual é gerado automaticamente (`mise run docs`): não edite este arquivo, edite os capítulos em `docs/chapters/`.

## Sumário

1. [Conhecendo a tela](#1-conhecendo-a-tela)
2. [Cofre de senhas](#2-cofre-de-senhas)
3. [Criando conexões](#3-criando-conexoes)
4. [Conexão rápida](#4-conexao-rapida)
5. [Organizando com pastas](#5-organizando-com-pastas)
6. [Sessões, abas e painéis](#6-sessoes-abas-e-paineis)
7. [Quedas e reconexão](#7-quedas-e-reconexao)
8. [Reabrindo a última sessão](#8-reabrindo-a-ultima-sessao)
9. [Pastas que passam valores adiante](#9-pastas-que-passam-valores-adiante)
10. [Servidores atrás de um bastião (jump host)](#10-servidores-atras-de-um-bastiao-jump-host)
11. [Importando do mRemoteNG](#11-importando-do-mremoteng)
12. [Testes de conexão e segurança](#12-testes-de-conexao-e-seguranca)
13. [Dúvidas frequentes](#13-duvidas-frequentes)
14. [Ajuda e manual dentro do aplicativo](#14-ajuda-e-manual-dentro-do-aplicativo)
15. [Tema, cores do terminal e preferências](#15-tema-cores-do-terminal-e-preferencias)
16. [Servidores com código de verificação (2FA)](#16-servidores-com-codigo-de-verificacao-2fa)
17. [Importando do ~/.ssh/config](#17-importando-do-ssh-config)
18. [Exportar e importar as suas conexões](#18-exportar-e-importar-as-suas-conexoes)
19. [Digitar em várias sessões ao mesmo tempo](#19-digitar-em-varias-sessoes-ao-mesmo-tempo)
20. [Snippets: comandos salvos](#20-snippets-comandos-salvos)
21. [Lembrar e sugerir comandos](#21-lembrar-e-sugerir-comandos)
22. [Arquivos (SFTP): enviar e baixar](#22-arquivos-sftp-enviar-e-baixar)
23. [Arquivos em dois painéis (estilo WinSCP)](#23-arquivos-em-dois-paineis-estilo-winscp)
24. [Logs das sessões](#24-logs-das-sessoes)
25. [Script de inicialização do terminal](#25-script-de-inicializacao-do-terminal)
26. [Túneis (port forwarding)](#26-tuneis-port-forwarding)
27. [Sincronizar entre computadores](#27-sincronizar-entre-computadores)
28. [Temas da interface (e temas externos)](#28-temas-da-interface-e-temas-externos)
29. [WSL e terminal local](#29-wsl-e-terminal-local)

## 1. Conhecendo a tela

O SSH Remote reúne todas as suas conexões SSH numa árvore de pastas e abre cada uma em **abas e painéis** que você pode arrastar e dividir. Este capítulo mostra onde fica cada coisa.

### 1.1 A janela principal

À esquerda fica a **barra lateral**, com as suas conexões. À direita fica a **área de sessões**, onde os terminais aparecem. Quando nenhuma sessão está aberta, a área mostra uma dica de como começar.

![A janela principal](img/01-janela-principal.png)

**Na imagem:**

1. Nome do aplicativo e estado do **cofre de senhas** (aberto ou bloqueado).
2. Botões para **nova conexão**, **nova pasta**, **importar do mRemoteNG** e, à direita, o menu **Ajuda** (**?**).
3. Campo de **busca** e de **conexão rápida**.
4. **Árvore** de pastas e conexões.
5. Barra de **estado**: mostra o resultado das últimas ações.
6. **Área de sessões**: os terminais abertos aparecem aqui.

### 1.2 Ações de cada item

Passe o mouse sobre uma conexão ou pasta para ver as ações. Para abrir, basta dar **dois cliques** no nome.

![Ações de cada item](img/01-acoes-do-item.png)

**Na imagem:**

1. **Conectar**: abre a sessão (numa pasta, abre todas as conexões dela).
2. **Testar**: só confere se consegue autenticar; não executa nenhum comando no servidor.
3. **Editar** os dados da conexão.
4. **Excluir** (pede confirmação).

> **Dica:** Uma conexão marcada com **v1** usa SSH-1, que foi removido dos servidores modernos e **não conecta**. Use SSH-2.

## 2. Cofre de senhas

As senhas das conexões ficam num **cofre criptografado**, protegido por uma **senha mestra** que só você conhece. Nenhuma senha é gravada em texto claro. O cofre é criado na primeira vez que você abre o aplicativo.

### 2.1 Criando o cofre

Na primeira abertura, o aplicativo pede para você **escolher a senha mestra**. Digite-a duas vezes e clique em **Criar cofre**.

![Criando o cofre](img/02-criar-cofre.png)

**Na imagem:**

1. A **senha mestra** que protege todas as outras.
2. Repita para evitar erro de digitação.
3. **Agora não**: usa o aplicativo sem cofre (só conexões por chave ou agente funcionam).

> **Atenção:** A senha mestra **não pode ser recuperada**. Se você a esquecer, será preciso apagar o cofre e cadastrar as senhas de novo.

### 2.2 Conferindo a senha

Se as duas senhas forem diferentes, o aplicativo avisa e não deixa criar o cofre.

![Conferindo a senha](img/02-senhas-diferentes.png)

**Na imagem:**

1. Aviso: as senhas não coincidem.

### 2.3 Cofre aberto

Com o cofre criado, o indicador no topo muda para **Aberto** (em verde). Enquanto ele estiver aberto, as senhas salvas são usadas automaticamente.

![Cofre aberto](img/02-cofre-aberto.png)

**Na imagem:**

1. Indicador do cofre: **Aberto**.

### 2.4 Desbloqueando nas próximas vezes

A cada vez que você abre o aplicativo, ele pede a senha mestra para **desbloquear** o cofre. Se preferir não digitá-la sempre, marque **Lembrar neste computador** (veja o próximo passo).

![Desbloqueando nas próximas vezes](img/02-desbloquear.png)

**Na imagem:**

1. Confirma a senha mestra.
2. **Lembrar neste computador**: guarda a senha mestra no cofre do sistema.

### 2.5 Senha incorreta

Com a senha errada, o cofre continua bloqueado e o aplicativo mostra o motivo. Você pode tentar de novo.

![Senha incorreta](img/02-senha-incorreta.png)

**Na imagem:**

1. Mensagem de erro.

### 2.6 Cofre bloqueado

Se você escolher **Agora não**, o aplicativo abre com o cofre **Bloqueado**. Conexões que usam senha não abrem até você desbloqueá-lo: clique no indicador para tentar de novo, ou abra uma conexão e o aplicativo pede a senha mestra.

![Cofre bloqueado](img/02-cofre-bloqueado.png)

**Na imagem:**

1. Indicador do cofre: **Bloqueado** (clique para desbloquear).

### 2.7 Abrindo sozinho com a senha lembrada

Com **Lembrar neste computador** marcado, a senha mestra fica guardada no **cofre do sistema** (Credential Manager no Windows, Keychain no macOS, Secret Service no Linux), protegida pela sua conta. Na próxima abertura o cofre **abre sozinho**, sem pedir nada. As **senhas das conexões** continuam no arquivo criptografado do aplicativo; o sistema guarda só a chave que o abre.

![Abrindo sozinho com a senha lembrada](img/02-lembrada.png)

**Na imagem:**

1. O cofre já abriu **sozinho** ao iniciar.

> **Atenção:** Quem usa o seu computador **já logado na sua conta** consegue abrir o cofre. Use esta opção só em máquinas que são suas.

> **Dica:** Para voltar a digitar a senha, abra **Preferências** > **Segurança** e clique em **Esquecer a senha guardada**. Se o sistema não tiver cofre disponível, o aplicativo avisa e continua pedindo a senha normalmente.

## 3. Criando conexões

Uma **conexão** guarda tudo o que é preciso para entrar num servidor: endereço, usuário e forma de autenticação. Depois de cadastrada, abrir a sessão é um clique.

### 3.1 O diálogo de nova conexão

Clique em **＋** na barra lateral (ou em **Criar conexão**, quando a lista está vazia). O formulário tem **abas** na lateral: **Geral** (nome, pasta, host, descrição e cor), **Acesso** (usuário, porta, autenticação e jump host), **Terminal** (mouse, reconexão e script de inicialização) e **Logs**. Os campos obrigatórios são **Nome**, **Host** e **Usuário**.

![O diálogo de nova conexão](img/03-dialogo.png)

**Na imagem:**

1. **Nome** que aparece na árvore.
2. **Host**: nome ou endereço IP do servidor.
3. As **abas**: a de **Acesso** tem usuário, porta e autenticação.
4. Marque para **abrir a sessão** assim que salvar.

> **Dica:** Os campos com **Herdar da pasta** pegam o valor definido pela pasta. Veja o capítulo *Pastas que passam valores adiante*.

### 3.2 Preenchendo os dados

Preencha o nome e o host (aba **Geral**) e o usuário (aba **Acesso**), com a **porta** do SSH (22 é a padrão) e a **forma de autenticação**: senha, chave privada, agente SSH ou interativa (servidores com código de verificação). Em **Senha**, digite a senha do servidor: ela é guardada no **cofre criptografado** e nunca aparece em arquivos de configuração.

![Preenchendo os dados](img/03-preenchido.png)

**Na imagem:**

1. **Usuário** com que você entra.
2. **Porta** do SSH.
3. **Forma de autenticação**.
4. A senha fica no cofre; o campo mostra só pontos.

> **Atenção:** Para guardar uma senha, o cofre precisa estar **aberto**. Se estiver bloqueado, o aplicativo pede a senha mestra antes de salvar.

### 3.3 Autenticação por chave privada

Se o servidor usa **chave SSH**, escolha **Chave privada** e clique em **Escolher…** para selecionar o arquivo (por exemplo, `~/.ssh/id_ed25519`). Se a chave tem frase-senha, o aplicativo pergunta quando você conecta; a frase **não é gravada**.

![Autenticação por chave privada](img/03-chave.png)

**Na imagem:**

1. Seleciona o arquivo da chave privada.

### 3.4 Autenticação pelo agente SSH

Com o **Agente SSH**, o aplicativo usa as chaves que já estão carregadas no agente do seu sistema (`ssh-add`). Não é preciso informar senha nem arquivo.

![Autenticação pelo agente SSH](img/03-agente.png)

**Na imagem:**

1. Explicação do modo agente.

> **Dica:** No **Windows**, o aplicativo usa o serviço **OpenSSH Authentication Agent** (inicie-o em *Serviços* e carregue a chave com `ssh-add`) ou o **Pageant**. Se nenhum estiver ativo, a mensagem de erro diz o que fazer.

### 3.5 Conexão salva

A conexão aparece na árvore e a barra de estado confirma. Para abrir, dê **dois cliques** no nome.

![Conexão salva](img/03-salva.png)

**Na imagem:**

1. A nova conexão na árvore. A barra de estado, no rodapé, confirma: **“app-01” salvo**.

## 4. Conexão rápida

Precisa entrar num servidor agora, sem preencher um formulário? Digite o endereço no campo de busca.

### 4.1 Digite o endereço

No campo de busca, digite `usuario@host` ou `usuario@host:porta`. O aplicativo reconhece que é um endereço e mostra uma dica. Você também pode **colar um comando** `ssh usuario@host -p 2222`.

![Digite o endereço](img/04-digitando.png)

**Na imagem:**

1. Digite o endereço no formato **usuario@host:porta**.
2. A dica avisa que **Enter** cria a conexão.

> **Dica:** Texto comum, como `web`, não é um endereço: ele só **filtra** a árvore pelo nome ou pelo host.

### 4.2 O diálogo já vem preenchido

Ao apertar **Enter**, abre o diálogo de nova conexão com host, porta e usuário preenchidos e **Conectar ao salvar** marcado. Informe a senha e clique em **Salvar e conectar**.

![O diálogo já vem preenchido](img/04-dialogo.png)

**Na imagem:**

1. O host vem do que você digitou.
2. Na aba **Acesso** já estão o **usuário** e a **porta** extraídos do endereço.
3. Salva a conexão **e** abre a sessão.

> **Dica:** A conexão rápida **fica salva** na árvore. Se não quiser guardá-la, exclua-a depois.

## 5. Organizando com pastas

Pastas agrupam conexões parecidas (por ambiente, cliente ou projeto). Você pode criar pastas dentro de pastas, arrastar itens entre elas e filtrar tudo pela busca.

### 5.1 Criando uma pasta

Clique em **Nova pasta** (o ícone de pasta com **+**), dê um nome e escolha onde ela fica: na raiz ou dentro de outra pasta. A seção **Padrões da pasta** é opcional e está explicada no capítulo sobre herança.

![Criando uma pasta](img/05-nova-pasta.png)

**Na imagem:**

1. **Nome** da pasta.
2. **Pasta pai**: deixe em “(raiz)” para criar no topo.
3. **Padrões da pasta** (opcional): valores que as conexões de dentro podem herdar.

### 5.2 Movendo conexões e pastas

**Arraste** uma conexão (ou uma pasta inteira) e solte sobre a pasta de destino. A ordem e o aninhamento são gravados na hora. Uma pasta não pode ser colocada dentro dela mesma.

![Movendo conexões e pastas](img/05-arrastar.png)

**Na imagem:**

1. A conexão **bastiao** foi movida para dentro da pasta **Backup**.

> **Dica:** Também dá para mudar a pasta pelo botão **Editar**: o campo **Pasta** do diálogo move o item.

### 5.3 Filtrando pela busca

Digite parte do **nome** ou do **host** no campo de busca: a árvore mostra só o que combina. Apague o texto (ou clique no **×**) para ver tudo de novo.

![Filtrando pela busca](img/05-busca.png)

**Na imagem:**

1. Texto digitado na busca.
2. Só as conexões que combinam aparecem.

### 5.4 Duplicando uma conexão ou pasta

Clique em **Duplicar** (o ícone de duas folhas na linha) para criar uma **cópia** logo abaixo do original, com o nome “… (cópia)”. É o jeito mais rápido de ter **duas conexões para o mesmo host** (por exemplo, com usuários diferentes): a cópia já leva a **senha salva** do cofre e as demais opções, e você ajusta o que for preciso em **Editar**. Duplicar uma **pasta** copia tudo o que há dentro dela.

![Duplicando uma conexão ou pasta](img/05-duplicar.png)

**Na imagem:**

1. A conexão **original**.
2. A **cópia**, pronta para editar.

### 5.5 Menu de contexto da árvore

Clique com o **botão direito** numa conexão ou pasta para ver as ações mais usadas num só lugar: abrir, testar, duplicar, editar, **colorir** e excluir. Numa pasta há também **Nova conexão aqui** e **Nova subpasta aqui**, que já criam o item dentro dela.

![Menu de contexto da árvore](img/05-menu-contexto.png)

**Na imagem:**

1. Cria a conexão **já dentro** desta pasta.
2. **Cor** do item (veja o próximo passo).

### 5.6 Colorindo para achar mais rápido

Escolha uma **cor** no menu de contexto (ou no campo **Cor** do diálogo de edição). Uma faixa colorida aparece na árvore, uma **bolinha** na aba e uma **faixa** no painel do terminal. A cor de uma **pasta** vale para as conexões de dentro em **Herdar** (faixa mais fina); uma cor **própria** sempre vence. **Nenhuma** deixa o item sem cor, mesmo dentro de pasta colorida; **Herdar** volta a usar a da pasta.

![Colorindo para achar mais rápido](img/05-cores.png)

**Na imagem:**

1. Pasta **Produção** em vermelho.
2. **web-02** herda o vermelho da pasta (faixa mais fina).
3. **web-01** tem cor própria (verde) e vence a da pasta.

> **Dica:** As cores são só visuais: não mudam o que a conexão faz. Servem, por exemplo, para marcar **produção** em vermelho e não digitar no servidor errado.

### 5.7 Confirmando a exclusão

Antes de excluir, o aplicativo mostra o nome do item e **pede confirmação**. O foco começa em **Cancelar**, então um **Enter** distraído não apaga nada. Ao excluir uma **pasta**, a janela informa quantas conexões estão dentro dela.

![Confirmando a exclusão](img/05-confirmar-exclusao.png)

**Na imagem:**

1. **Cancelar**: não exclui nada (também vale **Esc**).
2. **Excluir**: remove o item e a senha salva dele.

### 5.8 Excluindo

Use o botão **Excluir** (lixeira) que aparece ao passar o mouse. O aplicativo pede confirmação; ao excluir uma **pasta**, tudo o que está dentro dela também é excluído (com o cofre aberto, as senhas dessas conexões são apagadas junto).

![Excluindo](img/05-excluido.png)

> **Atenção:** Excluir não pode ser desfeito. Para só reorganizar, mova o item em vez de excluí-lo.

## 6. Sessões, abas e painéis

Cada conexão aberta vira uma **aba** com um terminal completo. Você pode abrir várias ao mesmo tempo, dividir a tela e arrastar as abas para organizar o seu espaço de trabalho.

### 6.1 Abrindo uma sessão

Dê **dois cliques** numa conexão (ou clique em **Conectar** na linha). A sessão abre numa aba e o terminal já fica pronto para digitar. O aplicativo usa a senha do cofre e confere a identidade do servidor automaticamente.

![Abrindo uma sessão](img/06-sessao.png)

**Na imagem:**

1. A **aba** da sessão, com o nome da conexão.
2. O **terminal**: clique nele e digite; ele responde ao teclado como um terminal comum.

> **Dica:** Observe o usuário **deploy**: a conexão web-01 não tem usuário próprio, ele vem da pasta Produção (veja *Pastas que passam valores adiante*).

### 6.2 Várias sessões ao mesmo tempo

Cada conexão aberta ganha a sua própria aba. Clique numa aba para alternar entre elas. Os terminais continuam rodando em segundo plano.

![Várias sessões ao mesmo tempo](img/06-abas.png)

**Na imagem:**

1. Aba da primeira sessão.
2. Aba da segunda sessão (ativa).

### 6.3 Abrindo uma pasta inteira

Clique em **Abrir todas** (o botão ▶ numa pasta) para abrir **todas as conexões dela de uma vez**. Elas se distribuem numa **grade** de painéis do mesmo tamanho, ideal para acompanhar vários servidores lado a lado.

![Abrindo uma pasta inteira](img/06-pasta-em-grade.png)

**Na imagem:**

1. **Abrir todas** as conexões da pasta.
2. Cada painel tem a sua aba e o seu terminal.

### 6.4 Dividindo a tela

Arraste uma **aba** até a borda de um painel para **dividir** a tela: os dois terminais ficam lado a lado. Solte a aba sobre as abas de outro painel para juntá-las, e arraste a linha entre dois painéis para mudar o tamanho de cada um. Para fechar uma sessão, clique no **×** da aba.

![Dividindo a tela](img/06-dividida.png)

**Na imagem:**

1. Primeiro painel, com a sessão **web-01**.
2. Segundo painel, com a sessão **web-02**, lado a lado.

> **Dica:** A disposição das abas é guardada sozinha. Na próxima vez, o aplicativo oferece **reabrir a última sessão** (veja o capítulo *Reabrindo a última sessão*).

### 6.5 Duplicando uma sessão

Precisa de **dois terminais no mesmo servidor**? Clique em **Duplicar sessão** (o ícone de duas folhas, no canto do painel): abre uma **nova aba** para o mesmo host, com uma conexão SSH própria. Depois, arraste a aba para uma borda se quiser os dois lado a lado.

![Duplicando uma sessão](img/06-duplicar-sessao.png)

**Na imagem:**

1. A aba **original**.
2. A **cópia**: outra sessão no mesmo host.
3. **Duplicar sessão**.

### 6.6 Painéis flutuantes

Clique em **Destacar como painel flutuante** (o ícone de janela sobreposta) para soltar a **aba ativa** **por cima** da tela, como uma janela: arraste pelo cabeçalho para mover e pelas bordas para redimensionar. Para devolver, clique em **Encaixar na grade**. Os painéis flutuantes também são guardados e reabertos com o resto do layout.

![Painéis flutuantes](img/06-flutuante.png)

**Na imagem:**

1. O grupo **flutuando** sobre a tela.
2. **Encaixar na grade**: devolve o painel ao seu lugar.

> **Dica:** Também dá para segurar **Shift** e arrastar uma aba para fazê-la flutuar.

### 6.7 Arrastando uma conexão para a tela

Em vez de dar dois cliques, **arraste a conexão** da barra lateral e solte na área de sessões. Solte na **borda** de um painel para dividir a tela, no **centro** para abrir como nova aba desse painel, ou numa área vazia para abrir como primeira sessão. Arrastar uma **pasta** abre todas as conexões dela.

![Arrastando uma conexão para a tela](img/06-arrastar-conexao.png)

**Na imagem:**

1. Sessão que já estava aberta.
2. Conexão **solta na borda direita**: abriu num painel ao lado.

### 6.8 Terminal local: um shell deste computador

O botão **terminal** da barra lateral abre uma aba com um **shell deste computador**, sem SSH e sem conexão salva: **PowerShell** no Windows (**Terminal local**) e o seu **`$SHELL`** no Linux e no macOS (**Shell local**). Ele funciona como as outras abas: busca, copiar e colar, cores, renomear com **F2** e **log da sessão** (na pasta *Terminal local*, se o log estiver ligado nas Preferências).

![Terminal local: um shell deste computador](img/06-terminal-local.png)

**Na imagem:**

1. **Terminal local** (no Windows) ou **Shell local** (Linux e macOS).
2. A **aba**: não pertence a nenhuma conexão.

> **Atenção:** O shell local roda **com o seu usuário, neste computador**: o que você digitar ali vale de verdade. O aplicativo não executa nada sozinho: só abre o shell quando você clica.

> **Dica:** Sem túneis, reconexão automática, duplicar sessão nem arquivos remotos: esses recursos são das conexões SSH.

### 6.9 Barra lateral mínima

Para dar mais espaço ao terminal, clique no botão de **painel** no alto da barra lateral (ou use **Ctrl+Shift+E**). A barra vira uma **faixa só com ícones**: abrir a barra, conexões, nova conexão, terminal local, tema, preferências e ajuda. Os terminais abertos **se ajustam ao espaço novo** sem perder nada. A escolha fica **lembrada** na próxima vez que você abrir o aplicativo.

![Barra lateral mínima](img/06-barra-minima.png)

**Na imagem:**

1. A **faixa de ícones**. O primeiro botão abre a barra de volta (Ctrl+Shift+E) e o da **pasta** mostra a árvore de conexões por cima do terminal.

### 6.10 Ver as conexões com a barra mínima

Passe o mouse no ícone de **Conexões** (ou clique nele) para ver a árvore **por cima** do terminal, sem empurrá-lo. Dê dois cliques numa conexão para abri-la: a árvore se recolhe sozinha. Ela também some quando o mouse sai dela ou com **Esc**. Para fixar a barra aberta de novo, use o botão de painel da própria árvore.

![Ver as conexões com a barra mínima](img/06-barra-minima-arvore.png)

**Na imagem:**

1. A **árvore** aparece por cima; o terminal continua do mesmo tamanho.

> **Dica:** **Ctrl+Shift+L** (ir para a busca) também reabre a barra, para que o campo de busca esteja visível.

### 6.11 Menu da aba: renomear, duplicar e fechar

Clique com o **botão direito** numa aba para abrir o menu. **Renomear** dá um nome seu à aba (por exemplo, “logs do deploy”). O nome escolhido é guardado junto com o layout (veja o passo seguinte). **Duplicar** abre outra sessão no mesmo host e **Fechar** encerra a aba.

![Menu da aba: renomear, duplicar e fechar](img/06-menu-da-aba.png)

**Na imagem:**

1. **Renomear** a aba.
2. **Duplicar**: outra sessão no mesmo host.
3. **Fechar** a aba.

### 6.12 Renomear a aba no próprio título

**Renomear** (no menu), o **duplo clique** no título da aba e a tecla **F2** (na aba ativa) editam o nome **ali mesmo**, no título: **Enter** confirma, **Esc** cancela e clicar fora também confirma. Deixe em branco para **voltar ao nome da conexão**.

![Renomear a aba no próprio título](img/06-renomear-aba.png)

**Na imagem:**

1. O nome é digitado no título. **Enter** confirma, **Esc** cancela.

> **Dica:** O **F2** só renomeia a aba quando o foco está no terminal ou nas abas; na **árvore** de conexões e nas **listas de arquivos** o F2 continua renomeando o item, e num programa de tela cheia (mc, htop…) ele segue para o programa.

### 6.13 Confirmação ao fechar uma sessão ativa

Fechar uma aba com a sessão **conectada** encerra o que estiver rodando nela, então o aplicativo pergunta antes. Marque **Não perguntar novamente** se preferir fechar direto (como nas abas de um navegador). Abas de sessões já **encerradas** ou **caídas** fecham sem perguntar. Você também pode fechar uma aba com o **botão do meio** do mouse (a roda) sobre o título; vale a mesma confirmação.

![Confirmação ao fechar uma sessão ativa](img/06-confirmar-fechar.png)

**Na imagem:**

1. **Não perguntar novamente**: fecha as próximas direto.
2. Confirma e encerra a sessão.

> **Dica:** Marcou a opção e quer o aviso de volta? Abra **Preferências** e ligue **Perguntar antes de fechar uma sessão ativa** (veja *Tema, cores do terminal e preferências*).

### 6.14 Buscando no terminal

Aperte **Ctrl+Shift+F** com o terminal em foco para abrir a **busca** no canto da tela. Os resultados ficam destacados no texto e a barra mostra **qual deles** você está vendo e **quantos** existem. **Enter** vai para o próximo, **Shift+Enter** para o anterior e **Esc** fecha a busca e devolve o foco ao terminal. Os botões **Aa** e **.*** diferenciam maiúsculas de minúsculas e ativam expressões regulares.

![Buscando no terminal](img/06-busca.png)

**Na imagem:**

1. O que você procura.
2. Resultado atual e total.
3. Expressão regular.

> **Dica:** A busca percorre o que já saiu na tela e no histórico do terminal da **aba ativa**. Para outra aba, mude de aba e aperte o atalho de novo.

### 6.15 Menu do terminal: copiar e colar

Clique com o **botão direito** no terminal para abrir o menu: **Copiar** (ativo quando há texto selecionado), **Colar**, **Selecionar tudo**, **Buscar**, **Duplicar sessão** e **Fechar aba**. No teclado, **Ctrl+Shift+C** copia e **Ctrl+Shift+V** cola, e **Ctrl+C** continua sendo o interrupt do programa que está rodando.

![Menu do terminal: copiar e colar](img/06-menu-terminal.png)

**Na imagem:**

1. **Copiar** a seleção (dê dois cliques numa palavra para selecioná-la).
2. **Colar** o que está na área de transferência.

> **Dica:** Prefere **selecionar para copiar** e **botão direito para colar** (como no mRemoteNG/PuTTY ou no Windows Terminal)? Mude em **Preferências > Terminal > Mouse no terminal**; **Shift + botão direito** sempre abre este menu.

> **Dica:** Fora de campos de texto e do terminal, o clique direito **não abre nada** onde o aplicativo não tem uma ação a oferecer: não aparece o menu do navegador (Voltar, Atualizar, Imprimir…).

### 6.16 Janela separada (experimental)

Para levar uma sessão **para fora da janela principal** (por exemplo, para **outro monitor**), clique em **Abrir em janela separada** (o ícone de seta para fora, no canto do painel). A **aba ativa** vira uma **janela do sistema** (as outras abas ficam onde estão), com o mesmo terminal e os mesmos botões. As sessões **continuam conectadas**: elas não são reabertas. Para trazer de volta, clique em **Devolver à janela principal** ou simplesmente **feche a janela**.

![Janela separada (experimental)](img/06-janela-separada.png)

**Na imagem:**

1. **Devolver à janela principal** (fechar a janela faz o mesmo).
2. A aba e a sessão vieram junto, ainda conectadas.

> **Atenção:** É um recurso **experimental**. As janelas separadas **não são reabertas** ao reiniciar o aplicativo (as sessões voltam, como sempre, pela opção *Reabrir*, na janela principal), e **caixas de diálogo** (confirmações, preferências…) abrem na janela principal.

> **Dica:** Quer só destacar um painel **dentro** da janela? Use **Destacar como painel flutuante**: ele fica por cima da tela, mas **não sai** da janela principal.

## 7. Quedas e reconexão

Redes falham e servidores reiniciam. Quando uma sessão cai, o aplicativo avisa o motivo e oferece reconectar, **sem perder o histórico** da tela. Para conexões importantes, ele pode reconectar sozinho.

### 7.1 Quando a conexão cai

Se a rede cair ou o servidor reiniciar, uma **faixa** aparece sobre o terminal com o motivo. O que já estava na tela continua visível. Clique em **Reconectar** (ou aperte **Enter** no terminal) para tentar de novo.

![Quando a conexão cai](img/07-faixa-queda.png)

**Na imagem:**

1. O **motivo** da queda.
2. **Reconectar** agora.
3. Fecha a aba.

### 7.2 Reconectado

Ao reconectar, a nova sessão abre **na mesma aba**, logo abaixo do histórico, com o aviso **[reconectado]** em verde. A faixa some.

![Reconectado](img/07-reconectado.png)

**Na imagem:**

1. O histórico anterior permanece; a nova sessão começa depois do aviso.

### 7.3 Quando o servidor ainda não voltou

Se o servidor continuar fora do ar, a tentativa falha e a faixa mostra o motivo (aqui, *Connection refused*). Você pode tentar de novo quantas vezes quiser.

![Quando o servidor ainda não voltou](img/07-ainda-fora.png)

**Na imagem:**

1. O erro da última tentativa.

### 7.4 Reconexão automática

Conexões com **Reconectar automaticamente se a conexão cair** tentam sozinhas, esperando cada vez mais entre as tentativas (1, 2, 4, 8, 15 e 30 segundos, no máximo 6 tentativas). A faixa mostra a **contagem regressiva**. Clique em **Agora** para não esperar, ou em **Cancelar** para parar.

![Reconexão automática](img/07-automatica.png)

**Na imagem:**

1. Tempo até a próxima tentativa e o número da tentativa.
2. Tenta **agora**, sem esperar.
3. **Cancela** as tentativas automáticas.

> **Dica:** Ative a opção por conexão no diálogo **Editar**, ou deixe a **pasta** definir para todas as conexões dela.

> **Atenção:** Só **quedas de rede** são repetidas sozinhas. Se você digitou `exit`, se a senha foi recusada ou se a chave do servidor mudou, o aplicativo **não** tenta de novo.

### 7.5 Quando você encerra a sessão

Se você digita `exit` (ou o servidor encerra a sessão), a faixa mostra **Sessão encerrada** com o código de saída. Isso **não** é uma queda: o aplicativo não reconecta sozinho. Aperte **Enter** ou clique em **Reconectar** para abrir de novo.

![Quando você encerra a sessão](img/07-encerrada.png)

**Na imagem:**

1. Sessão encerrada, com o código de saída.
2. Abre uma nova sessão na mesma aba.

## 8. Reabrindo a última sessão

O aplicativo **lembra quais terminais estavam abertos** e como estavam organizados. Na próxima vez que você o abrir, basta um clique para voltar ao ponto onde parou, mesmo depois de um fechamento inesperado.

### 8.1 A faixa de reabertura

Ao abrir o aplicativo (e desbloquear o cofre), uma faixa azul informa **quantos terminais estavam abertos** da última vez. Nada é reaberto sozinho: a escolha é sua.

![A faixa de reabertura](img/08-faixa.png)

**Na imagem:**

1. **Reabrir**: volta às mesmas abas e painéis e reconecta cada sessão.
2. **Descartar**: começa do zero e esquece a disposição anterior.

> **Dica:** Se você abrir uma conexão sem escolher, a disposição antiga continua guardada até você decidir.

### 8.2 Sessões reabertas

As abas voltam para o mesmo lugar e cada sessão **reconecta**. A barra de estado mostra quantas foram reabertas. Se uma conexão tiver sido **excluída** nesse meio-tempo, ela é omitida e o aviso informa quantas.

![Sessões reabertas](img/08-reaberto.png)

**Na imagem:**

1. As abas voltam como estavam.
2. Cada sessão é reconectada.

## 9. Pastas que passam valores adiante

Quando muitas conexões compartilham o mesmo usuário, a mesma senha ou a mesma porta, não precisa repetir tudo em cada uma. Defina **uma vez na pasta** e as conexões de dentro **herdam**. Se algum dia o valor mudar, você corrige num lugar só.

### 9.1 Definindo os padrões de uma pasta

Edite a pasta e use a seção **Padrões da pasta**. Marque o que a pasta deve definir: **usuário**, **porta**, **autenticação**, **jump host** e **reconexão automática**. O que ficar desmarcado não é definido pela pasta.

![Definindo os padrões de uma pasta](img/09-padroes-da-pasta.png)

**Na imagem:**

1. Usuário padrão: **deploy**.
2. Autenticação padrão: **senha**. A senha fica no cofre, não no arquivo de configuração.
3. Reconexão automática ligada para as conexões da pasta.

### 9.2 Herdando na conexão

Na conexão, cada campo tem **Herdar da pasta**. Quando marcado, o mesmo campo fica **desabilitado** e mostra o **valor da pasta** (a senha nunca é exibida); passe o mouse sobre o campo para ver **de qual pasta** vem. Aqui, **web-01** não tem usuário nem senha próprios: usa os da pasta *Produção*.

![Herdando na conexão](img/09-heranca-na-conexao.png)

**Na imagem:**

1. **Herdar da pasta** marcado para o usuário.
2. O valor da pasta (**deploy**), desabilitado.
3. A senha também vem da pasta (não é mostrada).

> **Dica:** Cada campo herda **separadamente**: dá para herdar a senha da pasta e ter uma porta própria, por exemplo.

### 9.3 Prefixo e sufixo do host na pasta

Quando muitos servidores de uma pasta compartilham o começo (ou o fim) do endereço, defina o **prefixo** e/ou o **sufixo do host** na pasta, por exemplo `10.20.0.` e `.corp`. As conexões da pasta guardam só a **parte que muda**: com o prefixo `10.20.0.`, a conexão `21` conecta em `10.20.0.21`.

![Prefixo e sufixo do host na pasta](img/09-prefixo.png)

**Na imagem:**

1. **Prefixo**: o começo do endereço.
2. **Sufixo**: o fim do endereço.

> **Dica:** Pastas de dentro podem definir o seu: vale o prefixo (e o sufixo) da pasta **mais próxima** que o define.

### 9.4 A conexão completa o host pela pasta

Numa conexão nova **dentro dessa pasta**, a opção **Completar o host com o prefixo/sufixo da pasta** já vem marcada: o campo **Host** mostra o prefixo e o sufixo ao redor e você digita só o meio. Abaixo, o aplicativo mostra o endereço completo em que vai **conectar**. Desmarque a opção para digitar um endereço inteiro, de outra rede.

![A conexão completa o host pela pasta](img/09-host-completo.png)

**Na imagem:**

1. Só o meio é digitado; o resto vem da pasta.
2. Desmarque para usar um endereço completo.

> **Atenção:** Conexões que já existiam **não mudam sozinhas**: marque a opção na conexão e deixe no campo Host só a parte final.

### 9.5 Conferindo com o botão Testar

O botão **Testar** usa exatamente os valores efetivos (os herdados incluídos) e só confere se a **autenticação** funciona, sem executar nenhum comando no servidor.

![Conferindo com o botão Testar](img/09-teste-ok.png)

**Na imagem:**

1. Resultado do teste: **autenticação OK**.

### 9.6 Qual valor vale?

Para cada campo marcado como herdado, vale o valor da **pasta mais próxima** que o define, subindo a partir da pasta onde a conexão está:

1. Se a pasta da conexão define o campo, vale esse valor.
2. Se não define, o aplicativo olha a pasta de cima, e assim por diante.
3. Se **nenhuma** pasta define, vale o valor da própria conexão.

Ao **mover** uma conexão para outra pasta, ela passa a herdar os valores da pasta nova.

> **Atenção:** Se você marca **Herdar da pasta** mas nenhuma pasta define aquele campo, o aplicativo avisa que vale o valor da conexão. O usuário, por exemplo, volta a ser obrigatório.

> **Dica:** Um **jump host** herdado nunca aponta para a própria conexão: o bastião dentro da pasta conecta direto, sem passar por si mesmo.

## 10. Servidores atrás de um bastião (jump host)

Alguns servidores só podem ser alcançados passando por outro, o **bastião** (ou *jump host*). O aplicativo faz esse caminho sozinho: você escolhe o bastião e abre a sessão como qualquer outra.

### 10.1 Escolhendo o bastião

No diálogo da conexão, em **Jump host**, escolha **outra conexão já cadastrada** para ser o caminho. O endereço do servidor final (aqui, `10.60.0.4`) é resolvido **a partir do bastião**, então pode ser um endereço que só existe na rede interna.

![Escolhendo o bastião](img/10-escolher.png)

**Na imagem:**

1. A conexão **bastiao** será o caminho até o servidor.

> **Dica:** Também dá para **encadear** vários saltos (o bastião pode ter o seu próprio jump host) e definir o jump host **na pasta**, para que todas as conexões dela passem por ele (capítulo anterior).

### 10.2 Como funciona, e o que é verificado

Ao abrir a sessão, o aplicativo conecta ao bastião, autentica nele e, por dentro dessa conexão, conecta ao servidor final. Cada salto usa as **próprias credenciais**.

A **identidade de cada servidor é conferida separadamente**: se a chave de qualquer um dos saltos for desconhecida ou tiver mudado, a conexão é interrompida **antes** de qualquer senha ser enviada àquele servidor.

> **Atenção:** Se o bastião cair, as sessões que passam por ele também caem. Com **reconexão automática**, o aplicativo refaz o caminho inteiro.

> **Atenção:** O aplicativo detecta ciclos (A passa por B, que passa por A) e limita a cadeia a 8 saltos, avisando em vez de ficar tentando.

## 11. Importando do mRemoteNG

Se você vem do mRemoteNG, não precisa recadastrar nada: exporte as conexões de lá e importe aqui. O aplicativo traz **pastas, endereços, usuários e senhas** e entende a herança de pastas do mRemoteNG.

### 11.1 Escolha o arquivo e informe a senha mestra

Clique em **Importar** (a seta para cima) e escolha o arquivo exportado pelo mRemoteNG (`.xml`). Se o arquivo usa uma **senha mestra própria**, digite-a; se usa a senha padrão do mRemoteNG, deixe em branco e clique em **Continuar**.

![Escolha o arquivo e informe a senha mestra](img/11-senha-mestra.png)

**Na imagem:**

1. Senha mestra **do arquivo do mRemoteNG** (em branco = senha padrão).

> **Dica:** Não confunda com a senha mestra **deste** aplicativo (o cofre). Esta é só para ler o arquivo do mRemoteNG.

### 11.2 Senha do arquivo incorreta

Se a senha não abrir o arquivo, o aplicativo avisa na mesma janela e você pode tentar de novo. **Nada é importado** até você confirmar a prévia.

![Senha do arquivo incorreta](img/11-senha-errada.png)

**Na imagem:**

1. Aviso de senha incorreta.

### 11.3 A prévia da importação

Antes de gravar, o aplicativo mostra **o que vai acontecer**: quantas conexões e pastas são novas, quantas já existem e quantas senhas irão para o cofre. Você escolhe o modo:

![A prévia da importação](img/11-previa.png)

**Na imagem:**

1. **Modo**: *Só adicionar o novo* (seguro) ou *Adicionar e atualizar*.
2. **Resumo** do que será feito.
3. Confirma e grava.

> **Dica:** **Só adicionar o novo** não mexe em nada que já existe aqui. **Adicionar e atualizar** também corrige nome, endereço, porta, usuário e herança dos itens que já existem, mantendo o que só existe neste aplicativo (chave, agente, jump host, reconexão automática).

### 11.4 Importado

As pastas e conexões aparecem na árvore, e a barra de estado resume o resultado. As senhas foram guardadas no cofre e nenhuma conexão de outro tipo (RDP, VNC…) é trazida: este aplicativo é só para SSH.

![Importado](img/11-resultado.png)

**Na imagem:**

1. A pasta importada, com as conexões de dentro.

### 11.5 Importar de novo é seguro

Os itens do mRemoteNG têm identificadores estáveis, então **importar o mesmo arquivo outra vez não duplica nada**: o aplicativo reconhece o que já existe. Se houver novidades no arquivo, só elas entram.

![Importar de novo é seguro](img/11-reimportar.png)

**Na imagem:**

1. Nada novo: o botão **Importar** fica desabilitado.

## 12. Testes de conexão e segurança

O aplicativo foi pensado para **não enviar nada a um servidor que você não reconhece**. Este capítulo mostra como testar uma conexão sem abrir sessão e o que acontece quando a identidade de um servidor não confere.

### 12.1 Testar sem abrir sessão

O botão **Testar** (o ícone de ✓ na linha) conecta, autentica e **desconecta**. Ele **nunca abre um terminal nem executa comandos** no servidor. Serve para conferir se o endereço, o usuário e a senha estão certos.

![Testar sem abrir sessão](img/12-teste-ok.png)

**Na imagem:**

1. Resultado: **autenticação OK**.

### 12.2 Quando a senha é recusada

Se o servidor recusar as credenciais, o resultado aparece em vermelho. Abra **Editar** na conexão e confira o usuário e a senha. O aplicativo **não repete** a tentativa sozinho, para não bloquear a sua conta por excesso de erros.

![Quando a senha é recusada](img/12-teste-recusado.png)

**Na imagem:**

1. Autenticação recusada.

### 12.3 Confiando num servidor novo

Na **primeira vez** que você conecta a um servidor, o aplicativo mostra a **impressão digital** (*fingerprint*) da chave dele e pergunta se você confia. Compare com a que o administrador do servidor informou e responda **Sim** só se forem iguais. A partir daí, o aplicativo memoriza e confere a cada conexão.

Se a chave de um servidor **mudar** depois, a conexão é **interrompida antes de enviar qualquer senha** e uma mensagem de **ALERTA** explica o que aconteceu.

![Confiando num servidor novo](img/12-host-novo.png)

**Na imagem:**

1. A **impressão digital** (*fingerprint*) da chave do servidor. Compare com a que o administrador informou.
2. Só confie se a impressão digital conferir.

> **Atenção:** Um alerta de chave alterada pode indicar que alguém está se passando pelo servidor. **Não insista**: confirme com o administrador se o servidor foi reinstalado antes de continuar.

> **Dica:** Em conexões com jump host, a identidade de **cada salto** é conferida separadamente.

### 12.4 Onde ficam os seus dados

Tudo fica **no seu computador**, na pasta de configuração do aplicativo:

- **Linux:** `~/.config/ssh-remote/`
- **macOS:** `~/Library/Application Support/ssh-remote/`
- **Windows:** `%APPDATA%\ssh-remote\`

| Arquivo | O que guarda |
|---|---|
| `connections.json` | a árvore de pastas e conexões (**sem senhas**) |
| `vault.json` | as senhas, **criptografadas** pela senha mestra |
| `known_hosts.json` | os servidores em que você já confiou |
| `workspace.json` | as abas abertas da última sessão |

Para fazer **backup**, copie essa pasta. Para recomeçar do zero, feche o aplicativo e apague-a.

## 13. Dúvidas frequentes

Respostas rápidas para as situações mais comuns.

### 13.1 Esqueci a senha mestra do cofre

Ela **não pode ser recuperada**: é isso que protege as suas senhas. Feche o aplicativo, apague o arquivo `vault.json` (veja *Onde ficam os seus dados*) e crie um cofre novo. As conexões continuam na árvore, mas você precisará informar as senhas de novo.

### 13.2 A conexão tem uma marca “v1” e não abre

A marca indica **SSH-1**, um protocolo antigo que foi removido dos servidores modernos e que este aplicativo **não suporta**. Edite a conexão e use **SSH-2**; se o servidor só aceita SSH-1, ele precisa ser atualizado.

### 13.3 “Cofre bloqueado” ao abrir uma conexão

Conexões que usam senha precisam do cofre **aberto**. Clique no indicador **Bloqueado** no topo da barra lateral (ou abra a conexão de novo) e informe a senha mestra. Conexões por chave ou agente funcionam mesmo com o cofre bloqueado.

### 13.4 Apareceu um alerta de chave de host alterada

A conexão foi interrompida de propósito, antes de enviar qualquer senha. Pode ser um servidor reinstalado, mas também alguém se passando por ele. **Confirme com o administrador** antes de continuar.

### 13.5 A sessão caiu e não reconectou sozinha

A reconexão automática precisa estar **ligada** na conexão (ou na pasta) e só vale para **quedas de rede**. Não acontece se você digitou `exit`, se a senha foi recusada ou se a chave do servidor mudou. Nesses casos, use o botão **Reconectar** ou **Enter** no terminal.

### 13.6 Reabri o aplicativo e as abas não voltaram

A faixa de reabertura aparece **depois de desbloquear o cofre**. Se você a ignorou, a disposição antiga continua guardada até você escolher **Reabrir** ou **Descartar**. Conexões excluídas nesse meio-tempo são omitidas.

### 13.7 Posso usar a mesma senha em várias conexões?

Sim, e sem repetir: defina o usuário e a senha **na pasta** e marque **Herdar da pasta** nas conexões (capítulo *Pastas que passam valores adiante*).

### 13.8 O servidor pede um código de verificação (2FA)

Use a autenticação **Interativa** na conexão (capítulo *Servidores com código de verificação*). O aplicativo mostra as perguntas do servidor e envia as suas respostas; a senha guardada, se houver, responde sozinha ao pedido de senha.

### 13.9 Já uso o OpenSSH: posso trazer meus hosts?

Sim. O botão **Importar do ~/.ssh/config** lê o arquivo (incluindo `Include`, `Host *` e `ProxyJump`) e cria as conexões numa pasta. Veja o capítulo *Importando do ~/.ssh/config*.

### 13.10 Como faço backup ou levo as conexões para outro computador?

Use **Exportar conexões** e depois **Importar** no outro computador (capítulo *Exportar e importar as suas conexões*). As **senhas não vão** no arquivo: informe-as de novo depois de importar.

### 13.11 Como rodo o mesmo comando em vários servidores?

Use a **transmissão de digitação** (**Ctrl+Shift+B**): marque as sessões e o que você digitar vai para todas. Veja o capítulo *Digitar em várias sessões ao mesmo tempo*.

### 13.12 Como guardo comandos que uso sempre?

Crie **snippets** (**Ctrl+Shift+P**): comandos salvos que você envia à sessão ativa com dois toques, executando ou só colando no prompt. Veja o capítulo *Snippets: comandos salvos*.

### 13.13 Dá para rodar comandos sozinho quando conecto?

Dá: o **script de inicialização** da conexão (ou da pasta, herdado) digita as linhas na sessão quando o terminal inicia e a cada reconexão. Veja o capítulo *Script de inicialização do terminal*.

### 13.14 As sessões ficam gravadas? Onde estão os logs?

Sim, por padrão cada sessão é gravada em um arquivo de log **neste computador** (aparece o selo **REC** no terminal). Clique no selo para abrir a pasta. Dá para desligar, trocar o formato e a pasta em **Preferências > Logs das sessões**, e cada conexão pode escolher o contrário. Veja o capítulo *Logs das sessões*.

### 13.15 Como envio ou baixo arquivos?

Clique com o botão direito na conexão e escolha **Abrir arquivos (SFTP)**. O painel lista as pastas do servidor e deixa **enviar**, **baixar**, **criar pasta**, **renomear** e **apagar** (sempre com confirmação). Veja o capítulo *Arquivos (SFTP)*.

### 13.16 Não consigo copiar o texto no sbx claude (ou no vim, tmux, htop)

Programas de tela cheia **capturam o mouse**: arrastar passa a ser dele, e o terminal não seleciona. Segure **Shift** enquanto arrasta, ou ligue **Preferências > Terminal > Sempre selecionar com o mouse** (também por conexão). A cópia **feita pelo próprio programa** (o realce do sbx claude, o `"+y` do vim, o tmux) usa a sequência **OSC 52** e funciona com **Permitir que programas copiem para a área de transferência** ligado.

### 13.17 Dá para copiar arquivos de um servidor para outro?

Dá. Abra os arquivos (botão direito na conexão, **Abrir arquivos (SFTP)**), troque a visão para **Dois painéis** no topo do painel, escolha um servidor em cada lado e copie com **F5** ou arrastando. Também copia **pastas inteiras** e entre **este computador** e os servidores. Veja o capítulo *Arquivos em dois painéis*.

### 13.18 Posso levar uma sessão para outro monitor?

Sim (recurso experimental): **Abrir em janela separada**, no canto do painel, transforma a **aba ativa** numa janela do sistema que você move para onde quiser (as outras abas ficam onde estão). A sessão continua conectada e fechar a janela a traz de volta. Conexões novas sempre abrem na janela principal. Veja o capítulo *Sessões, abas e painéis*.

### 13.19 Como completo um comando que já usei, em qualquer conexão?

Digite o começo e aperte **Ctrl+Espaço**: a lista mostra os comandos lembrados de **todas as conexões** (cada um uma vez, com o total de usos). **Enter**, **Tab** ou **→** completam sem executar; **Ctrl+Espaço de novo** alterna entre **mais recentes** e **mais usados**. Veja o capítulo *Assistente de comandos*.

### 13.20 Como apago, fixo ou reaproveito os comandos que o aplicativo lembrou?

Em **Preferências > Assistente de comandos > Gerenciar comandos…**: busque, **fixe** (o comando aparece primeiro nas sugestões), adicione, edite, copie para outra conexão, crie um **snippet** ou remova. Veja o capítulo *Assistente de comandos*.

### 13.21 Como acesso um banco de dados ou painel que só o servidor enxerga?

Crie um **túnel** na aba **Túneis** da conexão: uma **porta local** vira o **host:porta** que o servidor enxerga (ou um proxy **SOCKS5**). Escuta só em **127.0.0.1** e fecha com a sessão. Veja o capítulo *Túneis*.

### 13.22 Como deixo as conexões iguais em dois computadores?

Em **Preferências > Sincronização**, escolha uma **pasta compartilhada** (Dropbox, OneDrive, Syncthing…) e uma **senha de sincronização**, a mesma nos dois computadores. O aplicativo grava ali um arquivo **cifrado** com as conexões e as senhas. Veja o capítulo *Sincronizar entre computadores*.

### 13.23 Posso usar outros temas além de claro e escuro? E importar um tema?

Sim. Em **Preferências > Aparência**, escolha entre os temas prontos (Dracula, Nord, Solarized…), o **Personalizado** (você escolhe as cores) ou **Importe** um arquivo de tema (formato do SSH Remote, Windows Terminal, Base16 ou iTerm2). Um tema é só um arquivo de cores: nada é executado. Veja o capítulo *Temas da interface*.

### 13.24 Como destaco o ambiente de produção para não me confundir?

Dê uma **cor** à pasta ou conexão (faixa na árvore, bolinha e faixa na aba) e, se quiser, um **esquema de cores do terminal só para ela**: na aba **Terminal** do cadastro, em *Esquema de cores do terminal* (a pasta também tem o campo e as conexões de dentro herdam). Veja o capítulo *Tema, cores do terminal e preferências*.

### 13.25 Como renomeio uma aba?

Dê **dois cliques** no título da aba (ou aperte **F2** na aba ativa, ou use **Renomear** no menu do botão direito): o nome vira um campo ali mesmo. **Enter** confirma, **Esc** cancela e em branco volta ao nome da conexão. Veja o capítulo *Sessões, abas e painéis*.

### 13.26 O aplicativo lembra o que eu digito? E as senhas?

Lembra **os comandos que deram certo** (para sugerir e repetir; os que mostram erro, como *command not found*, ficam de fora), só **neste computador**, e nunca grava **senhas**: o que se digita depois de um pedido de senha, comandos com tokens ou senhas e linhas que começam com espaço ficam de fora. Dá para desligar, guardar só na memória ou apagar tudo em **Preferências > Assistente de comandos**. Veja o capítulo *Lembrar e sugerir comandos*.

### 13.27 Atalhos e gestos úteis

| Quero… | Faça |
|---|---|
| Abrir o manual | **F1** (ou o botão **?** da barra de ferramentas) |
| Abrir uma conexão | **Dois cliques** no nome |
| Abrir todas as de uma pasta | Botão **▶** na pasta |
| Conectar a um endereço na hora | Digite `usuario@host:porta` na busca e aperte **Enter** |
| Reconectar uma sessão encerrada ou caída | **Enter** no terminal |
| Dividir a tela | Arraste uma **aba** (ou uma **conexão** da barra lateral) para a borda de um painel |
| Ver as ações de uma conexão ou pasta | **Botão direito** no item |
| Marcar uma conexão ou pasta com uma cor | **Botão direito** > **Cor** (ou o campo **Cor** em **Editar**) |
| Mais um terminal no mesmo servidor | **Duplicar sessão** no canto do painel, ou **Duplicar** na conexão |
| Alternar entre tema claro e escuro | Botão do **sol/lua** na barra de ferramentas (ou **Preferências** > **Tema** > **Sistema**) |
| Mudar as cores ou a fonte do terminal | **Preferências** (a engrenagem) |
| Renomear, duplicar ou fechar uma aba | **Botão direito** na aba |
| Fechar uma aba rapidamente | **Botão do meio** do mouse no título da aba |
| Soltar um painel sobre a tela | **Destacar como painel flutuante** no canto do painel |
| Mover conexões entre pastas | **Arraste** e solte na pasta |
| Ver o que vale numa conexão que herda | **Editar** na conexão |

### 13.28 Atalhos de teclado

Os atalhos do aplicativo usam **Ctrl+Shift+…** para **não tomar** as teclas que os programas de terminal usam (Ctrl+C, Ctrl+D, Ctrl+W, Ctrl+F…).

| Atalho | O que faz |
|---|---|
| **Ctrl+Shift+F** | Buscar no terminal |
| **Ctrl+Shift+D** | Duplicar a sessão |
| **Ctrl+Shift+W** | Fechar a aba |
| **Ctrl+Tab** | Próxima aba |
| **Ctrl+Shift+Tab** | Aba anterior |
| **Ctrl+Shift+L** | Ir para a busca da barra lateral |
| **Ctrl+Shift+E** | Barra lateral mínima ou aberta |
| **Ctrl+Shift+N** | Nova conexão |
| **Ctrl+Shift+P** | Snippets (comandos salvos) |
| **Ctrl+Shift+B** | Transmitir a digitação para várias sessões |
| **Ctrl+,** | Preferências |
| **Ctrl+Shift+C** | Copiar a seleção do terminal (Ctrl+C continua sendo o interrupt) |
| **Ctrl+Shift+V** | Colar no terminal |
| **F1** | Abrir o manual |

Com uma caixa de diálogo aberta, os atalhos ficam desativados.

### 13.29 O que este aplicativo ainda não faz

Hoje ele **não** faz transferência de arquivos (SFTP) nem redirecionamento de portas. Também não abre RDP ou VNC: é só SSH.

## 14. Ajuda e manual dentro do aplicativo

Este manual também está **dentro do aplicativo**, sempre à mão e **sem precisar de internet**. Ele acompanha a versão que você está usando: o que você lê aqui é o que o aplicativo faz.

### 14.1 O menu Ajuda

Clique no botão **?**, no canto direito da barra de ferramentas (ou aperte **F1**). O menu abre o manual, as dúvidas frequentes e a tela **Sobre**, com a versão do aplicativo.

![O menu Ajuda](img/14-menu.png)

**Na imagem:**

1. Botão **Ajuda** (atalho **F1**).
2. Abre o **manual completo**.
3. Vai direto às **dúvidas frequentes**.
4. Mostra a **versão** do aplicativo.

### 14.2 O manual no aplicativo

O manual abre **sobre a área de sessões**, sem fechar nada: os seus terminais continuam rodando por baixo. À esquerda ficam os **capítulos**; à direita, o texto com as mesmas imagens e legendas deste manual. Use **← →** no fim da página para ir ao capítulo anterior ou ao próximo.

![O manual no aplicativo](img/14-visualizador.png)

**Na imagem:**

1. Lista de **capítulos**: clique para ir a um deles.
2. **Busca** em todo o manual.
3. **Fecha** o manual (ou aperte **Esc**).
4. O texto do capítulo escolhido.

> **Dica:** Clique numa **imagem** para ampliá-la; clique de novo (ou aperte **Esc**) para voltar.

### 14.3 Buscando no manual

Digite uma palavra e a lista mostra **os trechos do manual** que a contêm, com um resumo de cada um. A busca ignora maiúsculas e **acentos** (`reconexao` acha *reconexão*) e, com várias palavras, mostra só o que contém **todas**. Clique num resultado para ir direto ao ponto.

![Buscando no manual](img/14-busca.png)

**Na imagem:**

1. Termo digitado.
2. Cada resultado mostra o **passo** e um trecho do texto.

### 14.4 Ajuda no lugar certo

Algumas telas têm um link de ajuda que abre o manual **já no capítulo certo**: **Como funciona?** na importação e **Saiba mais** nos padrões de uma pasta.

![Ajuda no lugar certo](img/14-contextual.png)

**Na imagem:**

1. O manual abriu direto no capítulo sobre importação.

### 14.5 Sobre o aplicativo

A tela **Sobre** mostra a **versão** do aplicativo e a versão para a qual este manual foi gerado. Informe a versão ao pedir suporte.

![Sobre o aplicativo](img/14-sobre.png)

**Na imagem:**

1. Versão do aplicativo.

## 15. Tema, cores do terminal e preferências

Deixe o aplicativo com a sua cara: **tema da interface** (claro ou escuro), **esquema e fonte do terminal** (independentes do tema) e o aviso ao fechar sessões. As mudanças valem **na hora**, inclusive para as sessões abertas, e ficam guardadas para a próxima vez.

### 15.1 Alternando entre tema claro e escuro

O botão **Alternar tema** (o sol ou a lua, na barra de ferramentas) troca o **tema da interface** entre **escuro** e **claro** com um clique. O terminal só acompanha se o esquema estiver em **Automático**; um esquema fixo (Nord, Dracula…) continua independente.

![Alternando entre tema claro e escuro](img/15-tema-claro.png)

**Na imagem:**

1. **Alternar tema**: claro ⇄ escuro.
2. O terminal já usa o esquema claro.

### 15.2 A janela de Preferências

Clique em **Preferências** (a engrenagem) para ajustar o aplicativo. As opções ficam em **abas** na lateral: **Aparência**, **Terminal**, **Assistente de comandos**, **Logs das sessões** e **Segurança**. Não há botão de salvar: cada mudança vale **imediatamente** e é gravada sozinha.

![A janela de Preferências](img/15-preferencias.png)

**Na imagem:**

1. **Tema da interface**: SSH Remote, Dracula, Nord… ou **Sistema** (acompanha o computador). Veja o capítulo *Temas*.
2. **Esquema de cores** do terminal (independente do tema).
3. **Família** e tamanho da fonte do terminal.
4. As **abas** das Preferências: Terminal (mouse e aviso ao fechar), Assistente, Logs e **Segurança** (senha mestra).

> **Dica:** Escolheu **Não perguntar novamente** ao fechar uma aba e mudou de ideia? O aviso volta na aba **Terminal** (opção *Perguntar antes de fechar uma sessão ativa*).

### 15.3 Esquemas de cores do terminal

Há **dez esquemas** prontos: SSH Remote (escuro e claro), Dracula, Nord, Gruvbox, One Dark, Monokai, Solarized (escuro e claro) e GitHub (claro). A **amostra** mostra texto, cores do `ls` e seleção. **Automático** segue o tema da interface; um esquema fixo vale em qualquer tema. A **família da fonte** (JetBrains Mono, Fira Code, Cascadia Code…) também é configurável.

![Esquemas de cores do terminal](img/15-esquemas.png)

**Na imagem:**

1. Esquema escolhido: **Dracula**.
2. **Família da fonte** do terminal.
3. **Amostra** do esquema e da fonte.

### 15.4 Valendo na sessão aberta

Ao fechar as Preferências, o terminal que já estava aberto aparece com o esquema e a fonte novos, **sem reconectar**. Sessões abertas depois também usam a sua escolha.

![Valendo na sessão aberta](img/15-aplicado.png)

**Na imagem:**

1. O terminal **já está** com o esquema e a fonte novos.
2. As conexões e suas cores continuam como estavam.

> **Dica:** Quer que a interface acompanhe o computador? Em **Tema da interface**, escolha **Sistema**. O esquema do terminal só acompanha se estiver em **Automático**.

### 15.5 Um esquema só para esta conexão (ou pasta)

Na aba **Terminal** do cadastro de uma **conexão** (e no cadastro de uma **pasta**, em *Esquema do terminal*) dá para escolher um **esquema de cores só para ela**: por exemplo, **produção com um fundo diferente**, para você nunca confundir os ambientes. **Usar o das Preferências** mantém o esquema global. Em **Herdar da pasta**, vale o da pasta mais próxima que define um (como usuário e porta). Os esquemas importados de temas também aparecem na lista.

![Um esquema só para esta conexão (ou pasta)](img/15-esquema-por-conexao.png)

**Na imagem:**

1. Esquema **desta** conexão; vale ao salvar, até na sessão aberta.

### 15.6 Mouse no terminal: menu, mRemoteNG ou Windows Terminal

Em **Preferências > Terminal > Mouse no terminal** você escolhe como o mouse se comporta. **Menu** (o padrão) abre o menu com **Copiar**, **Colar** e as demais ações. **Estilo mRemoteNG/PuTTY**: selecionar o texto **já copia** e o **botão direito cola**. **Estilo Windows Terminal**: o botão direito **copia** se houver seleção e, sem seleção, **cola**.

![Mouse no terminal: menu, mRemoteNG ou Windows Terminal](img/15-mouse.png)

**Na imagem:**

1. Aqui: **selecionar copia** e o botão direito **cola**.

> **Dica:** Em **qualquer** modo, **Shift + botão direito** abre o menu completo (Duplicar sessão, Buscar, Fechar aba…).

> **Dica:** O mouse também pode ser **por conexão**: no formulário da conexão (**Mouse no terminal desta conexão**) ou no menu do terminal (**Shift + botão direito > Mouse desta conexão**). Quem tem modo próprio ignora a preferência global; **Global** volta a segui-la. Vale na hora nas sessões abertas, e é por **conexão**, não por aba.

> **Atenção:** No estilo mRemoteNG/PuTTY **cada seleção substitui** o que estava na área de transferência, mesmo que você só quisesse destacar o texto.

### 15.7 Programas de tela cheia: copiar e selecionar (sbx claude, vim, tmux)

Programas como o **sbx claude**, o **vim** e o **tmux** têm duas particularidades. **1) Copiam por conta própria:** o texto que você seleciona **neles** vai para a área de transferência por uma sequência do terminal (**OSC 52**). A opção **Permitir que programas copiem para a área de transferência** (ligada por padrão, como no Windows Terminal) deixa isso funcionar; a aba avisa a cada cópia. **2) Capturam o mouse:** enquanto o programa está aberto, **arrastar não seleciona** o texto do terminal. Segure **Shift** para selecionar, ou ligue **Sempre selecionar com o mouse**: o aplicativo ignora a captura e a seleção e o **modo de mouse** acima voltam a valer sempre.

![Programas de tela cheia: copiar e selecionar (sbx claude, vim, tmux)](img/15-tela-cheia.png)

**Na imagem:**

1. **Copiar por OSC 52**: só **grava**; o programa nunca lê a sua área de transferência.
2. **Sempre selecionar** com o mouse, mesmo com o mouse capturado pelo programa.

> **Dica:** As duas opções também são **por conexão**: no formulário da conexão, aba **Terminal** (**Permitir/Bloquear** e **Sempre selecionar/Deixar o programa usar o mouse**). Quem tem valor próprio ignora a preferência global.

> **Atenção:** Ligando **Sempre selecionar com o mouse**, os **cliques deixam de chegar ao programa** (por exemplo, clicar numa opção de um menu dele). O teclado continua igual.

> **Atenção:** Num servidor **SSH** que você não controla, deixar copiar permite que ele **troque o que está na sua área de transferência**. Se isso preocupa, bloqueie na conexão.

## 16. Servidores com código de verificação (2FA)

Alguns servidores não aceitam só a senha: depois dela pedem um **código de verificação** (aplicativo autenticador, token, SMS). É a autenticação **interativa** (*keyboard-interactive*, usada por PAM, Duo, Google Authenticator e outros). O aplicativo mostra as perguntas do servidor e envia as suas respostas.

### 16.1 Escolhendo a autenticação interativa

No diálogo da conexão, escolha **Interativa** em **Autenticação**. A senha é **opcional**: se você a guardar, o aplicativo a usa sozinho quando o servidor pedir a senha, e só pergunta o que sobrar (o código). Sem senha guardada, ele pergunta tudo a cada conexão.

![Escolhendo a autenticação interativa](img/16-escolher.png)

**Na imagem:**

1. Forma de autenticação: **Interativa**.
2. **Senha opcional**, guardada no cofre.

> **Dica:** Também dá para definir **Interativa** como padrão de uma **pasta** (campo **Autenticação** em **Padrões da pasta**) e deixar as conexões herdarem.

### 16.2 O servidor pergunta

Ao abrir a conexão, uma janela mostra **o que o servidor pediu**: de qual servidor vem a pergunta, para qual usuário, e os campos. Campos de **senha** ficam ocultos; **códigos** de uso único aparecem enquanto você digita. Clique em **Enviar** (ou aperte **Enter**). **Cancelar** (ou **Esc**) interrompe a conexão.

![O servidor pergunta](img/16-senha.png)

**Na imagem:**

1. A pergunta do servidor (aqui, a senha), com o texto dele.
2. Envia a resposta ao servidor.

### 16.3 O código de verificação

Em seguida o servidor pede o **código**, geralmente com uma instrução (aqui, “abra o aplicativo autenticador”). Digite o código atual e envie. Se o código estiver errado, a conexão falha com **autenticação recusada** e **Tentar de novo** faz o servidor perguntar outra vez.

![O código de verificação](img/16-codigo.png)

**Na imagem:**

1. Código de uso único (visível ao digitar).
2. Instrução enviada pelo próprio servidor.

### 16.4 Com a senha guardada, só o código

A conexão **vpn-2fa** tem a senha no cofre: o aplicativo a enviou sozinho e perguntou **apenas o código**. O botão **Testar** também funciona com 2FA: confere que você consegue autenticar, **sem abrir terminal nem executar comandos**.

![Com a senha guardada, só o código](img/16-so-codigo.png)

**Na imagem:**

1. Resultado do teste, depois de informar só o código.

> **Atenção:** A senha guardada é enviada **uma única vez**. Se o servidor voltar a pedi-la (porque estava errada), a pergunta aparece para você, em vez de repetir a mesma senha.

> **Dica:** Só **pedidos de senha** são respondidos sozinhos. Códigos, tokens e trocas de senha **sempre** são perguntados a você.

## 17. Importando do ~/.ssh/config

Se você já usa o **OpenSSH**, os seus hosts provavelmente estão no arquivo `~/.ssh/config`. O aplicativo lê esse arquivo e transforma cada **Host** numa conexão, com a mesma lógica do OpenSSH: o **primeiro valor** de cada opção vale, e blocos como `Host *` aplicam-se aos hosts que casam.

### 17.1 A prévia da importação

Clique em **Importar do ~/.ssh/config** (o ícone de arquivo, na barra de ferramentas) e escolha o arquivo: o seletor já abre em `~/.ssh/config`, se ele existir. Antes de gravar, o aplicativo mostra **o que vai acontecer** e, principalmente, os **avisos**: o que ele ignorou ou aproximou. Como o arquivo não guarda senhas, o cofre **não** é usado.

![A prévia da importação](img/17-previa.png)

**Na imagem:**

1. **Avisos** para revisar antes de importar.
2. Grava as conexões novas.

> **Dica:** Reimportar é seguro: os itens ganham identificadores estáveis, então o que já existe **não é duplicado**. Em **Adicionar e atualizar**, nome, endereço, porta e usuário são atualizados; chave, jump host e reconexão que você ajustou aqui são mantidos.

### 17.2 O resultado

Os hosts entram numa pasta chamada **~/.ssh/config**. `HostName`, `User`, `Port` e `IdentityFile` viram o endereço, o usuário, a porta e a **chave privada**; `ProxyJump` vira o **jump host** da conexão. Sem `IdentityFile`, a conexão fica com a autenticação **Interativa** (o servidor pergunta a senha ou o código); se você usa o agente SSH, troque para **Agente** em **Editar**.

![O resultado](img/17-resultado.png)

**Na imagem:**

1. Pasta criada pela importação.
2. `ProxyJump bastion` virou o jump host desta conexão.

> **Atenção:** O que o aplicativo **não** representa é avisado, não escondido: `ProxyCommand`, blocos `Match`, `ProxyJump` com vários saltos (só o último é usado) e saltos que não são um `Host` do arquivo.

## 18. Exportar e importar as suas conexões

Para fazer **backup** ou levar as suas conexões a outro computador, exporte-as para um arquivo. O arquivo guarda a **árvore de pastas, os endereços, usuários, chaves, jump hosts, cores e configurações**. As **senhas não vão no arquivo**, de propósito.

### 18.1 Escolhendo onde salvar

Ao exportar, o aplicativo abre o **seletor de arquivos** dele mesmo: navegue pelas pastas (ou digite o caminho no campo **Caminho**), confira ou troque o **nome do arquivo** e clique em **Salvar**. Se já existir um arquivo com esse nome, ele **pergunta** antes de substituir.

![Escolhendo onde salvar](img/18-seletor.png)

**Na imagem:**

1. Digite um caminho e aperte **Enter**.
2. O nome do arquivo a gravar.

> **Dica:** O mesmo seletor é usado em **todo lugar** que pede um arquivo ou pasta (chave privada, importações, SFTP, logs…): ordene pelas colunas, **digite o começo do nome** para ir ao item, use **Nova pasta** e **ocultos** para ver arquivos que começam com ponto. Ele lembra a **última pasta** de cada tipo de escolha.

### 18.2 Exportando tudo

Clique em **Exportar conexões** (a seta para baixo, na barra de ferramentas), escolha onde salvar e pronto: o arquivo é um JSON legível. A barra de status confirma quantas conexões e pastas foram exportadas.

![Exportando tudo](img/18-exportar.png)

**Na imagem:**

1. **Exportar conexões**.
2. Resultado: sempre **sem senhas**.

> **Atenção:** As **senhas ficam de fora** porque o arquivo pode ser enviado, guardado em nuvem ou aberto por outra pessoa. Depois de importar em outro computador, informe a senha de cada conexão em **Editar** (ou herde de uma pasta).

> **Dica:** Para exportar **só uma pasta** (ou uma conexão), clique nela com o botão direito e escolha **Exportar…**.

### 18.3 Exportando só uma pasta

No menu de contexto de uma **pasta** ou **conexão**, **Exportar…** leva só aquele item e tudo o que há dentro dele. Serve para compartilhar um ambiente com a equipe.

![Exportando só uma pasta](img/18-exportar-pasta.png)

**Na imagem:**

1. Exporta a pasta **Produção** e as conexões dela.

### 18.4 Importando o arquivo de volta

O botão **Importar** (o mesmo do mRemoteNG) reconhece o arquivo exportado pelo aplicativo e mostra a **prévia**: aqui, só a conexão que você apagou é **nova**; o resto **já existe** e não é duplicado. Como o arquivo não tem senhas, o aplicativo avisa que elas devem ser informadas depois.

![Importando o arquivo de volta](img/18-importar.png)

**Na imagem:**

1. Lembrete: as senhas não estão no arquivo.
2. Traz de volta só o que falta.

## 19. Digitar em várias sessões ao mesmo tempo

Para rodar o mesmo comando em vários servidores (atualizar pacotes, conferir um serviço, reiniciar um processo), use a **transmissão de digitação**: o que você digita (ou cola) numa sessão vai também para as outras que você marcou.

### 19.1 Escolhendo as sessões

Aperte **Ctrl+Shift+B** (ou clique no ícone de **antena** no canto do painel). A janela lista as **sessões conectadas**: marque as que vão receber a digitação. É preciso **pelo menos duas**. O aviso está ali por um motivo: tudo o que você digitar vai para **todas** as marcadas, **inclusive senhas e comandos destrutivos**.

![Escolhendo as sessões](img/19-escolher.png)

**Na imagem:**

1. Sessões **marcadas** participam. A cor da conexão ajuda a não misturar ambientes.
2. Começa a transmitir (aqui, para 2 sessões).

> **Atenção:** Antes de começar, **confira os servidores** marcados. Use as **cores** das conexões (produção em vermelho, por exemplo) para não transmitir para o ambiente errado.

### 19.2 Transmitindo

Com a transmissão ligada, uma **faixa vermelha** avisa no topo e as abas participantes ganham o ícone de antena. O que você digita numa sessão marcada aparece **nas duas** (aqui, `whoami` rodou em web-01 e web-02). A sessão **db-01**, que ficou de fora, **não é tocada**, mesmo se você digitar nela.

![Transmitindo](img/19-transmitindo.png)

**Na imagem:**

1. **Faixa de aviso** enquanto a transmissão está ligada.
2. Aba **em transmissão** (ícone de antena).
3. Fora da transmissão: não recebe nada.

> **Dica:** **Colar** também é transmitido. Clique em **Parar** na faixa para encerrar; fechar sessões até restar **uma só** também encerra a transmissão.

> **Atenção:** Só sessões **conectadas** recebem. Uma sessão que caiu fica de fora sem tentar reconectar sozinha, para um Enter transmitido não reabrir conexões por acidente.

## 20. Snippets: comandos salvos

**Snippets** são comandos que você usa sempre (reiniciar um serviço, ver o disco, acompanhar um log). Guarde-os uma vez e envie à sessão ativa com dois toques, sem digitar de novo.

### 20.1 A paleta de snippets

Aperte **Ctrl+Shift+P** (ou clique no **raio** no canto do painel). Digite para **filtrar** (por nome ou pelo comando, sem diferenciar maiúsculas nem acentos), use **↑ ↓** para escolher e **Enter** para enviar à **sessão ativa**. **Esc** fecha e devolve o foco ao terminal.

![A paleta de snippets](img/20-paleta.png)

**Na imagem:**

1. **Filtre** digitando.
2. Item escolhido: **Enter** envia.
3. **Novo snippet**.

### 20.2 Criando e editando snippets

Dê um **nome**, escreva o **comando** (pode ter **várias linhas**) e escolha se ele **executa ao enviar**. Com **Executar ao enviar** ligado, o aplicativo aperta **Enter** depois do texto; desligado, o texto só **aparece no prompt** para você revisar e apertar Enter. Use o lápis e a lixeira, ao passar o mouse na linha, para **editar** e **excluir**.

![Criando e editando snippets](img/20-editar.png)

**Na imagem:**

1. O comando, em uma ou mais linhas.
2. Liga ou desliga o **Enter** automático.

> **Atenção:** Um snippet de **várias linhas** com **Executar ao enviar** roda **todas** as linhas em sequência. Para revisar antes, desligue a opção.

### 20.3 Enviado à sessão

O snippet é **colado** no terminal (como se você tivesse digitado) e, se estiver configurado para isso, **executado**. A barra de status confirma o que foi feito. Se a **transmissão de digitação** estiver ligada, o snippet vai também para as outras sessões marcadas.

![Enviado à sessão](img/20-enviado.png)

**Na imagem:**

1. O comando rodou na sessão ativa.
2. Confirmação na barra de status.

> **Dica:** Os snippets ficam **no seu computador** (arquivo de dados do aplicativo), valem para **todas** as conexões e não são enviados a lugar nenhum além da sessão que você escolher.

## 21. Lembrar e sugerir comandos

O aplicativo **lembra o que você digita** nos terminais e ajuda a repetir comandos: mostra o **complemento** do que você começou a escrever e deixa **escolher entre os últimos comandos** que começam igual. Tudo acontece **no seu computador**: o aplicativo **nunca escreve nada no servidor** além do que você mesmo digitaria.

### 21.1 A sugestão em cinza

Comece a digitar um comando que você já usou: o **complemento** aparece em **cinza**, depois do cursor, com o comando **mais recente** que começa igual. Aperte **→** para **completar** a linha (o aplicativo só envia as teclas que faltam). A sugestão **nunca é executada sozinha**: **Enter** manda só o que você digitou.

![A sugestão em cinza](img/21-sugestao.png)

**Na imagem:**

1. Sugestão: o complemento do comando mais recente. **→** completa.

### 21.2 Autocompletar com Ctrl+Espaço

Aperte **Ctrl+Espaço** (como nos editores de código) para abrir o **autocompletar**: uma lista dos comandos lembrados que continuam o que você digitou, **de todas as conexões**. O mesmo comando usado em várias conexões aparece **uma vez**, com as conexões de onde vem e o **total de usos** (por exemplo, *web-01, web-02 · 4×*). **↑ ↓** escolhem, **Enter**, **Tab** ou **→ completam** a linha **sem executar** (você confere e aperta Enter), **Del** **esquece** o comando escolhido (em todas as conexões) e **Esc** fecha. A lista se **refina enquanto você digita** (e amplia com Backspace). Também funciona com a linha vazia.

![Autocompletar com Ctrl+Espaço](img/21-autocompletar.png)

**Na imagem:**

1. A ordem atual. **Ctrl+Espaço de novo** alterna entre **mais recentes** e **mais usados**.
2. O escolhido (e o texto cinza mostra o que falta).

> **Dica:** A ordem (**mais recentes** ou **mais usados**) também vale para o texto cinza e fica guardada. Dá para trocá-la em **Preferências > Assistente de comandos > Ordem das sugestões**. Comandos **fixados** (tela *Gerenciar comandos…*) vêm sempre primeiro.

> **Atenção:** O **Ctrl+Espaço** só age no prompt de um **shell**. Em programas de tela cheia (vim, less, htop…) ele segue para o programa, e depois de editar a linha com setas, Tab ou Home/End o app avisa que **pausou** (ele não vê o cursor do servidor).

### 21.3 Preferências do assistente

Em **Preferências > Assistente de comandos** você escolhe **lembrar neste computador** (o histórico fica guardado entre as aberturas), **só enquanto o aplicativo está aberto** (nada vai ao disco) ou **desligado**. Também escolhe de onde vêm as sugestões e pode **apagar o histórico** quando quiser.

![Preferências do assistente](img/21-preferencias.png)

**Na imagem:**

1. Onde o histórico é guardado (ou desligado).
2. Apaga tudo o que foi lembrado (pede confirmação).

> **Atenção:** **Senhas não são lembradas**: o que você digita depois de um pedido de senha (sudo, ssh…) é ignorado, assim como comandos com **tokens, chaves ou senhas** (por exemplo, \`export API_TOKEN=…\`, \`curl -u usuario:senha\`, \`mysql -pSenha\`) e linhas que **começam com espaço**. Mesmo assim, o histórico fica em um arquivo **sem criptografia** neste computador: se preferir não guardar, use **Só enquanto o aplicativo está aberto**.

> **Atenção:** Só ficam na lista os comandos que **não deram erro**: depois de cada comando, o aplicativo olha a saída e **descarta** o que mostrou mensagens como *command not found*, *No such file or directory*, *Permission denied* ou erros do shell. Ele **não vê o código de saída** (isso exigiria configurar o servidor), então é uma **leitura da mensagem**: um comando que falha **sem escrever nada** ainda é lembrado. Para tirar esse tipo de comando, use **Del** na lista ou a tela *Gerenciar comandos…*.

> **Dica:** O **↑** e o **↓** são **sempre do terminal** (o histórico do servidor): o assistente só usa o **→** (texto cinza) e o **Ctrl+Espaço** (lista).

> **Dica:** O assistente só age quando tem **certeza** do que está na linha. Se você edita com as **setas**, **Home/End** ou **Tab**, ele deixa aquela linha de lado (não sugere e não grava), porque não vê o cursor do servidor (o aviso diz qual tecla causou isso). O app ignora as respostas automáticas do terminal (cores, posição do cursor), que não são teclas. Também fica **desligado** em programas de tela cheia (vim, less, htop) e em prompts que não são de shell (python, mysql…).

### 21.4 Gerenciando os comandos lembrados

**Gerenciar comandos…** abre a tela **Comandos lembrados**: tudo o que o assistente guardou, por conexão (ou de **todas** de uma vez), com quantas vezes cada comando foi usado e quando foi o último uso. **Buscar** filtra por qualquer trecho. Selecione um ou vários (**Ctrl** ou **Shift**) e use os botões: **Fixar** (o comando aparece **primeiro** nas sugestões e **nunca sai** pelo limite de 1000 por conexão), **Adicionar** (escreva um comando que quer sempre à mão; ele já entra fixado), **Editar** (ou dois cliques), **Copiar para…** outra conexão, **Criar snippet** e **Remover** (sempre com confirmação). Com uma conexão escolhida, **Apagar todos desta conexão…** limpa só ela.

![Gerenciando os comandos lembrados](img/21-gerenciar.png)

**Na imagem:**

1. Filtre por conexão ou veja **todas**.
2. **Fixar**: aparece primeiro nas sugestões.
3. Vira um **snippet** (só cola no prompt).

> **Dica:** O que você **adiciona** passa pelo mesmo filtro de segurança: comandos com **senhas, tokens ou chaves**, que começam com espaço ou têm várias linhas **não são guardados** (para várias linhas, use um snippet).

> **Dica:** **Exportar…** grava os comandos do filtro atual (uma conexão ou todas) num arquivo JSON, e **Importar…** soma os de um arquivo ao que já existe. Na importação, cada grupo vai para a conexão de **mesmo id** ou, se não houver, de **mesmo nome**; o resto é ignorado e avisado. Os comandos passam pelo **mesmo filtro de segurança** (nada com senha ou token entra). O arquivo exportado **não é criptografado**.

> **Dica:** A tela também funciona com o assistente **desligado**: o que já foi lembrado continua aí para você revisar ou apagar.

## 22. Arquivos (SFTP): enviar e baixar

O **painel de arquivos** mostra as pastas do servidor ao lado das suas sessões e deixa **enviar**, **baixar**, **criar pastas**, **renomear** e **apagar** sem sair do aplicativo. Ele usa o **SFTP** do próprio servidor, com a mesma autenticação da conexão (senha, chave, agente, 2FA e jump host).

### 22.1 Abrindo o painel de arquivos

Clique com o **botão direito** numa conexão e escolha **Abrir arquivos (SFTP)** (ou use o mesmo item no menu do terminal). Abre uma **nova aba** com a pasta inicial do seu usuário: **pastas primeiro**, depois os arquivos, com tamanho, data e permissões. **Dois cliques** numa pasta entram nela; a **trilha**, o botão **Pasta acima** (ou **Backspace**) e o campo **Caminho** levam a qualquer lugar.

![Abrindo o painel de arquivos](img/22-painel.png)

**Na imagem:**

1. Digite um **caminho** e aperte Enter.
2. **Dois cliques** abrem a pasta.
3. **Enviar** arquivos para esta pasta.

> **Dica:** Só **ver** as pastas não altera nada no servidor: abrir, listar e navegar são leitura. Nada é enviado, criado ou apagado sem uma ação sua.

> **Dica:** **Ordenar e achar rápido:** clique no título de uma coluna (**Nome**, **Tamanho**, **Modificado**, **Permissões**) para ordenar; clique de novo para **inverter** (a seta mostra a direção). As **pastas ficam sempre primeiro**, e a escolha é **lembrada**. Em pastas grandes, **digite o começo do nome** para ir direto ao item (sem diferenciar maiúsculas; a mesma letra de novo passa ao próximo; uma pausa recomeça a busca).

### 22.2 Enviar e baixar

**Enviar** abre o seletor de arquivos do seu computador (dá para escolher **vários**). Para **baixar**, selecione os arquivos (**Ctrl** ou **Shift** para vários), clique em **Baixar** e escolha a pasta de destino. Cada transferência aparece embaixo com **barra de progresso** e um botão para **cancelar**; uma transferência cancelada ou com erro **não deixa arquivo pela metade**.

![Enviar e baixar](img/22-transferencias.png)

**Na imagem:**

1. Progresso de cada transferência.

> **Atenção:** Se o arquivo já existir no destino, o aplicativo **pergunta** antes de substituir; nunca sobrescreve em silêncio.

> **Dica:** Esta **lista** baixa **arquivos**. Para copiar **pastas inteiras**, ou copiar **entre dois servidores**, troque para a visão **Dois painéis** (botão no topo do painel; veja o próximo capítulo).

### 22.3 Renomear, criar pasta e apagar

O **botão direito** num item oferece **Baixar**, **Renomear** (ou **F2**) e **Apagar** (ou **Delete**). **Nova pasta** cria uma pasta na pasta atual. **Apagar sempre pede confirmação** e não pode ser desfeito; apagar uma **pasta** apaga **tudo o que há dentro dela**, e o aviso diz isso.

![Renomear, criar pasta e apagar](img/22-menu.png)

**Na imagem:**

1. **Apagar** sempre confirma antes.

> **Atenção:** O servidor precisa ter o **SFTP** habilitado (é o padrão do OpenSSH). Se não tiver, o painel avisa e você pode **tentar de novo** depois.

### 22.4 Permissões (chmod)

**Permissões…** (no botão direito) abre as **caixas de leitura, escrita e execução** do **dono**, do **grupo** e dos **outros**, junto com o **valor octal** (por exemplo, **644** ou **755**): mexer em um atualiza o outro. Em **pastas** há a opção de **aplicar também a tudo o que há dentro**. Com vários itens selecionados, todos recebem o mesmo valor.

![Permissões (chmod)](img/22-permissoes.png)

**Na imagem:**

1. Digite o valor ou use as caixas.

> **Atenção:** Ao aplicar numa pasta **com tudo dentro**, os **arquivos** recebem as **mesmas** permissões da pasta (inclusive o «executar»). Links simbólicos não são seguidos nem alterados. No **Windows**, este computador não usa permissões desse tipo: só as de um servidor podem ser alteradas.

### 22.5 Editar um arquivo do servidor

**Editar** (botão direito) baixa o arquivo para uma **pasta temporária só sua** e o abre no **editor padrão** do sistema. Edite e salve por lá: a faixa **Editando** avisa que o arquivo ficou **alterado**. **Nada volta ao servidor sozinho**: só quando você clicar em **Enviar alterações**. **Fechar** (ou **Descartar**, se há alterações não enviadas) apaga a cópia temporária.

![Editar um arquivo do servidor](img/22-editar.png)

**Na imagem:**

1. Só aqui o servidor é alterado.

> **Atenção:** Se **outra pessoa mudou o arquivo no servidor** depois que você o abriu, o aplicativo **pergunta** antes de enviar (enviar mesmo assim **substitui** a mudança dela). A comparação usa a data de modificação, em segundos.

> **Dica:** Por segurança, **arquivos executáveis** (.exe, .bat, .ps1, .js, .desktop…) **não são abertos** pelo aplicativo, e o limite é **5 MB** (para arquivos maiores, baixe).

> **Dica:** **Ordenar e achar rápido:** clique no título de uma coluna (**Nome**, **Tamanho**, **Modificado**, **Permissões**) para ordenar; clique de novo para **inverter**. As **pastas ficam sempre primeiro**, e a escolha é **lembrada**. Em pastas grandes, **digite o começo do nome** para ir direto ao item. **Baixar** e **Enviar pasta** também levam **pastas inteiras**.

> **Dica:** No **terminal**, o menu **Abrir arquivos na pasta atual do terminal** leva o painel direto à pasta em que o shell está. Isso só funciona se o **seu shell informar a pasta** (OSC 7); no bash, por exemplo, você pode acrescentar ao `~/.bashrc` do servidor: `PROMPT_COMMAND='printf "\e]7;file://%s%s\a" "$HOSTNAME" "$PWD"'`. O aplicativo **nunca configura isso por você**; sem a informação, o item fica desabilitado.

## 23. Arquivos em dois painéis (estilo WinSCP)

Além da lista simples, há uma **visão em dois painéis**, como a do WinSCP: **este computador de um lado e um servidor do outro**, ou **dois servidores lado a lado**. Você **copia** arquivos e **pastas inteiras** de um lado para o outro, inclusive **de um servidor para outro**, sem baixar nada à mão.

### 23.1 Abrindo a visão em dois painéis

Abra o painel de arquivos pelo caminho de sempre (**botão direito** na conexão, **Abrir arquivos (SFTP)**) e, na barra do topo, troque **Lista** por **Dois painéis**. É a **mesma aba** e a mesma conexão; dá para voltar à lista quando quiser, e o aplicativo **lembra a última visão** escolhida para abrir a próxima aba do mesmo jeito. À **esquerda** fica **este computador** e à **direita** a conexão. O seletor no topo de cada painel troca a **origem**: **Este computador** ou **qualquer conexão**.

![Abrindo a visão em dois painéis](img/23-paineis.png)

**Na imagem:**

1. Troque a **visão** (Lista ou Dois painéis).
2. Troque a **origem** de cada lado.
3. **Copiar** a seleção para o outro lado.

> **Dica:** Cada lado navega por conta própria (duplo clique, trilha, **Backspace**, campo de caminho). No Windows, a **trilha** começa em **Unidades** para trocar de disco.

> **Dica:** Cada lado tem as **colunas ordenáveis** (clique no título; de novo inverte) e a **busca por digitação** (digite o começo do nome para ir ao item), como na lista simples.

### 23.2 Copiar arquivos e pastas

Selecione o que quer copiar (**Ctrl** ou **Shift** para vários) e use **Copiar para a direita/esquerda**, a tecla **F5** (copia do painel que está ativo, com a borda azul) ou **arraste** os itens de um lado para o outro. **Pastas** vão inteiras, com tudo dentro. Cada cópia aparece embaixo com **progresso**, quantos arquivos faltam e um botão para **cancelar**.

![Copiar arquivos e pastas](img/23-copiar.png)

**Na imagem:**

1. Progresso de cada cópia.

> **Atenção:** Copiar de um **servidor para outro** passa pelo seu computador (os dados descem de um e sobem no outro). Em arquivos grandes, a velocidade é a da sua conexão.

### 23.3 Quando o destino já tem o item

Se algo **já existe** no destino, o aplicativo **pergunta** antes de mexer: **Substituir** (apaga o conteúdo atual dos arquivos repetidos), **Pular os que já existem** (copia só o que falta) ou **Cancelar**. Nada é sobrescrito em silêncio.

![Quando o destino já tem o item](img/23-conflito.png)

**Na imagem:**

1. Copia só o que **falta**.

> **Dica:** Os painéis também **renomeiam** (**F2**), criam pasta (**F7**) e **apagam** (**Delete**, sempre com confirmação e dizendo se é neste computador ou no servidor). Uma cópia cancelada ou com erro **não deixa arquivo pela metade**.

### 23.4 Sincronizar pastas

**Sincronizar →** (ou **← Sincronizar**) compara a **pasta aberta de um lado** com a do outro e mostra uma **prévia**: quantos arquivos são **novos**, **alterados** (tamanho diferente) ou **mais novos** (data posterior), o tamanho total e a lista. Só ao clicar em **Copiar** o aplicativo copia o que falta, criando as pastas necessárias. Depois disso, sincronizar de novo diz **Nada a copiar**.

![Sincronizar pastas](img/23-sincronizar.png)

**Na imagem:**

1. Só aqui algo é copiado.

> **Atenção:** A sincronização **nunca apaga** nada no destino: o que só existe lá fica como está, e um arquivo **mais novo no destino não é sobrescrito**. É de **uma via** (da pasta de origem para a de destino); para o outro sentido, use o outro botão.

### 23.5 Mover (F6)

**Mover para a direita/esquerda** (ou **F6**, no painel ativo) leva a seleção para o outro lado. **Na mesma conexão** (ou no mesmo computador) é só mudar o item de pasta, **sem copiar nada**. **Entre origens diferentes**, o aplicativo **pede confirmação**, copia e **só apaga o original depois de copiar por inteiro**; se algo ficar de fora (por exemplo, ao pular um que já existia), o original **é mantido**.

![Mover (F6)](img/23-mover.png)

**Na imagem:**

1. Mover (F6): na mesma origem só renomeia de pasta.

> **Dica:** Se o destino já tem um item com o mesmo nome, mover **pergunta** antes de **substituir** (substituir apaga o que estava lá). Mover uma pasta para dentro dela mesma é recusado.

## 24. Logs das sessões

O aplicativo **grava cada sessão em um arquivo de log**, por padrão. É útil para consultar depois o que apareceu no terminal (um erro, o resultado de um comando longo) ou para ter um **registro** do que foi feito em um servidor. O log fica **só neste computador**.

### 24.1 A sessão está sendo gravada

Enquanto uma sessão grava, aparece o selo **REC** no canto do terminal. Passe o mouse para ver o **arquivo** onde ela está sendo gravada e clique para **abrir a pasta** dos logs daquela conexão. Cada sessão (e cada reconexão) gera **um arquivo novo**, com data e hora no nome: `logs/<conexão>/2026-11-13_142530.log`.

![A sessão está sendo gravada](img/24-rec.png)

**Na imagem:**

1. **REC**: clique para abrir a pasta dos logs.

> **Atenção:** O log guarda o que **aparece no terminal**, inclusive resultados de comandos, e isso pode incluir **dados sensíveis** (o conteúdo de um arquivo de configuração, por exemplo). Senhas digitadas **sem eco** (como a do `sudo`) **não** são gravadas. Os arquivos ficam com **acesso restrito ao seu usuário**.

### 24.2 Preferências: ligar, formato, pasta e limpeza

Em **Preferências > Logs das sessões** você liga ou desliga a gravação (o **padrão é ligado**), escolhe o **formato** e a **pasta** dos logs, vê **quanto espaço ocupam**, abre a pasta e **apaga todos** os logs (sempre com confirmação). **Legível** grava um texto limpo, sem os códigos de cor e de cursor (e **sem as telas cheias**, como o `vim` e o `less`); **Bruto** grava os bytes como o terminal recebeu, com os códigos de controle, útil para reproduzir a sessão.

![Preferências: ligar, formato, pasta e limpeza](img/24-preferencias.png)

**Na imagem:**

1. **Legível** ou **Bruto**.
2. Troque a **pasta** dos logs.

> **Dica:** Arquivos muito grandes são **divididos** em partes de 50 MB (a gravação continua no próximo arquivo).

### 24.3 Cada conexão pode escolher

No formulário da conexão, **Log da sessão** deixa **usar a preferência global**, **gravar** ou **não gravar**, e **Formato do log** troca o formato só para ela. **Limpar logs antigos desta conexão** apaga sozinho, ao abrir o aplicativo e ao conectar, os logs com **mais de 30 dias** e o que passar de **500 MB** no total (os mais antigos primeiro). **Sem essa opção, nada é apagado sozinho.**

![Cada conexão pode escolher](img/24-conexao.png)

**Na imagem:**

1. Gravar, não gravar ou o global.
2. Limpeza automática, só se você ligar.

## 25. Script de inicialização do terminal

Sempre começa a sessão do mesmo jeito? Entrar numa pasta, ativar um ambiente, exportar uma variável? O **script de inicialização** faz isso por você: são linhas de comando que o aplicativo **digita na sessão** assim que o terminal inicia. Ele roda **também a cada reconexão**, porque a sessão nova é um terminal novo.

### 25.1 Escrevendo o script na conexão

No formulário da conexão, o campo **Script de inicialização** aceita **uma linha por comando**. Linhas em branco são ignoradas. Cada linha é digitada **na ordem** e o aplicativo **espera o prompt voltar** antes de mandar a próxima, então um comando demorado não é atropelado.

![Escrevendo o script na conexão](img/25-campo.png)

**Na imagem:**

1. Uma linha por comando, na ordem em que devem rodar.

> **Atenção:** **Não coloque senhas** no script: ele fica salvo em texto no arquivo de conexões. Para senhas, use o cofre.

> **Dica:** Já tem o script pronto num arquivo? Use **Carregar de um arquivo .sh…** (na conexão ou na pasta): o texto entra no campo para você **revisar** antes de salvar. A linha `#!/bin/bash` do começo é descartada, e o arquivo vira uma **cópia**: editar o arquivo depois não muda a conexão. O aplicativo só lê o arquivo, nunca o executa aqui.

### 25.2 O que acontece ao conectar

Ao conectar, o aplicativo espera o **primeiro prompt** e digita as linhas como se fossem suas (você as vê na tela). Enquanto roda, aparece o aviso **Script de inicialização: linha X de N**, com o botão **Pular** para interromper o que falta. Se o terminal não voltar ao prompt a tempo, o script **para** e avisa.

![O que acontece ao conectar](img/25-rodando.png)

**Na imagem:**

1. As linhas do script, digitadas na sessão.

> **Dica:** O que o script digita **não entra no histórico** do assistente de comandos e **não vai para a transmissão** de digitação. A saída aparece normalmente no **log** da sessão.

### 25.3 Um script para a pasta inteira

Uma **pasta** também pode definir o script (em **Padrões da pasta**). As conexões de dentro que marcarem **Herdar da pasta** no campo do script usam o da pasta mais próxima; com a herança ligada, o campo da conexão fica **desabilitado** e mostra o texto herdado. Desmarque **Herdar da pasta** para escrever um script só da conexão.

![Um script para a pasta inteira](img/25-pasta.png)

**Na imagem:**

1. O script que as conexões da pasta herdam.

> **Atenção:** **Importar** um arquivo (do mRemoteNG, do `~/.ssh/config` ou um JSON exportado) **nunca traz scripts**: eles são descartados e o relatório avisa. Assim, um arquivo de terceiros não consegue fazer o aplicativo digitar comandos nos seus servidores. A **exportação** mantém os scripts, mas ao importar de volta é preciso reescrevê-los.

> **Dica:** O **Testar** da conexão **nunca roda o script**: ele só autentica e desconecta.

## 26. Túneis (port forwarding)

Precisa acessar um banco de dados, um painel web ou outro serviço que só o servidor enxerga? Um **túnel** leva uma porta do **seu computador** até lá, pela própria conexão SSH. Os túneis ficam salvos **na conexão**, abrem **junto com a sessão** e fecham quando ela termina (os **remotos** só abrem quando você pedir). O aplicativo **não executa nada no servidor**: só abre os canais do SSH.

### 26.1 Criando túneis

No formulário da conexão, abra a aba **Túneis** e use **Adicionar túnel**. Em **Local**, preencha o **endereço do serviço** (como o **servidor** o enxerga, por exemplo `db.interno`, ou `127.0.0.1` para algo que roda no próprio servidor), a **porta neste computador** e a **porta do serviço**: o banco `db.interno:5432` passa a aparecer em `127.0.0.1:5433`. Um resumo embaixo de cada túnel confirma o caminho. O tipo **SOCKS5** cria um **proxy local**: configure o navegador para usá-lo e o tráfego sai pelo servidor.

![Criando túneis](img/26-criar.png)

**Na imagem:**

1. Local: porta daqui → host:porta visto pelo servidor.
2. SOCKS5: proxy em 127.0.0.1 que sai pelo servidor.

> **Atenção:** Os túneis escutam **só em 127.0.0.1**: outras máquinas da rede **não** conseguem usá-los. A **porta local** precisa estar livre e **não pode se repetir** na mesma conexão.

> **Dica:** Túneis **não são herdados** das pastas e **não vêm** das importações (JSON, mRemoteNG, ssh_config): cada conexão guarda os seus.

### 26.2 Túneis ativos

Ao conectar, o painel mostra o selo **⇄ 2/2**: quantos túneis conseguiram escutar, do total. **Clique no selo** para abrir a lista (ou passe o mouse para ver um resumo). Se uma porta já estiver em uso, o selo fica **vermelho** e o aviso diz qual túnel falhou; **os outros continuam funcionando**. Ao **reconectar**, os túneis abrem de novo.

![Túneis ativos](img/26-ativos.png)

**Na imagem:**

1. Túneis escutando / total. O mouse mostra cada um.

> **Dica:** Fechar a sessão (ou perder a conexão) **fecha os túneis**; as conexões que passavam por eles são encerradas.

### 26.3 A lista de túneis: fechar e reabrir

Clicar no selo abre a **lista de túneis da sessão**, com o **estado** de cada um (*Escutando*, *Fechado* ou o **erro**, como porta em uso). **Fechar** solta a porta e **derruba as conexões em andamento** daquele túnel, sem encerrar a sessão nem mexer nos outros; **Reabrir** o liga de novo (se a porta continuar ocupada, o erro volta). **Esc** fecha a lista.

![A lista de túneis: fechar e reabrir](img/26-lista.png)

**Na imagem:**

1. Um túnel escutando (**Fechar**); o fechado mostra **Reabrir**.

> **Dica:** Fechar um túnel aqui vale só para esta sessão: o túnel continua **salvo na conexão** e volta a abrir na próxima vez que você conectar.

### 26.4 Túnel avulso: abrir na hora, sem salvar

No fim da lista, **Novo túnel** abre um túnel **agora**, na sessão em andamento, sem mexer na conexão: escolha **Local** ou **SOCKS5**, a **porta neste computador** e, no Local, o **endereço e a porta do serviço** (como o servidor os enxerga). A lista mostra o túnel como **avulso**. Sem nenhum túnel salvo, a lista abre pelo menu do botão direito do terminal, em **Túneis desta sessão…**.

![Túnel avulso: abrir na hora, sem salvar](img/26-avulso.png)

**Na imagem:**

1. **Abrir túnel**: vale só para esta sessão.
2. **Salvar** grava o túnel na conexão.

> **Atenção:** Um túnel **avulso some** quando a sessão acaba ou **reconecta** (o app só reabre sozinho os túneis **salvos**). Use **Salvar** para guardá-lo na conexão.

> **Dica:** Uma porta já usada por outro túnel da sessão é recusada no formulário; se o sistema já a usa, o túnel aparece na lista com o erro, e **Reabrir** tenta de novo.

### 26.5 Túnel remoto (-R): o caminho inverso

O **Remoto** faz o contrário: é o **servidor** que passa a escutar uma porta e **leva cada conexão a um destino do seu computador**, por exemplo, para o servidor acessar um sistema que roda na sua máquina em `localhost:3000`. Escolha **Remoto**, o **endereço de escuta no servidor** (vazio ou `127.0.0.1` = só o próprio servidor; `0.0.0.0` = todas as interfaces), a **porta no servidor** e o **destino neste computador**. Quem conectar nesse endereço:porta **do servidor** chega no destino **daqui**.

![Túnel remoto (-R): o caminho inverso](img/26-remoto.png)

**Na imagem:**

1. **Remoto**: o servidor escuta.
2. Onde o **servidor** escuta (`127.0.0.1` ou `0.0.0.0`).
3. A porta que o **servidor** vai abrir.

> **Atenção:** O túnel remoto **muda o servidor** (ele passa a escutar uma porta) e deixa quem alcança essa escuta **chegar ao destino a partir do seu computador**. Por isso ele **nunca abre sozinho**: os remotos salvos na conexão ficam **fechados** até você clicar em **Abrir** na lista, e o aplicativo **pergunta antes** se o destino não for este computador (`localhost`) ou se a escuta não for só localhost (`0.0.0.0`, IP…). Use só com servidores em que você confia.

> **Dica:** O servidor precisa permitir o encaminhamento remoto (`AllowTcpForwarding`, ligado por padrão). Escuta fora de localhost (`0.0.0.0` ou o IP da máquina) só funciona com `GatewayPorts clientspecified` (ou `yes`) no sshd: **sem isso o servidor ignora o endereço e escuta só em localhost**. Com um **IP específico** o aplicativo confere pelo próprio túnel e, se o servidor não escuta ali, fecha o túnel e mostra o motivo; com `0.0.0.0` ele não tem como saber (o endereço da máquina é desconhecido) e o túnel abre com o aviso. Se a porta já estiver em uso ou ele recusar, a lista mostra o erro. A porta do servidor é independente das portas daqui: um remoto e um local podem usar o mesmo número.

## 27. Sincronizar entre computadores

Usa o aplicativo em mais de um computador? A **sincronização** mantém **conexões, pastas e senhas do cofre** iguais nos dois, usando uma **pasta compartilhada** que você já tem (Dropbox, OneDrive, Syncthing, pasta de rede…). Não há servidor do aplicativo no meio: ele grava na pasta **um único arquivo cifrado** pela **senha de sincronização**.

### 27.1 Ligando a sincronização

Em **Preferências > Sincronização**, escolha a **pasta compartilhada** e digite a **senha de sincronização**. No segundo computador, escolha a **mesma pasta** (já sincronizada pelo seu serviço) e use a **mesma senha**: se estiver errada, o aplicativo recusa e **não muda nada**.

![Ligando a sincronização](img/27-ligar.png)

**Na imagem:**

1. A pasta que o seu Dropbox/OneDrive/Syncthing já replica.
2. A mesma em todos os computadores.

> **Atenção:** A senha fica guardada no **cofre** deste computador (por isso ele precisa estar desbloqueado). **Se você perder a senha, o arquivo não pode ser recuperado.**

### 27.2 Sincronizando

**Sincronizar agora** junta o que mudou aqui com o que mudou nas outras máquinas e mostra o resultado. Quem mudou **só de um lado** vence; um item **apagado** em uma máquina some das outras (se não foi alterado). Se **os dois lados mudaram a mesma conexão**, fica a versão **deste computador** e a da outra máquina vira uma cópia **«(outra máquina)»**: nada é perdido, e você decide qual manter.

![Sincronizando](img/27-resultado.png)

**Na imagem:**

1. O que veio, o que foi enviado e as decisões automáticas.

> **Dica:** A sincronização é **manual**: clique em **Sincronizar agora** quando quiser (por exemplo, ao abrir o aplicativo).

> **Atenção:** Só **conexões, pastas e senhas** são sincronizadas. **Preferências, histórico de comandos, snippets e logs** ficam em cada computador. Os **scripts de inicialização** são sincronizados e o aplicativo **avisa** quando um vem de outra máquina, porque ele os digitará nos servidores.

## 28. Temas da interface (e temas externos)

Além de claro e escuro, o aplicativo tem **temas completos** (Dracula, Nord, Solarized, Gruvbox, One Dark, Monokai, GitHub…), um **tema personalizado** em que você escolhe as cores e a possibilidade de **importar temas** de arquivos. O tema muda **a interface inteira** (árvore, menus, diálogos, abas). O **esquema de cores do terminal** continua sendo uma escolha à parte.

### 28.1 O tema claro

As capturas deste manual usam o **tema escuro**, mas **tudo vale igual no claro**: **SSH Remote (claro)** troca a interface inteira (e o terminal, no esquema **Automático**). O botão de **sol/lua** na barra de ferramentas alterna entre os dois sem abrir as Preferências.

![O tema claro](img/28-claro.png)

**Na imagem:**

1. **Sol/lua**: alterna claro e escuro.
2. A árvore de conexões, no tema claro.

### 28.2 Um diálogo no tema claro

Os diálogos, menus, o seletor de arquivos e o terminal seguem o mesmo tema. Os **destaques** (verde de conectado, vermelho de erro, âmbar de aviso) mantêm **contraste suficiente** nos dois.

![Um diálogo no tema claro](img/28-claro-dialogo.png)

### 28.3 Escolhendo um tema

Em **Preferências > Aparência**, a lista **Tema da interface** mostra uma **amostra** de cada tema (fundo, painel, destaque e texto). Clique para aplicar: vale **na hora**, em todas as janelas, e fica guardado. **Sistema** segue o tema do computador (SSH Remote escuro ou claro). O botão **sol/lua** da barra alterna para o **par claro/escuro** da família (por exemplo, Solarized escuro ⇄ claro); um tema que só existe escuro alterna para o SSH Remote claro.

![Escolhendo um tema](img/28-escolher.png)

**Na imagem:**

1. O tema escolhido: a interface toda muda.

> **Dica:** O esquema **Automático** do terminal segue só o **tipo** do tema (claro ou escuro): escolher Nord na interface não troca as cores do terminal. Para um terminal igual, escolha o esquema de mesmo nome em **Esquema de cores**.

### 28.4 Tema personalizado

**Personalizado** deixa você escolher o **tipo** (claro ou escuro) e três cores: **fundo**, **texto** e **destaque**. O aplicativo **deriva o resto** da paleta (painéis, bordas, estados de sucesso/aviso/erro). Se as cores escolhidas deixariam algo **ilegível** (aqui, texto quase da cor do fundo), ele **ajusta sozinho** e avisa o que mudou. **Restaurar** volta às cores iniciais.

![Tema personalizado](img/28-personalizado.png)

**Na imagem:**

1. Três cores e o tipo; o resto é derivado e fica sempre legível.

### 28.5 Importando um tema

**Importar tema…** lê um arquivo de cores e o coloca na **pasta de temas** (**Abrir pasta de temas** mostra onde fica; você também pode copiar arquivos para lá). Os temas importados aparecem na lista com o selo **externo** e têm o botão **Remover**. Se o arquivo trouxer as **cores do terminal**, elas viram um **esquema extra** em *Esquema de cores* (só é usado se você escolher). Formatos aceitos: **.json do SSH Remote**, esquemas do **Windows Terminal** (.json), **Base16** (.yaml) e **iTerm2** (.itermcolors).

![Importando um tema](img/28-importar.png)

**Na imagem:**

1. Escolha o arquivo do tema.

> **Atenção:** Um tema é **só um arquivo de cores**: nada nele é executado, e o aplicativo só usa cores validadas (arquivos acima de 256 KB ou com cores inválidas são recusados com o motivo).

> **Dica:** **Formato próprio:** um `.json` com `format: "ssh-remote-theme"`, `version: 1`, `name`, `kind` (`dark` ou `light`), `ui` (`bg`, `fg` e `accent` obrigatórios; `surface`, `elevated`, `hover`, `line`, `muted`, `ok`, `err`, `warn` e `folder` opcionais) e, se quiser, `terminal` com as 20 cores (`background`, `foreground`, `cursor`, `selectionBackground`, as oito normais e as oito `bright*`). Cores em `#rgb` ou `#rrggbb`. Há exemplos prontos e a descrição completa na pasta `docs/temas` do repositório.

> **Dica:** Se o texto ou o destaque do tema não tiverem **contraste** suficiente com o fundo, o aplicativo os ajusta para o tema continuar legível.

## 29. WSL e terminal local

Além das conexões SSH, o aplicativo abre **um shell deste computador** e, no **Windows**, **uma distribuição do WSL** (Ubuntu, Debian…), **sem SSH**: ela vira uma conexão como as outras, com pasta, cor e nome, e também aparece como **origem na tela de arquivos**.

### 29.1 Cadastrando uma distribuição do WSL

Em **Nova conexão**, troque o **Protocolo** para **WSL**. No lugar do host aparece a lista das **distribuições instaladas** (o aplicativo lê isso do próprio Windows, só leitura), com a **padrão** primeiro. As abas **Acesso** e **Túneis** somem: não há usuário, senha, chave nem salto, porque tudo acontece **neste computador**. Nome, pasta, cor, terminal e logs funcionam como nas outras conexões.

![Cadastrando uma distribuição do WSL](img/29-cadastro.png)

**Na imagem:**

1. **WSL** aparece só no Windows com o WSL instalado.
2. A **distribuição**, lida do Windows.

> **Dica:** Em **Linux e macOS** (ou no Windows sem o WSL) a opção **WSL** não aparece. As conexões WSL já salvas continuam na lista, mas só abrem no Windows.

### 29.2 Abrindo o shell da distribuição

Dê **dois cliques** na conexão: abre uma **aba com o shell da distribuição** (`wsl.exe -d <distribuição>`), com busca, cores, **F2** para renomear e **log da sessão** como as demais. Não pede o cofre. O selo **WSL** na árvore a distingue das conexões SSH.

![Abrindo o shell da distribuição](img/29-shell.png)

**Na imagem:**

1. O selo **WSL**.
2. A **aba** do shell da distribuição.

> **Atenção:** O shell roda **como o seu usuário, neste computador**: o que você digita vale de verdade. O aplicativo só abre o shell quando você pede. Se a distribuição estiver parada, o Windows a **liga** ao abrir.

### 29.3 Arquivos da distribuição

**Abrir arquivos (WSL)** abre direto a visão em **dois painéis**: **este computador** à esquerda e a **distribuição** à direita, com os **caminhos como no Linux** (`/home/…`). Dá para **copiar, mover, renomear, apagar e criar pastas** entre os lados, e a distribuição também é uma **origem** na lista de qualquer painel. A **lista simples** (botão **Lista**) é das conexões SSH e fica desativada aqui. Os arquivos são lidos pelo **caminho de rede do Windows** (`\\wsl.localhost\<distribuição>`): sem SFTP, sem cofre e sem servidor SSH dentro da distribuição.

![Arquivos da distribuição](img/29-arquivos.png)

**Na imagem:**

1. A **distribuição** como origem.

> **Dica:** **Permissões…** funciona: o aplicativo roda o `chmod` **dentro da distribuição**, só quando você confirma. A lista **não mostra** as permissões (o caminho de rede do Windows não as expõe).

> **Atenção:** Pastas muito grandes são **mais lentas** que no disco do Windows, e abrir a distribuição pelos arquivos também a **liga** se ela estiver parada. Mexer em arquivos do Linux pelo Windows com outros programas pode corromper permissões: prefira este painel ou o próprio shell.

### 29.4 Terminal local

O botão **terminal** da barra lateral abre um **shell deste computador** sem conexão salva: **Terminal local (PowerShell)** no Windows e **Shell local** (o seu `$SHELL`) no Linux e no macOS. Veja também o capítulo *Sessões, abas e painéis*.

![Terminal local](img/29-terminal-local.png)

**Na imagem:**

1. **Terminal local** (Windows) ou **Shell local** (Linux e macOS).
