// Pré-requisitos de sistema do Tauri. Só o Linux precisa de checagem (bibliotecas de desenvolvimento);
// em Windows e macOS não há nada a conferir aqui, e não exige `bash`.
import { spawnSync } from "node:child_process";

if (process.platform !== "linux") process.exit(0);
const r = spawnSync("bash", [new URL("./doctor.sh", import.meta.url).pathname], { stdio: "inherit" });
process.exit(r.status ?? 1);
