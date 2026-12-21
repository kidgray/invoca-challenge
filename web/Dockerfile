# Build context is the repo root: web imports the shared contracts from api/src/contracts.
FROM node:24-slim AS build
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/ ./
COPY api/src/contracts/ /app/api/src/contracts/
RUN npx ng build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /app/web/dist/web/browser /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
