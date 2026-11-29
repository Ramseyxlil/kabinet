# Images for the local dev stack (docker compose). Not used for production deploys.

# Workspace with every package installed and the Prisma client generated.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS workspace
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PUPPETEER_SKIP_DOWNLOAD=1
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY api/package.json api/
COPY functions/package.json functions/
COPY admin/package.json admin/
COPY site/package.json site/
RUN pnpm install --frozen-lockfile
COPY api api
COPY functions functions
COPY admin admin
COPY site site
COPY dev dev
RUN pnpm --filter @kabinet/api run generate \
 && node site/build.mjs \
 && mkdir -p /repo/.public && cp -r site/dist /repo/.public/site

# API: the same Fastify app as production, with local fakes. Serves the site on /.
FROM workspace AS api
ENV NODE_ENV=development KABINET_LOCAL=1 STATIC_ROOT=/repo/.public
EXPOSE 8080
CMD ["node", "--import", "tsx", "api/src/dev/server.ts"]

# Mission control with hot reload (Vite), proxying /api to the API container.
FROM workspace AS admin
EXPOSE 5173
CMD ["pnpm", "--filter", "@kabinet/admin", "exec", "vite", "--host", "0.0.0.0", "--port", "5173"]

# Fake Greenbook and NAFDAC alerts.
FROM workspace AS sources
EXPOSE 8090
CMD ["node", "dev/sources/server.mjs"]

# Default: the local Functions runner. The same functions and fakes, with timers on their schedules,
# HTTP functions on /api/<route> and in-memory durable orchestrations. Any CPU, starts in seconds.
FROM workspace AS functions-runner
RUN node dev/functions-runner/build.mjs
ENV NODE_ENV=development KABINET_LOCAL=1 PORT=80 FIXTURE_PACKS_DIR=/repo/api/test/fixtures/packs
EXPOSE 80
CMD ["node", "dev/functions-runner/dist/main.mjs"]

# Function App bundle with the local entry point, for the real host below.
FROM workspace AS functions-build
RUN node functions/scripts/build.mjs --local

# Optional: the real Azure Functions host (LOCAL_FUNCTIONS_TARGET=functions). amd64 only: it runs on
# x86 and under Rosetta on Apple Silicon, but crashes under QEMU emulation on ARM Linux and Windows.
FROM --platform=linux/amd64 mcr.microsoft.com/azure-functions/node:4-node22 AS functions
ENV AzureWebJobsScriptRoot=/home/site/wwwroot \
    AzureFunctionsJobHost__Logging__Console__IsEnabled=true \
    FUNCTIONS_WORKER_RUNTIME=node \
    AzureWebJobsSecretStorageType=files \
    NODE_ENV=development KABINET_LOCAL=1 \
    FIXTURE_PACKS_DIR=/home/site/fixtures/packs
COPY --from=functions-build /repo/functions/.out /home/site/wwwroot
COPY --from=functions-build /repo/api/test/fixtures/packs /home/site/fixtures/packs
COPY dev/functions-secrets/host.json /azure-functions-host/Secrets/host.json
