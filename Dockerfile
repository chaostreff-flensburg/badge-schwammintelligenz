# Statische Web-Steuerung (web/) für Coolify oder jeden anderen Docker-Host.
# Stufe 1 baut TypeScript/SCSS mit Vite, Stufe 2 liefert nur die statischen Dateien per nginx aus.
FROM node:22-alpine AS build
# Gleiche Ordnerstruktur wie im Repo, der Web-Build liest ../firmware (Changelog und Version).
WORKDIR /app/web
# pnpm kommt über Corepack aus node:22 in der Version aus "packageManager" in package.json.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY firmware/CHANGELOG.yml firmware/version.h ../firmware/
COPY web/ ./
RUN pnpm run build

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
