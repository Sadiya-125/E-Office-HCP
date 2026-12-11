# Requisition Desk: one container, persistent data on a mounted volume at /data.
# Works on Railway, Render, Fly.io, Azure Container Apps, or any Docker host / on-prem server.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATA_DIR=/data \
    SCANNER_INBOX_DIR=/data/inbox \
    OCR_CACHE_DIR=/data/.ocr-cache \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app ./
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT}"]
