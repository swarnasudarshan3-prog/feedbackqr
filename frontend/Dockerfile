# syntax=docker/dockerfile:1
# ---------- Dev stage (used by docker-compose.dev.yml) ----------
FROM node:20-alpine AS dev
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "3000"]

# ---------- Build stage ----------
FROM node:20-alpine AS build
WORKDIR /app
# VITE_* values are baked into the bundle at build time (public values only, never secrets).
# Empty default = same-origin: the bundle uses relative /api/v1 and nginx proxies to the backend.
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---------- Runtime stage (default) ----------
FROM nginx:1-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:80/healthz || exit 1
CMD ["nginx", "-g", "daemon off;"]
