FROM node:22-bookworm-slim AS builder

WORKDIR /workspace
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

COPY packages/contracts packages/contracts
COPY apps/api apps/api
COPY packages/schemas packages/schemas
RUN npm run build --workspace=@marketpulse/contracts && npm run build --workspace=@marketpulse/api

FROM node:22-bookworm-slim AS deps

WORKDIR /workspace
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --omit=dev --workspace=@marketpulse/contracts --workspace=@marketpulse/api

FROM node:22-bookworm-slim AS runtime

WORKDIR /workspace
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

COPY --from=deps /workspace/node_modules ./node_modules
COPY --from=deps /workspace/apps/api/node_modules apps/api/node_modules
COPY package.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY apps/api/package.json apps/api/package.json
COPY --from=builder /workspace/packages/contracts/dist packages/contracts/dist
COPY --from=builder /workspace/apps/api/dist apps/api/dist
COPY packages/schemas packages/schemas
COPY fixtures/market/mp-02-synthetic.json fixtures/market/mp-02-synthetic.json

USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/server.js"]
