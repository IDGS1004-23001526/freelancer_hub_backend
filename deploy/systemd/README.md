# Pruebas SLA programadas (systemd --user)

Ejecutan `tests/sla/sla-suite.ts` contra producción y escriben `logs/sla/YYYY-MM-DD.jsonl` + `summary-YYYY-MM-DD.jsonl`.

| Timer | Frecuencia | Modo |
|---|---|---|
| `freelancerhub-sla-availability.timer` | cada 5 min | `availability` (sin crear datos) |
| `freelancerhub-sla-full.timer` | cada hora, minuto :02 | `full` (flujo de negocio completo) |

Instalación en el servidor (requiere `loginctl enable-linger $USER`):

```bash
cp deploy/systemd/freelancerhub-sla* ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now freelancerhub-sla-availability.timer freelancerhub-sla-full.timer
```

Consulta:

```bash
systemctl --user list-timers 'freelancerhub-sla*'
journalctl --user -u 'freelancerhub-sla@*' -n 100
node_modules/.bin/tsx tests/sla/sla-report.ts            # histórico por módulo
node_modules/.bin/tsx tests/sla/sla-report.ts 2026-12-01 # un día
```

## Alertas

La suite registra cambios de estado por módulo en `logs/sla/alerts.jsonl`:
- `DEGRADADO`: el módulo dejó de cumplir el SLO.
- `RECUPERADO`: el módulo vuelve a cumplirlo; incluye `durationMin`, que sirve para calcular el MTTR.

Solo avisa cuando cambia el estado, no en cada corrida.

Para recibir el aviso en Discord (Canal > Editar > Integraciones > Webhooks):

```bash
echo 'SLA_ALERT_WEBHOOK_URL=https://discord.com/api/webhooks/...' > ~/.config/freelancerhub-sla.env
chmod 600 ~/.config/freelancerhub-sla.env
```
