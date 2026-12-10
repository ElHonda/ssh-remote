# Política de segurança

## Versões com suporte

Corrigimos problemas de segurança na **versão mais recente** publicada em
[Releases](https://github.com/ElHonda/ssh-remote/releases/latest) e no branch `main`.

## Como relatar uma vulnerabilidade

**Não abra uma issue pública** para vulnerabilidades: ela ficaria visível para todos antes da correção.

Use o relato **privado** do GitHub: na aba **Security** do repositório, **Report a vulnerability**
(<https://github.com/ElHonda/ssh-remote/security/advisories/new>). Inclua:

- a versão do aplicativo e o sistema operacional;
- uma descrição do problema e do impacto;
- os passos para reproduzir (com dados **fictícios**: nunca envie senhas, chaves ou hosts reais);
- se possível, uma sugestão de correção.

Respondemos assim que possível, mantemos você informado e, sendo o caso, damos o crédito na publicação da correção.

## O que consideramos relevante

Por exemplo: vazamento de senhas ou do conteúdo do cofre, contorno da verificação de chave de host, execução de comandos
no servidor ou no computador sem ação do usuário (inclusive por arquivos importados, de tema ou de sincronização),
escrita ou leitura de arquivos fora do que o usuário escolheu, e falhas nos instaladores ou nos artefatos de release.

## Modelo de segurança (resumo)

- Senhas ficam só no **cofre** (Argon2id + XChaCha20-Poly1305); a senha mestra pode ser lembrada no cofre do sistema, por escolha do usuário.
- A **chave de host** é verificada antes de qualquer credencial; desconhecida ou alterada aborta a conexão.
- O aplicativo só escreve no servidor por **ação explícita do usuário**; **arquivos importados nunca trazem scripts** e **temas são só dados**.
- **Logs de sessão** e **histórico de comandos** são arquivos locais em texto; trate-os como dados sensíveis.
- Os instaladores ainda **não são assinados** (veja as issues sobre assinatura de código); confira o `SHA256SUMS` de cada download.
