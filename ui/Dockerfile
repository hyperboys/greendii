FROM node:22-bookworm-slim AS build
WORKDIR /app/ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci

# Shared Accounting components must resolve the same React instance as Sales.
RUN ln -s /app/ui/node_modules /app/node_modules
COPY accounting-ui/src/ /app/accounting-ui/src/
COPY ui/next-env.d.ts ui/next.config.mjs ui/postcss.config.js ui/tailwind.config.ts ui/tsconfig.json ./
COPY ui/public/ ./public/
COPY ui/src/ ./src/
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SALE_UI_URL
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app/ui
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/ui/.next ./.next
COPY --from=build /app/ui/node_modules ./node_modules
COPY --from=build /app/ui/public ./public
COPY --from=build /app/ui/package.json /app/ui/next.config.mjs ./
USER node
EXPOSE 3000
CMD ["npm", "start"]
