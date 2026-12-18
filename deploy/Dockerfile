FROM node:24-bookworm-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/agent/package.json packages/agent/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
RUN pnpm --filter @guangmo/api deploy --legacy --prod /out/api \
 && pnpm --filter @guangmo/worker deploy --legacy --prod /out/worker
RUN test -f /out/api/dist/main.js \
 && test -f /out/api/node_modules/@guangmo/database/dist/migrate.js \
 && test -d /out/api/node_modules/@guangmo/database/drizzle/meta \
 && test -f /out/worker/dist/main.js \
 && test -f /out/worker/node_modules/@guangmo/agent/dist/index.js

FROM node:24-bookworm-slim AS api
RUN apt-get -o Acquire::Retries=4 update \
 && apt-get -o Acquire::Retries=4 install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/* && ffprobe -version
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/api/node_modules ./node_modules
COPY --from=build --chown=node:node /out/api/package.json ./package.json
COPY --from=build --chown=node:node /out/api/dist ./dist
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]

FROM node:24-bookworm-slim AS media-tools
RUN apt-get -o Acquire::Retries=4 update \
 && apt-get -o Acquire::Retries=4 install -y --no-install-recommends python3 python3-venv ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/media \
 && echo 'yt-dlp==2026.12.12 --hash=sha256:76b13e5485f34841bf10807be1103bb9d8e0551c0aef9aedbfd0e8eb69d9d974' > /tmp/media.txt \
 && /opt/media/bin/pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: --require-hashes -r /tmp/media.txt \
 && ln -s /opt/media/bin/yt-dlp /usr/local/bin/yt-dlp \
 && rm /tmp/media.txt
USER node
RUN yt-dlp --version && ffmpeg -version && ffprobe -version

FROM media-tools AS worker
COPY deploy/tiktok.py /opt/media/tiktok.py
USER root
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/worker/node_modules ./node_modules
COPY --from=build --chown=node:node /out/worker/package.json ./package.json
COPY --from=build --chown=node:node /out/worker/dist ./dist
USER node
CMD ["node", "dist/main.js"]

FROM caddy:2-alpine AS web
COPY --from=build /workspace/apps/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
