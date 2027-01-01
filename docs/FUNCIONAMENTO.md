# Como o aplicativo se comporta

Detalhes de comportamento que complementam o [manual do usuário](https://elhonda.github.io/ssh-remote/) (o manual é o guia passo a passo; aqui estão as regras).

## Autenticação e conexão

- Senha (cofre), chave privada (com passphrase pedida na hora, nunca salva) ou agente SSH (Linux, macOS e Windows: OpenSSH e Pageant).
- Jump host: escolha outra conexão como salto; a cadeia é verificada salto a salto (cada host key é checada antes de autenticar).
- **Reconexão:** se a sessão cair, uma faixa sobre o terminal mostra o motivo e o botão **Reconectar** (ou Enter no terminal). O histórico da tela é preservado.
  - Por conexão, **Reconectar automaticamente se a conexão cair** tenta de novo com espera crescente (1, 2, 4, 8, 15 e 30 s; no máximo 6 tentativas) e mostra a contagem regressiva, com **Agora** e **Cancelar**.
  - Só quedas e falhas de rede (inclusive ao conectar: tempo esgotado ou conexão recusada) são repetidas sozinhas. Fim normal do shell (`exit`), autenticação recusada, chave de host alterada e cofre bloqueado nunca são repetidos.
- **Layout automático:** as abas e painéis são salvos sozinhos em `workspace.json`. Ao abrir o app, uma faixa oferece **Reabrir** a última sessão ou **Descartar**; nada é regravado antes dessa escolha. Conexões excluídas nesse meio-tempo são omitidas.

## Conexões

- Ao criar uma conexão você escolhe a pasta; o padrão é a pasta selecionada na árvore.
- **Conexão rápida:** digite `user@host:porta` (ou cole `ssh user@host -p 2222`) no campo de busca e dê Enter; abre o diálogo já preenchido, com "Conectar ao salvar" marcado.

## Pastas e herança

- Cada **pasta** pode definir padrões: usuário, porta, autenticação (senha, chave, agente ou keyboard-interactive), jump host, reconexão automática, script de inicialização, esquema de cores do terminal e prefixo/sufixo do host.
- Cada **conexão** tem, por campo, **Herdar da pasta**. Vale o valor da pasta mais próxima (subindo a partir da pasta que a contém) que define o campo; pastas que não o definem deixam o valor passar. Se nenhuma define, vale o valor da própria conexão.
- A senha padrão de uma pasta fica no cofre (sob o id da pasta), nunca no `connections.json`.
- O cálculo é feito só no backend (`src-tauri/src/resolve.rs`), o mesmo que decide as credenciais usadas para conectar.
- Um jump host herdado nunca aponta para a própria conexão (o bastião dentro da pasta não passa por si).

## Importar do mRemoteNG

Compatibilidade de arquivo com o export do mRemoteNG (projeto independente; veja o [README](../README.md)).
Escolha o arquivo e veja a **prévia** antes de gravar. Os `Id` do mRemoteNG são estáveis, então reimportar o mesmo arquivo reconhece o que já existe:

- **Só adicionar o novo** (padrão): o que já existe aqui não é tocado.
- **Adicionar e atualizar**: itens existentes recebem nome, endereço, porta, usuário, protocolo, descrição, painel e herança do arquivo; chave, agente, jump host e reconexão automática daqui são mantidos, assim como a posição na árvore.
- Os `Inherit*` do mRemoteNG (usuário, porta, senha) viram herança de pasta. Valores de pasta que nenhuma conexão herda (o mRemoteNG grava a porta 3389 em toda pasta) são descartados.

Também se importa o `~/.ssh/config` e o JSON exportado pelo próprio aplicativo. **Arquivos importados nunca trazem scripts de inicialização**: o aplicativo os descarta, para que um arquivo de terceiros nunca faça o app digitar comandos nos seus servidores.
