# One image for every app: web (Next.js), bot and worker (tsx), plus migrations.
# The compose file picks the command per service.
FROM node:22-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

# Dependencies first, so code changes reuse the cached install layer.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/web/package.json apps/web/
COPY apps/bot/package.json apps/bot/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/ai/package.json packages/ai/
COPY packages/core/package.json packages/core/
COPY packages/observability/package.json packages/observability/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

COPY . .
# The build needs no secrets: the web reads env lazily at request time.
RUN TELEGRAM_BOT_USERNAME=build DATABASE_URL=postgres://build@localhost/build \
    pnpm --filter @recall/web build

ENV NODE_ENV=production
USER node
CMD ["pnpm", "--filter", "@recall/web", "start"]
