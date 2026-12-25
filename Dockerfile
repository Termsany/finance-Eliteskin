# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# npm skips an optional native package silently when it cannot be downloaded or unpacked, and the layer would then be
# cached without it. Load the ones the build needs on this image (musl), try again, and fail the step — showing the
# package folder and the free space — rather than keep a broken layer.
RUN a=$(node -p process.arch); for i in 1 2 3; do \
      npm ci --ignore-scripts \
        && node -e "for (const p of ['@next/swc-linux-', 'lightningcss-linux-', '@tailwindcss/oxide-linux-']) require(p + process.arch + '-musl')" \
        && exit 0; \
      echo "npm ci left native packages out or unusable (attempt $i of 3)"; \
      ls -la "node_modules/@next/swc-linux-$a-musl" "node_modules/lightningcss-linux-$a-musl" "node_modules/@tailwindcss/oxide-linux-$a-musl" || true; df -h /app /tmp || true; \
    done; exit 1

# The build runs on top of the dependency stage itself, not on a copy of its node_modules: the copy was one more cached
# layer, and a damaged copy in the server's build cache kept every later build from loading the packages checked above.
FROM deps AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
# file tracing copies the whole project into the output; what the app never reads at run time stays out of the server image
RUN npm run build && cd .next/standalone && rm -rf src tests deploy backups Dockerfile docker-compose.yml CLAUDE.md AGENTS.md README.md

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3200 HOSTNAME=0.0.0.0
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/migrations ./migrations
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs /app/scripts/import-legacy.mjs /app/scripts/restore-backup.mjs /app/scripts/docker-start.sh ./scripts/
# writable dir for the daily backups volume (so the non-root user can write to it)
RUN mkdir -p /app/backups && chown nextjs:nodejs /app/backups
USER nextjs
EXPOSE 3200
# migrations must succeed before the server starts; the server is exec'd (see scripts/docker-start.sh)
CMD ["sh", "scripts/docker-start.sh"]
