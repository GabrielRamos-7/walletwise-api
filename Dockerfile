# One image for three jobs: the API (default), the worker
# (node --import tsx lib/worker.ts) and migrations (npx prisma migrate deploy).
FROM node:24-slim

# Prisma's migration engine needs OpenSSL, which slim images leave out.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .
# Doesn't connect to a database.
RUN npx prisma generate

USER node
EXPOSE 5000

# Not through npm, which would get in the way of the stop signal.
CMD ["node", "--import", "tsx", "src/index.ts"]
