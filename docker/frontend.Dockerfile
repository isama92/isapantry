# syntax=docker/dockerfile:1
FROM node:26-alpine AS dev
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
# No source here: it arrives through the ./frontend bind mount.
EXPOSE 5173
CMD ["npm", "run", "dev"]
