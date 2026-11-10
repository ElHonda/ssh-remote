/**
 * Gera `tests/fixtures/mRemoteExport.docker.xml`: um export FICTÍCIO do mRemoteNG apontando para os
 * servidores SSH de teste do Docker (`mise run test:docker`). Serve de exemplo de importação e de
 * fixture dos testes do importador. Nunca use um export real aqui.
 *
 *   npx tsx scripts/make-import-fixture.ts
 *
 * Usa a senha mestra padrão do mRemoteNG ("mR3m"). Sal e nonce saem de rótulos fixos, então o arquivo
 * é reproduzível byte a byte.
 */
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const MASTER = "mR3m";
const ITERATIONS = 1000;
const OUT = join(import.meta.dirname, "..", "tests", "fixtures", "mRemoteExport.docker.xml");

const derive = (label: string, what: string) => createHash("sha256").update(`${label}:${what}`).digest().subarray(0, 16);

/** Mesmo formato do mRemoteNG: base64(salt16 || nonce16 || ciphertext || tag16), AAD = salt. */
function encrypt(plain: string, label: string): string {
  const salt = derive(label, "salt");
  const nonce = derive(label, "nonce");
  const key = pbkdf2Sync(MASTER, salt, ITERATIONS, 32, "sha1");
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(salt);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([salt, nonce, ct, cipher.getAuthTag()]).toString("base64");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const attrs = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k}="${esc(v)}"`).join(" ");

const INHERIT_NONE = { InheritUsername: "false", InheritPort: "false", InheritPassword: "false" };
const PASSWORD = "tester-pass"; // credencial de teste dos contêineres (tests/docker/Dockerfile)

const conn = (a: Record<string, string>) => `    <Node ${attrs({ Type: "Connection", Icon: "mRemoteNG", Panel: "General", Domain: "", ...INHERIT_NONE, ...a })} />`;

const xml = `<?xml version="1.0" encoding="utf-8"?>
<!-- Export FICTÍCIO do mRemoteNG para testes e exemplo de importação. Gerado por scripts/make-import-fixture.ts.
     Aponta para os servidores SSH de teste do Docker (mise run test:docker): bastião em 127.0.0.1:2201 e
     alvo interno "sshr-target", que só é alcançável passando pelo bastião (configure o jump host depois).
     Usuário "tester", senha "tester-pass", senha mestra do arquivo: a padrão do mRemoteNG. -->
<mrng:Connections ${attrs({
  "xmlns:mrng": "http://mremoteng.org", Name: "Conexoes", Export: "false", EncryptionEngine: "AES", BlockCipherMode: "GCM",
  KdfIterations: String(ITERATIONS), FullFileEncryption: "false", Protected: encrypt("ThisIsNotProtected", "protected"), ConfVersion: "2.6",
})}>
  <Node ${attrs({ Name: "Docker de teste", Type: "Container", Expanded: "true", Icon: "mRemoteNG", Panel: "General", Id: "11111111-1111-4111-8111-111111111111", Username: "", Domain: "", Password: "", Hostname: "", Protocol: "RDP", Port: "3389", ...INHERIT_NONE })}>
${conn({ Name: "docker-bastiao", Id: "11111111-1111-4111-8111-aaaaaaaaaaa1", Descr: "Bastião do Docker de teste (porta 2201)", Username: "tester", Password: encrypt(PASSWORD, "bastiao"), Hostname: "127.0.0.1", Protocol: "SSH2", Port: "2201" })}
${conn({ Name: "docker-alvo", Id: "11111111-1111-4111-8111-aaaaaaaaaaa2", Descr: "Só alcançável pelo bastião: defina docker-bastiao como jump host", Username: "tester", Password: encrypt(PASSWORD, "alvo"), Hostname: "sshr-target", Protocol: "SSH2", Port: "22" })}
${conn({ Name: "docker-rdp", Id: "11111111-1111-4111-8111-aaaaaaaaaaa3", Descr: "Não é SSH: o importador ignora", Username: "tester", Password: "", Hostname: "127.0.0.1", Protocol: "RDP", Port: "3389" })}
  </Node>
  <Node ${attrs({ Name: "Docker (herda da pasta)", Type: "Container", Expanded: "true", Icon: "mRemoteNG", Panel: "General", Id: "22222222-2222-4222-8222-222222222222", Username: "tester", Domain: "", Password: encrypt(PASSWORD, "pasta"), Hostname: "", Protocol: "RDP", Port: "3389", ...INHERIT_NONE })}>
${conn({ Name: "docker-herdada", Id: "22222222-2222-4222-8222-bbbbbbbbbbb1", Descr: "Sem usuário nem senha próprios: herda os da pasta", Username: "", Password: "", Hostname: "127.0.0.1", Protocol: "SSH2", Port: "2201", InheritUsername: "true", InheritPassword: "true" })}
  </Node>
</mrng:Connections>
`;

writeFileSync(OUT, xml);
console.log(`gerado: ${OUT}`);
