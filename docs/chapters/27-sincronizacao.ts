import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { answerPicker, ready } from "../lib/actions";

const chapter: Chapter = {
  id: "sincronizacao",
  title: "Sincronizar entre computadores",
  intro: `Usa o aplicativo em mais de um computador? A **sincronização** mantém **conexões, pastas e senhas do cofre** iguais nos dois, usando uma **pasta compartilhada** que você já tem (Dropbox, OneDrive, Syncthing, pasta de rede…). Não há servidor do aplicativo no meio: ele grava na pasta **um único arquivo cifrado** pela **senha de sincronização**.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await page.getByRole("button", { name: "Preferências" }).click();
    const dlg = page.getByRole("dialog", { name: "Preferências" });
    await dlg.getByRole("tab", { name: "Sincronização" }).click();
    await dlg.getByRole("button", { name: "Escolher…" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await dlg.getByLabel("Senha de sincronização").fill("uma-senha-forte");
    await m.step(page, {
      title: "Ligando a sincronização",
      text: `Em **Preferências > Sincronização**, escolha a **pasta compartilhada** e digite a **senha de sincronização**. No segundo computador, escolha a **mesma pasta** (já sincronizada pelo seu serviço) e use a **mesma senha**: se estiver errada, o aplicativo recusa e **não muda nada**.`,
      shot: "ligar",
      crop: dlg,
      callouts: [
        { target: dlg.getByLabel("Pasta de sincronização"), at: "tl", label: "A pasta que o seu Dropbox/OneDrive/Syncthing já replica." },
        { target: dlg.getByLabel("Senha de sincronização"), at: "bl", label: "A mesma em todos os computadores." },
      ],
      notes: [
        { kind: "atencao", text: "A senha fica guardada no **cofre** deste computador (por isso ele precisa estar desbloqueado). **Se você perder a senha, o arquivo não pode ser recuperado.**" },
      ],
    });
    await dlg.getByRole("button", { name: "Ligar sincronização" }).click();
    await expect(dlg.getByRole("button", { name: "Sincronizar agora" })).toBeVisible();

    await page.evaluate(() => (window as unknown as { __mock: { syncIncoming(c: unknown[], k: string[]): void } }).__mock.syncIncoming(
      [{ kind: "connection", id: "sync-db", name: "banco-do-escritorio", host: "10.9.9.9", port: 22, user: "dba", protocol: "ssh2" }],
      ["«web-01» foi alterada nas duas máquinas: ficou a versão daqui e a da outra máquina virou «web-01 (outra máquina)»"],
    ));
    await dlg.getByRole("button", { name: "Sincronizar agora" }).click();
    const report = dlg.getByRole("status", { name: "Resultado da sincronização" });
    await expect(report).toBeVisible();
    await m.step(page, {
      title: "Sincronizando",
      text: `**Sincronizar agora** junta o que mudou aqui com o que mudou nas outras máquinas e mostra o resultado. Quem mudou **só de um lado** vence; um item **apagado** em uma máquina some das outras (se não foi alterado). Se **os dois lados mudaram a mesma conexão**, fica a versão **deste computador** e a da outra máquina vira uma cópia **«(outra máquina)»**: nada é perdido, e você decide qual manter.`,
      shot: "resultado",
      crop: dlg,
      callouts: [{ target: report, at: "tl", label: "O que veio, o que foi enviado e as decisões automáticas." }],
      notes: [
        { kind: "dica", text: "A sincronização é **manual**: clique em **Sincronizar agora** quando quiser (por exemplo, ao abrir o aplicativo)." },
        { kind: "atencao", text: "Só **conexões, pastas e senhas** são sincronizadas. **Preferências, histórico de comandos, snippets e logs** ficam em cada computador. Os **scripts de inicialização** são sincronizados e o aplicativo **avisa** quando um vem de outra máquina, porque ele os digitará nos servidores." },
      ],
    });
  },
};
export default chapter;
