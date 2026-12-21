FROM node:22-bookworm-slim

WORKDIR /workspace
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY packages/contracts packages/contracts
COPY packages/schemas packages/schemas
COPY apps/web apps/web
RUN npm run build --workspace=@marketpulse/contracts

EXPOSE 5173
CMD ["npm", "run", "dev", "--workspace=@marketpulse/web", "--", "--host", "0.0.0.0"]
