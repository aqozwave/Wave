# Imagen de la web Wave: compila React con Vite y la sirve con nginx. Build desde la raíz:
#   docker build -f web/Dockerfile -t aqozwave/wave-web .

# ── Etapa 1: build ──
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json
RUN npm ci -w @wave/web --include-workspace-root

COPY web web
RUN npm run build -w @wave/web

# ── Etapa 2: servir estáticos ──
FROM nginx:alpine

COPY --from=builder /app/web/dist /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
