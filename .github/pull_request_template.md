## O que muda e por quê

<!-- Resuma a mudança e o problema que ela resolve. Use `Closes #N` para as issues que ela fecha. -->

## Como foi verificado

- [ ] `tsc` (app, docs e scripts) e `vitest`
- [ ] `cargo fmt --check`, `cargo clippy -D warnings` e `cargo test`
- [ ] `npx tsx e2e/dock-tree.ts` (cenário novo, se há mudança de interface)
- [ ] Manual regenerado (`mise run docs`) e `docs:status` em dia, se a interface mudou

## Segurança

- [ ] Nada novo escreve no servidor sem ação explícita do usuário
- [ ] Nenhuma senha, chave ou dado real no código, nos testes ou nos logs
