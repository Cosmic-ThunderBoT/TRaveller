# TRaveller API image. Built from the repository root so the build can see apps/api.
# The admin dashboard is served by the API from apps/api/public/admin (built with `npm run build:admin`).
FROM node:22-slim
WORKDIR /app
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --omit=dev
COPY apps/api/ ./
EXPOSE 4000
CMD ["node", "scripts/docker-start.js"]
