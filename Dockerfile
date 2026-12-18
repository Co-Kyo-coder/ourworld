FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html admin.html vite.config.js ./
COPY src ./src
COPY server/creator-view.js ./server/
COPY shared ./shared
COPY public ./public
RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server/*.js ./server/
COPY shared ./shared
COPY scripts/owmap.mjs ./scripts/
COPY docs/creator-kit/*.md docs/creator-kit/Stitched.owmap docs/creator-kit/NightMill.owmap ./docs/creator-kit/
RUN mkdir -p /app/server/data/maps && chown -R node:node /app/server/data
USER node
VOLUME ["/app/server/data/maps"]
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
