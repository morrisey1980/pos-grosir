# syntax=docker/dockerfile:1.7
#
# Image produksi POS Grosir untuk demo di subpath
# https://agenticcoder.my.id/demo-vibeumkm-grosir
#
# Catatan basePath:
#   - `NEXT_PUBLIC_BASE_PATH` di-inline saat `next build` (ARG/ENV di stage builder).
#   - `output: "standalone"` menghasilkan server mandiri yang tetap menghormati
#     `basePath`; jangan menambahkan rewrite/strip prefix di reverse proxy.
#
# Struktur standalone: karena root proyek = root build context, hasil
# `.next/standalone/server.js` berada di ROOT, sehingga di image runner file
# utamanya ada di `/app/server.js` (bukan `/app/.next/standalone/server.js`).

FROM node:22-bookworm-slim AS base
ENV DEBIAN_FRONTEND=noninteractive \
    NEXT_TELEMETRY_DISABLED=1
# openssl dibutuhkan engine Prisma (libquery_engine-*openssl*), ca-certificates
# untuk TLS keluar (mis. bila kelak memanggil layanan HTTPS).
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ---------------------------------------------------------------------------
# deps: install deterministik (termasuk devDeps — dibutuhkan prisma CLI & tsx)
# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# ---------------------------------------------------------------------------
# builder: generate Prisma Client lalu build Next (standalone)
# ---------------------------------------------------------------------------
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Base path harus tersedia SAAT build agar ter-inline ke bundle client/middleware.
# Default kosong (dev/LAN). Compose demo mengisi /demo-vibeumkm-grosir.
ARG NEXT_PUBLIC_BASE_PATH=""
ENV NEXT_PUBLIC_BASE_PATH=${NEXT_PUBLIC_BASE_PATH}

# `prisma generate` tidak melakukan koneksi; nilai dummy hanya agar env
# datasource pada schema.prisma dapat di-resolve tanpa perlu DB sungguhan.
ENV DATABASE_URL="file:/tmp/build.db"

RUN npx prisma generate
RUN npm run build

# ---------------------------------------------------------------------------
# runner: runtime minimal, non-root (uid/gid 1001)
# ---------------------------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# User non-root khusus aplikasi (image node punya `node` uid 1000; sengaja beda).
RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs \
       --create-home --home-dir /home/nextjs --shell /usr/sbin/nologin nextjs

# `COPY .../standalone ./` menaruh server.js + node_modules tertrace di /app.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# Aset statis & public TIDAK ikut otomatis di standalone — salin eksplisit.
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Skema + seed (seed dijalankan oleh service `init`, bukan runtime app).
COPY --from=builder --chown=nextjs:nodejs /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder --chown=nextjs:nodejs /app/prisma/seed.ts ./prisma/seed.ts

# Jaga-jaga bila tracing Next tidak menyalin engine Prisma; timpa dengan
# salinan lengkap dari builder agar query engine SQLite pasti tersedia.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma/client ./node_modules/@prisma/client

# Direktori data default (di-mount volume ./data:/data saat runtime).
# .next/cache disiapkan agar runtime non-root tidak gagal bila Next menulis cache.
RUN mkdir -p /data /app/.next/cache \
    && chown -R nextjs:nodejs /data /app/.next

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
