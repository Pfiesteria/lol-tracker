# syntax=docker/dockerfile:1
# The API, also used to run database migrations (see infra/docker-compose.yml).
# Build from the repo root: docker build -f apps/api/Dockerfile .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Prisma's engines need OpenSSL to pick the right build.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
# Dependencies first, so source changes don't reinstall them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/contracts/package.json packages/contracts/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @app/api...
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter @repo/db generate && pnpm --filter @app/api build
# A copy of the API with production dependencies only. The Prisma client is
# generated again inside it, next to the copied @repo/db package.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm --filter @app/api deploy --prod --legacy /out \
  && cp -r apps/api/dist /out/dist \
  && cd /out/node_modules/@repo/db && ./node_modules/.bin/prisma generate

FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main"]
