# syntax=docker/dockerfile:1
# CI reads the version of Node from this file, so it stands here exactly once.
FROM node:26-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS dev
# No source here: it arrives through the ./frontend bind mount.
EXPOSE 5173
CMD ["npm", "run", "dev"]

FROM base AS build
COPY . .
RUN npm run build

# "stable" moves along by itself, so every build has the latest fixes.
FROM nginx:stable-alpine-slim AS prod
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
COPY --chmod=0644 nginx.conf /etc/nginx/nginx.conf
COPY --from=build --chmod=u=rwX,go=rX /app/dist /usr/share/nginx/html
# The `nginx` account of the image. Any other works as well.
USER 101:101
EXPOSE 8080
# Not the entrypoint of the image, which wants to change files in /etc/nginx.
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
# -e, because nginx opens its log before it reads the configuration.
CMD ["nginx", "-e", "stderr", "-g", "daemon off;"]
