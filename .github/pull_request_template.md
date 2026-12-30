## O que muda e por quê

<!-- Resuma a mudança e o problema que ela resolve. Use `Closes #N` para as issues que ela fecha. -->

## Como foi verificado

- [ ] `tsc` (app, docs e scripts) e `vitest`
- [ ] `cargo fmt --check`, `cargo clippy -D warnings` e `cargo test`
- [ ] `npx tsx e2e/dock-tree.ts` (cenário novo, se há mudança de interface)
- [ ] Se a interface mudou: os capítulos em `docs/chapters/` foram ajustados e o workflow **Gerar o manual** passou (o manual não é commitado)

## Segurança

- [ ] Nada novo escreve no servidor sem ação explícita do usuário
- [ ] Nenhuma senha, chave ou dado real no código, nos testes ou nos logs
