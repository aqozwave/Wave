# Imagen de la API Wave (Express + Prisma). Build desde la raíz del monorepo:
#   docker build -f api/Dockerfile -t aqozwave/wave-api .

# Debian slim (no alpine): argon2 y el engine de Prisma traen binarios para glibc.
FROM node:22-bookworm-slim

# OpenSSL: lo exige el query engine de Prisma.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Solo manifiestos primero: la capa de npm ci se cachea si no cambian dependencias.
COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json
RUN npm ci -w @wave/api --include-workspace-root

COPY api api

WORKDIR /app/api
RUN npx prisma generate

ENV NODE_ENV=production
# Raíz de archivos subidos; en compose se monta el volumen wave_uploads acá.
ENV UPLOAD_ROOT=/app/uploads
RUN mkdir -p /app/uploads

EXPOSE 3000

# tsx ejecuta el TS directo (mismo runtime que npm start local); variables vía env_file del compose.
CMD ["npx", "tsx", "src/server.ts"]
