# glibc (not alpine): @napi-rs/canvas ships a prebuilt binary for it.
# The Node version is the one in .nvmrc, which the CI reads: change both together.
# No BuildKit-only syntax here (no `RUN --mount`, no `# syntax=`): the backend's tests build this
# image with Testcontainers, whose docker-java uses the classic builder.
FROM node:26-slim

WORKDIR /app

# MALLOC_ARENA_MAX: glibc's per-thread arenas inflate the resident set of the renderer.
# pnpm 11+ only reads pnpm_config_* variables; the update notifier is noise in a build.
ENV NODE_ENV=production \
    MALLOC_ARENA_MAX=2 \
    pnpm_config_update_notifier=false \
    pnpm_config_store_dir=/pnpm-store

RUN npm install --global --force corepack@latest && \
    corepack enable

# Manifests only: the installs stay cached until a dependency changes. The dependencies are
# installed here, never copied from the host (the canvas binary is per platform).
COPY package.json pnpm-lock.yaml ./
RUN corepack install && \
    pnpm install --prod --frozen-lockfile && \
    rm -rf /pnpm-store

COPY styles/ ./styles/
COPY src/ ./src/

USER node
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node","src/server.ts"]
