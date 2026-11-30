# syntax=docker/dockerfile:1
# NyayaVoice: one Dockerfile, two runtime targets.
#   docker build --target api -t nyayavoice-api .
#   docker build --target web -t nyayavoice-web .
# docker-compose.yml wires them up with PostgreSQL.

# ---- dependencies (cached until a package.json or the lockfile changes)
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Dev dependencies are kept on purpose: the API runs TypeScript directly with tsx.
RUN npm ci --no-audit --no-fund

# ---- source
FROM deps AS source
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
COPY docker docker

# ---- web: build the static bundle
FROM source AS web-build
RUN cd apps/web && npx vite build

# ---- web runtime: nginx serves the bundle and proxies /api and /ws to the API
FROM nginx:1.27-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80

# ---- api runtime
FROM source AS api
# Evidence storage and generated seed audio are writable. Everything else stays root-owned.
RUN mkdir -p apps/api/storage apps/api/seed/audio secrets \
 && chown -R node:node apps/api/storage apps/api/seed/audio secrets \
 && chmod 700 secrets
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/api/health >/dev/null || exit 1
ENTRYPOINT ["sh", "/app/docker/api-entrypoint.sh"]

# ---- render: one service that is both API and web app (the default, last stage).
# Hosts like Render expose a single port, so the API serves the built bundle itself.
# docker compose names its targets (api, web) and never builds this stage.
FROM api AS render
COPY --from=web-build /app/apps/web/dist /app/apps/web/dist
ENV WEB_DIST_DIR=/app/apps/web/dist
