#!/usr/bin/env bash
# Fallback manual: construye api + web (linux/amd64) y las publica en Docker Hub.
#
# Camino oficial de prod: merge a main → workflow `.github/workflows/docker-publish.yml`.
# Usá este script solo si Actions no puede publicar (secrets caídos, hotfix local, etc.).
# Antes de correrlo: git checkout main && git pull — no publicar desde una feature.
#
# Uso (desde la raíz): ./scripts/build-and-push.sh
# Requiere: docker login con la cuenta aqozwave.
set -euo pipefail

cd "$(dirname "$0")/.."

# Cuenta de Docker Hub (la misma del portal viejo).
REGISTRY="aqozwave"
# Servidor Intel/AMD: el Mac Apple Silicon debe compilar para esta arquitectura.
PLATFORM="linux/amd64"
# Tag con fecha para poder volver a una versión anterior (rollback).
BUILD_ID="$(date +%Y%m%d-%H%M)"

API_IMAGE="$REGISTRY/wave-api"
WEB_IMAGE="$REGISTRY/wave-web"

echo "==> Build + push $API_IMAGE ($BUILD_ID)"
docker buildx build --platform "$PLATFORM" -f api/Dockerfile \
  -t "$API_IMAGE:latest" -t "$API_IMAGE:$BUILD_ID" --push .

echo "==> Build + push $WEB_IMAGE ($BUILD_ID)"
docker buildx build --platform "$PLATFORM" -f web/Dockerfile \
  -t "$WEB_IMAGE:latest" -t "$WEB_IMAGE:$BUILD_ID" --push .

echo ""
echo "Publicado en Docker Hub:"
echo "  $API_IMAGE:latest  y  :$BUILD_ID"
echo "  $WEB_IMAGE:latest  y  :$BUILD_ID"
echo ""
echo "En el servidor:"
echo "  docker compose -f docker-compose.deploy.yml pull"
echo "  docker compose -f docker-compose.deploy.yml up -d"
