# The web app (Next.js standalone) plus the database migrations; the bot and background jobs
# are the Go program (go/Dockerfile). The compose file picks the command per service. Production runs plain `node`: no pnpm, tsx,
# dev dependencies or sources in the final image.
FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# Dependencies first, so code changes reuse the cached install layer.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/ai/package.json packages/ai/
COPY packages/core/package.json packages/core/
COPY packages/observability/package.json packages/observability/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# The build needs no secrets: the web reads env lazily at request time.
RUN TELEGRAM_BOT_USERNAME=build DATABASE_URL=postgres://build@localhost/build \
    pnpm --filter @recall/web build && node scripts/bundle-server.mjs
# Flat production node_modules for the bundled migrations.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --config.node-linker=hoisted --config.inject-workspace-packages=true \
      deploy --filter @recall/db --prod /deploy/db

FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/chollak/recall
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /deploy/db/node_modules ./node_modules
COPY --from=build /repo/packages/db/dist ./packages/db/dist
COPY --from=build /repo/packages/db/drizzle ./packages/db/drizzle
# Next standalone lives in /app/web. Packages it does not trace, such as the pino transport
# @logtail/pino, resolve one level up, from /app/node_modules.
COPY --from=build /repo/apps/web/.next/standalone ./web
COPY --from=build /repo/apps/web/.next/static ./web/apps/web/.next/static
USER node
CMD ["node", "web/apps/web/server.js"]
