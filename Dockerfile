# syntax=docker/dockerfile:1

# --- build stage -------------------------------------------------------
# Installs full deps (including devDependencies — vite/svelte-kit are
# needed to build) and produces the adapter-node output in build/.
FROM node:20-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# --- runtime stage -------------------------------------------------------
# Only production dependencies + the built output + the files server.js
# actually needs at runtime (realtime/, server.js itself). No source .ts
# files, no devDependencies, no test files ship in the final image.
FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=build /app/build ./build
COPY --from=build /app/realtime ./realtime
COPY --from=build /app/server.js ./server.js

# Content folders — bind-mount your real wiki/source/raw over these at run
# time (see the `docker run -v` example in README.md); these empty dirs
# just mean the image still boots and shows the empty state if you forget.
RUN mkdir -p wiki source raw

# Runs as a non-root user — standard hardening, and there's no reason this
# process needs root.
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs sveltekit
USER sveltekit

EXPOSE 3000
ENV PORT=3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
