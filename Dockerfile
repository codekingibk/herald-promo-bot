# syntax=docker/dockerfile:1

FROM node:20.20.0-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY scripts ./scripts
COPY src ./src
RUN npm run build:server && npm prune --omit=dev

FROM node:20.20.0-alpine
WORKDIR /app
LABEL org.opencontainers.image.source="https://github.com/codekingibk/herald-promo-bot"
ENV NODE_ENV=production
ENV PORT=10000
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
EXPOSE 10000
CMD ["node", "dist/server.cjs"]
