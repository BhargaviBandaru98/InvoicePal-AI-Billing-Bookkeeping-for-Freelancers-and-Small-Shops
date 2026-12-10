# One image, two processes: the API (default) and the worker
#   API:    docker run <image>
#   Worker: docker run <image> node dist/worker/main.js
# Build from the repo root: docker build -f services/api/Dockerfile .

FROM node:24-bookworm-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY services/api/package.json services/api/
RUN npm ci --workspace services/api --include-workspace-root=false
COPY services/api services/api
RUN npm run build --workspace services/api

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json package-lock.json ./
COPY services/api/package.json services/api/
RUN npm ci --workspace services/api --include-workspace-root=false --omit=dev && npm cache clean --force
COPY --from=build /repo/services/api/dist services/api/dist
WORKDIR /repo/services/api
USER node
EXPOSE 8080
CMD ["node", "dist/http/server.js"]
