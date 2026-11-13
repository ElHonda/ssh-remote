import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { labeled, modal, ready } from "../lib/actions";

const chapter: Chapter = {
  id: "conexao-rapida",
  title: "Conexão rápida",
  intro: `Precisa entrar num servidor agora, sem preencher um formulário? Digite o endereço no campo de busca.`,
  async run(m) {
    const page = await m.open(labSeed(), { width: 1280, height: 900 });
    await ready(page);
    const search = page.getByPlaceholder("Buscar ou conectar (user@host:porta)");

    await search.fill("suporte@10.50.0.9:2222");
    await expect(page.locator(".quick-hint")).toBeVisible();
    await m.step(page, {
      title: "Digite o endereço",
      text: `No campo de busca, digite \`usuario@host\` ou \`usuario@host:porta\`. O aplicativo reconhece que é um endereço e mostra uma dica. Você também pode **colar um comando** \`ssh usuario@host -p 2222\`.`,
      shot: "digitando",
      crop: [page.locator(".search"), page.locator(".quick-hint")],
      callouts: [
        { target: search, label: "Digite o endereço no formato **usuario@host:porta**." },
        { target: page.locator(".quick-hint"), label: "A dica avisa que **Enter** cria a conexão." },
      ],
      notes: [{ kind: "dica", text: "Texto comum, como `web`, não é um endereço: ele só **filtra** a árvore pelo nome ou pelo host." }],
    });

    await search.press("Enter");
    const dlg = modal(page);
    await expect(dlg.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
    await expect(labeled(dlg, "Host")).toHaveValue("10.50.0.9");
    await m.step(page, {
      title: "O diálogo já vem preenchido",
      text: `Ao apertar **Enter**, abre o diálogo de nova conexão com host, porta e usuário preenchidos e **Conectar ao salvar** marcado. Informe a senha e clique em **Salvar e conectar**.`,
      shot: "dialogo",
      crop: dlg,
      callouts: [
        { target: labeled(dlg, "Host"), label: "O host vem do que você digitou." },
        { target: dlg.getByRole("tab", { name: "Acesso" }), at: "tr", label: "Na aba **Acesso** já estão o **usuário** e a **porta** extraídos do endereço." },
        { target: dlg.getByRole("button", { name: "Salvar e conectar" }), label: "Salva a conexão **e** abre a sessão." },
      ],
      notes: [{ kind: "dica", text: "A conexão rápida **fica salva** na árvore. Se não quiser guardá-la, exclua-a depois." }],
    });
  },
};
export default chapter;
