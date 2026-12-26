FROM node:22-bookworm-slim AS builder

WORKDIR /workspace
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

COPY packages/contracts packages/contracts
COPY packages/schemas packages/schemas
COPY apps/web apps/web
RUN npm run build --workspace=@marketpulse/contracts && npm run build --workspace=@marketpulse/web

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

USER root
COPY apps/web/docker/40-marketpulse-env.sh /docker-entrypoint.d/40-marketpulse-env.sh
COPY apps/web/docker/default.conf.template /etc/nginx/templates/default.conf.template
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-marketpulse-env.sh /etc/nginx/templates/default.conf.template \
  && chmod 0755 /docker-entrypoint.d/40-marketpulse-env.sh
COPY --from=builder /workspace/apps/web/dist /usr/share/nginx/html
USER 101

ENV API_PROXY_TARGET=http://api:3001
ENV DEFAULT_MARKET_SOURCE=fixture
ENV NGINX_ENVSUBST_FILTER=^API_PROXY_TARGET$

EXPOSE 5173
