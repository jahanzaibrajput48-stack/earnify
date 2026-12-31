FROM node:20-bookworm-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:20-bookworm-slim AS server-deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

FROM node:20-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-deps /app/server/node_modules ./server/node_modules
COPY server/ ./server/
COPY downloads/ ./downloads/
COPY --from=web /app/web/dist/ ./releases/live/
RUN mkdir -p /app/server/uploads /app/server/backups
WORKDIR /app/server
EXPOSE 4000
CMD ["node", "src/index.js"]
