# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    E2E_SKIP_BROWSER_INSTALL=1

WORKDIR /app

# Install dependencies first for better layer caching.
# --ignore-scripts skips `prepare` (the UI build) until the sources are copied.
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts

# Copy the app and build the web UI, then drop dev-only dependencies.
COPY . .
RUN npm run build:web \
    && npm prune --omit=dev --ignore-scripts \
    && node node_modules/playwright/cli.js install --with-deps chromium \
    && chmod -R a+rX /ms-playwright \
    && rm -rf /var/lib/apt/lists/*

# Keep the database, artifacts and vault key together in /data.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    E2E_DATA_DIR=/data \
    XDG_CONFIG_HOME=/data/config

RUN mkdir -p /data && chown -R node:node /data
USER node

EXPOSE 4173
VOLUME ["/data"]

CMD ["node", "bin/cli.mjs"]
