# Manga & Books Portal — container for Google Cloud Run (or any Node host)
FROM node:22-slim

WORKDIR /app

COPY package.json pnpm-lock.yaml .npmrc ./
RUN corepack enable && corepack prepare pnpm@11.28.5 --activate && pnpm install --frozen-lockfile

COPY server ./server
COPY public ./public
COPY scripts ./scripts
RUN node scripts/flatten.mjs

ENV PORT=8080
ENV DATA_DIR=/data
EXPOSE 8080

CMD ["node", "server/index.js"]
