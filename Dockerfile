FROM node:22-alpine
# su-exec: start as root only to hand /data to the node user (a volume made by an older setup,
# or by root, may belong to root), then run the server as node.
RUN apk add --no-cache su-exec
WORKDIR /app
COPY package.json server.js plan.js ./
COPY public ./public
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
RUN mkdir -p /data && chown -R node:node /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["sh", "-c", "mkdir -p \"$DATA_DIR\" && chown -R node:node \"$DATA_DIR\" && exec su-exec node node server.js"]
