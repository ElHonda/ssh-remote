import { describe, expect, it } from "vitest";
import { endsWithSecretPrompt, looksLikeShellPrompt, looksSensitive } from "./secrets";

describe("looksSensitive: o que NUNCA vai para o histórico", () => {
  const SECRETS = [
    "mysql -u root -pS3cr3t",
    "mysql -u root --password=abc",
    "sshpass -p hunter2 ssh deploy@10.0.0.5",
    "export API_TOKEN=abc123",
    "export AWS_SECRET_ACCESS_KEY=xxxx",
    "DB_PASSWORD=foo ./run.sh",
    "curl -u admin:s3nha https://x.example.com",
    "curl https://usuario:senha@host.example.com/arquivo",
    "git clone https://user:ghp_abcdef@github.com/org/repo.git",
    "curl -H 'Authorization: Bearer abc.def.ghi' https://api.example.com",
    "curl -H 'X-API-Key: 12345' https://api.example.com",
    "echo 'minha senha é 123' > nota.txt",
    "sudo -S ls",
    "psql postgresql://app:pw@db/prod",
    "openssl enc -aes-256-cbc -pass pass:abc -in a -out b",
    "unzip -P segredo arquivo.zip",
    "gpg --passphrase xxx -d arquivo.gpg",
    "echo dGhpcyBpcyBhIHNlY3JldCB0b2tlbiB0aGF0IGlzIGxvbmc=",
    "vault login hvs.CAESIJlZ7Xh9cP4m8Nn2Qq0w1aBcDeFgHiJkLmNoPqRsTuVwXyZ",
    "SECRET=1 make deploy",
    "set token abc",
  ];
  it.each(SECRETS)("%s", (cmd) => expect(looksSensitive(cmd), cmd).toBe(true));

  const SAFE = [
    "ls -la",
    "cd /var/log",
    "tail -f /var/log/nginx/error.log",
    "sudo systemctl restart nginx",
    "docker ps -a",
    "git status",
    "git log --oneline -n 20",
    "uptime",
    "df -h",
    "ssh deploy@web-01",
    "grep -rn 'TODO' src",
    "echo ola mundo",
    "kill -9 1234",
    "apt update && apt upgrade -y",
    "cat /etc/passwd", // o arquivo, não uma senha
    "mysql -h host -u u -p", // pede a senha depois (isso é tratado pelo pedido de senha)
    "ls /usr/share/doc/some-very-long-package-name-here/README.md",
    "cd /home/deploy/projects/a-very-long-directory-name-without-digits",
    "systemctl status sshd",
  ];
  it.each(SAFE)("não bloqueia o comum: %s", (cmd) => {
    expect(looksSensitive(cmd), cmd).toBe(false);
  });
});

describe("endsWithSecretPrompt", () => {
  it("reconhece pedidos de senha e de código", () => {
    for (const t of [
      "[sudo] password for deploy: ",
      "Password: ",
      "deploy@10.0.0.5's password: ",
      "Enter passphrase for key '/home/u/.ssh/id_rsa': ",
      "Senha: ",
      "Verification code: ",
      "Enter PIN: ",
      "algo\r\nPassword:",
      "\x1b[1mPassword:\x1b[0m ",
    ]) expect(endsWithSecretPrompt(t), JSON.stringify(t)).toBe(true);
  });

  it("não confunde saída comum nem um prompt de shell", () => {
    for (const t of ["web-01:~$ ", "Welcome to Alpine!\r\n", "total 12\r\ndrwxr-xr-x  2 root root 4096 .\r\n", "", "Password policy updated.\r\n", "Last login: x\r\nweb-01:~$ "]) {
      expect(endsWithSecretPrompt(t), JSON.stringify(t)).toBe(false);
    }
  });

  it("só a última linha conta (um prompt antigo de senha não contamina)", () => {
    expect(endsWithSecretPrompt("Password: \r\nok\r\nweb-01:~$ ")).toBe(false);
  });
});

describe("looksLikeShellPrompt", () => {
  it("aceita prompts de shell, inclusive os enfeitados (oh-my-zsh, git, venv, powerline)", () => {
    for (const p of [
      "web-01:~$ ", "user@host:/var/www# ", "~ %", "❯ ", "[deploy@web-01 ~]$ ", "[root@srv ~]# ", "C:\\Users\\ana>", "user@host ~> ",
      "➜  ~ ", "➜  projeto git:(main) ✗ ", "(venv) ana@pc:~/src$ ", "ana@pc ~/projetos/app (main)", "ana@pc:~$ ", " ~/src ", "$ ", "# ",
      "┌──(kali㉿kali)-[~]\n└─$ ".split("\n")[1],
    ]) {
      expect(looksLikeShellPrompt(p), JSON.stringify(p)).toBe(true);
    }
  });

  it("recusa REPLs, perguntas e pedidos de dado", () => {
    for (const p of [
      ">>> ", "... ", "mysql> ", "    -> ", "postgres=> ", "irb(main):001:0> ", "Do you want to continue? [Y/n] ", "Continue?", "Password: ",
      "Enter file name: ", "", "   ", "Proceed [y/N] ",
    ]) {
      expect(looksLikeShellPrompt(p), JSON.stringify(p)).toBe(false);
    }
  });
});
