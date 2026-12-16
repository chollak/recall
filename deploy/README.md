# Deploying Recall to the VPS

Each merge to `main` builds two Docker images from the same commit: `ghcr.io/chollak/recall:<sha>`
(Node: web, migrations) and `ghcr.io/chollak/recall-go:<sha>` (the Go backend). The deploy job then
joins the tailnet as an ephemeral `tag:ci` node, using Tailscale workload identity, so no key is
stored. It reaches the server over Tailscale SSH as `kapelka`, the same way finance-tracker deploys.

On the server, `deploy/deploy.sh <image>` pulls the image and starts the stack: Postgres,
migrations, web and `recall-go` (bot and background jobs). It waits for `/api/health`. If the new image is not healthy, it
returns to the last good image.

## Addresses

The server is closed to the internet, and Tailscale Funnel publishes the two apps:

| Port  | Service           | Why this port                                          |
| ----- | ----------------- | ------------------------------------------------------ |
| 443   | —                 | finance-tracker                                        |
| 8443  | bot (`recall-go`) | the Telegram webhook accepts only 443, 80, 88 and 8443 |
| 10000 | web               | one of the three ports Funnel allows                   |

Inside the server, everything listens on 127.0.0.1 only (3100 web, 3101 bot in `recall-go`), so ufw stays as it is.

## One-time setup

Run as root:

```sh
curl -fsSL https://get.docker.com | sh && usermod -aG docker kapelka && systemctl enable --now docker
tailscale funnel --bg --https=8443 http://127.0.0.1:3101 && tailscale funnel --bg --https=10000 http://127.0.0.1:3100
```

Then, as `kapelka`, create `~/recall/deploy/.env.production` from `.env.production.example` and
set its mode with `chmod 600`. Set these values:

- `BOT_WEBHOOK_URL=https://<server>.<tailnet>.ts.net:8443/telegram/webhook`
- `POSTGRES_PASSWORD`: generate it with `openssl rand -hex 24`.
- `TELEGRAM_BOT_TOKEN`: give the server its own bot token. A token works either by polling or by
  webhook, not both, so keep a separate dev bot for local runs.

In GitHub:

1. In Tailscale, add a trust credential for the repository `chollak/recall` (branch `main`, tag `tag:ci`).
2. Save its values as the repository secrets `TS_OAUTH_CLIENT_ID` and `TS_AUDIENCE`.
3. Set the repository variable `DEPLOY_ENABLED=true`. Until it is set, merges only build the image.
   A manual run of the workflow deploys regardless.

## Useful commands

All commands run on the server, in `~/recall/deploy`:

```sh
docker compose -f docker-compose.prod.yml --env-file .env.production ps
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f recall-go
docker compose -f docker-compose.prod.yml --env-file .env.production exec postgres pg_dump -U recall recall > backup.sql
```

## Old images

Each deploy keeps the 3 newest Recall images (plus the current and last good one) and removes
older ones; set `KEEP_IMAGES` to change that. Every image stays in GHCR, so a rollback can pull it.

## Backups

The `backup` service writes `recall-YYYY-MM-DD.dump` (pg_dump custom format) into the
`recall_backups` volume once a day and on every deploy, keeping 14 days. They live on the
same server, so they protect against a bad migration or a wrong delete, not against losing
the VPS: copy one off now and then.

```sh
c="docker compose -f docker-compose.prod.yml --env-file .env.production"
$c exec backup ls -lh /backups                                  # list
$c exec backup cat /backups/recall-2026-12-09.dump > ~/recall.dump   # copy out
# Restore (stops the apps, replaces the data):
$c stop web recall-go
$c exec -T backup pg_restore --clean --if-exists -h postgres -U recall -d recall < ~/recall.dump
$c start web recall-go
```
