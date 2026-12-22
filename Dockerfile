# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# npm skips an optional native package silently when its download fails, and the layer would then be cached without it.
# Check the ones the build needs on this image (musl), try again, and fail the step rather than keep a broken layer.
RUN a=$(node -p process.arch); for i in 1 2 3; do \
      npm ci --ignore-scripts \
        && [ -f "node_modules/@next/swc-linux-$a-musl/package.json" ] \
        && [ -f "node_modules/lightningcss-linux-$a-musl/package.json" ] \
        && [ -f "node_modules/@tailwindcss/oxide-linux-$a-musl/package.json" ] \
        && exit 0; \
      echo "npm ci left native packages out (attempt $i of 3)"; \
    done; exit 1

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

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
