<!-- SPDX-License-Identifier: MPL-2.0 -->

# Roteiro opcional: o reinício de verdade (Fase 10b, P6b)

Código e roteiro descartáveis (N33). **Nenhum agente roda isto**: é do dono, numa máquina dele ou numa VM, e é opcional. O que a CI prova está em [docs/reference/phase10b-acceptance.md](../../docs/reference/phase10b-acceptance.md): o workflow `dist-no-session.yml` simula o boot (reinicia o gerenciador de usuário, `schtasks /Run`, `launchctl kickstart`), mas um runner **não reinicia**, então o gatilho de inicialização do sistema e o "ninguém entrou" depois de um reboot de verdade ficam **[N]** até este roteiro. Sem download agora (N304): só o que o repositório e o sistema já têm.

Legenda: **[V]** verificado localmente; **[S]** fonte secundária; **[N]** não confirmado; **[proposta]** escolha do Claude.

Resultado: **[N]** até o dono rodar. Nada aqui foi executado por um agente.

## O que cada etapa prova

Um roteiro por sistema, todos com a mesma forma: instalar em modo `boot`, selar a senha, **reiniciar a máquina sem entrar na sessão**, esperar, e olhar de fora (outra máquina, ou depois de entrar) o que o daemon fez sozinho. Os quatro sinais são os do workflow: o cofre abriu pela credencial do serviço, a agenda que venceu disparou, a reconciliação retomou o que estava no meio e a notificação saiu.

## Linux (a máquina do dono ou uma VM)

Escolha o escopo: `service.linux_scope: user_linger` (o padrão) ou `system`.

```bash
# 1. a configuração e o serviço (o instalador faz o mesmo: install.sh --service boot)
ot service install --autostart boot --config-only
printf '%s\n' '<a senha mestra do cofre>' | ot vault seal --password-stdin   # a senha não vai ao histórico: use um arquivo ou o terminal
ot service install            # pede o administrador pela service.elevate

# 2. deixe uma agenda vencendo durante o reinício (por exemplo, daqui a 10 minutos) e uma peça no meio
# 3. reinicie e NÃO entre na sessão por uns 5 minutos
sudo systemctl reboot

# 4. de outra máquina (ssh), ou depois de entrar:
ot service status             # o serviço está instalado e ativo? (o cofre: o log, abaixo)
journalctl --user -u otheater-daemon --since "-15min"     # (escopo system: sudo journalctl -u otheater-daemon)
```

O que olhar **[proposta]**: `vault.unlocked` com o mecanismo `systemd-creds` no log de eventos; `schedule.fired` da agenda; `daemon.recovered` com a peça em `playsResumed`; a notificação no canal que você configurou. Se o cofre estiver trancado, o log traz `vault_credential_missing` ou `vault_credential_failed` (`daemon.notice`) e o daemon sobe trancado: guarde a mensagem.

## Windows

[`windows-roteiro.ps1`](windows-roteiro.ps1) tem o modo `boot` **[proposta]**: cria uma tarefa de teste com o gatilho de inicialização e o principal S4U (sem senha guardada), você reinicia sem entrar, depois entra e roda `-Modo verificar`, que lê o que a tarefa gravou (usuário, sessão, hora do boot, os três clientes) e apaga a tarefa.

```powershell
cd spikes\no-session
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-roteiro.ps1 -Modo boot
# reinicie e não entre por uns 5 minutos; depois:
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-roteiro.ps1 -Modo verificar
```

Para o produto de verdade (o serviço do OTheater, não a tarefa de teste), é o mesmo do Linux: `ot service install --autostart boot`, `ot vault seal` e reiniciar. O DPAPI sob o S4U (R2) é o que a CI do Windows mede no runner e este roteiro mede na sua máquina **[N]**.

## macOS

```bash
ot service install --autostart boot --config-only
printf '%s\n' '<a senha mestra do cofre>' | ot vault seal --password-stdin   # Keychain do sistema (pede o administrador)
ot service install            # LaunchDaemon em /Library/LaunchDaemons (pede o administrador)
sudo shutdown -r now          # e não entre na sessão por uns 5 minutos
```

Depois, de outra máquina por `ssh`: `sudo launchctl print system/com.otheater.daemon | head -20` e o `daemon.log` na pasta de dados. A FileVault pode pedir a senha antes do boot completar; num Mac com FileVault ligada o daemon só sobe depois do primeiro desbloqueio do disco **[N]**.

## Limpeza

`ot service uninstall` (desfaz o `linger`, remove a unidade ou a tarefa) e `ot vault seal --remove` (esquece a senha selada). Nenhum dos dois apaga a pasta de dados.
