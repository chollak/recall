# Deploying Recall to a VPS

Each merge to `main` builds one Docker image, `ghcr.io/chollak/recall:<sha>`. The deploy job then
restarts the stack on the VPS over SSH. The stack runs Postgres, migrations, web, bot, worker and,
optionally, Caddy for HTTPS.

## One-time server setup

1. Install Docker with the compose plugin.
2. Create a deploy user (or use an existing one) that can run `docker`.
3. Add the deploy public key to that user's `~/.ssh/authorized_keys`.
4. Create `~/recall/deploy/.env.production` from `.env.production.example` and fill it in. Set its
   mode with `chmod 600`. Generate the Postgres password with `openssl rand -hex 24`.
5. Point an A record for `RECALL_DOMAIN` at the server.
6. Choose how HTTPS is served:
   - Ports 80 and 443 are free: run `echo "--profile proxy" > ~/recall/deploy/.compose-profiles`.
     Caddy then gets certificates by itself.
   - Another proxy already serves 80 and 443: point it at the two local ports instead.
     - `/telegram/*` goes to `127.0.0.1:3101`.
     - Everything else goes to `127.0.0.1:3100`.

## GitHub settings

Add these repository secrets, under the `production` environment:

| Secret            | Value                                             |
| ----------------- | ------------------------------------------------- |
| `VPS_HOST`        | server IP or hostname                             |
| `VPS_USER`        | deploy user                                       |
| `VPS_SSH_KEY`     | the deploy private key                            |
| `VPS_KNOWN_HOSTS` | the output of `ssh-keyscan <VPS_HOST>`            |

Then set the repository variable `DEPLOY_ENABLED=true`. Until it is set, merges only build the image.

## Telegram webhook

The bot registers the webhook itself when it starts, when `BOT_WEBHOOK_URL` is set. Use a separate
bot token for local development, because a token cannot do polling and a webhook at the same time.

## Useful commands

All commands run on the server, in `~/recall/deploy`:

```sh
docker compose -f docker-compose.prod.yml --env-file .env.production ps
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f worker
docker compose -f docker-compose.prod.yml --env-file .env.production exec postgres pg_dump -U recall recall > backup.sql
```
