# sshd descartável para testes de integração. Credenciais de teste, nunca usar fora daqui.
FROM alpine:3.20
RUN apk add --no-cache openssh bash \
 && adduser -D -s /bin/bash tester \
 && echo "tester:tester-pass" | chpasswd \
 && mkdir -p /home/tester/.ssh && chown tester:tester /home/tester/.ssh && chmod 700 /home/tester/.ssh \
 && sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication yes/; s/^#\?AllowTcpForwarding.*/AllowTcpForwarding yes/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config \
 && printf 'MaxStartups 500:30:1000\nMaxSessions 100\n' >> /etc/ssh/sshd_config
COPY entrypoint.sh /entrypoint.sh
EXPOSE 22
ENTRYPOINT ["/entrypoint.sh"]
