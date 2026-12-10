# Build context: target/container, written by scripts/build_container.cjs.
FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app
COPY server.js ./
USER node
EXPOSE 8080
CMD ["node", "server.js"]
