FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server.mjs camera.html sender.js ./
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
USER node
CMD ["node", "server.mjs"]
