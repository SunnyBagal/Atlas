FROM node:24-bookworm-slim AS build
WORKDIR /web
COPY apps/web .
RUN npm install --global pnpm@12.31.0 && pnpm install --frozen-lockfile && pnpm build
FROM nginx:alpine
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html
