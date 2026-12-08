# syntax=docker/dockerfile:1.7
# Una imagen por app del monorepo:
#   docker build --target agent .
#   docker build --target dashboard .

ARG NODE_IMAGE=node:26.14.0-trixie-slim

# ---------- base: Node + pnpm ----------
FROM ${NODE_IMAGE} AS base
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@11.29.0 && npm cache clean --force
WORKDIR /app

FROM base AS source
COPY . .

# ---------- agente eve ----------
FROM source AS agent-build
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@eveproy/agent..."
RUN pnpm --filter @eveproy/agent build

FROM source AS agent-deps
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@eveproy/agent..."

FROM ${NODE_IMAGE} AS agent
# ffmpeg convierte las notas de voz de Telegram (OGG/Opus) a WAV para la transcripción.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3000 AGENT_WORKSPACE=/data/workspace
WORKDIR /app
COPY --from=agent-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=agent-deps --chown=node:node /app/packages/core ./packages/core
COPY --from=agent-deps --chown=node:node /app/apps/agent ./apps/agent
COPY --from=agent-build --chown=node:node /app/apps/agent/.output ./apps/agent/.output
COPY --chmod=755 docker/agent-entrypoint.sh /usr/local/bin/agent-entrypoint
RUN mkdir -p /data/workspace && chown -R node:node /data
USER node
WORKDIR /app/apps/agent
EXPOSE 3000
VOLUME ["/data/workspace"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/eve/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["agent-entrypoint"]

# ---------- dashboard Next.js ----------
FROM source AS dashboard-build
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@eveproy/dashboard..."
RUN pnpm --filter @eveproy/dashboard build

FROM ${NODE_IMAGE} AS dashboard
ENV NODE_ENV=production PORT=3001 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=dashboard-build --chown=node:node /app/apps/dashboard/.next/standalone ./
COPY --from=dashboard-build --chown=node:node /app/apps/dashboard/.next/static ./apps/dashboard/.next/static
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/dashboard/server.js"]
