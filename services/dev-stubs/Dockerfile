# Build từ thư mục gốc repo: docker build -f services/dev-stubs/Dockerfile .
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY packages/registry-client ./packages/registry-client
COPY packages/service-kit ./packages/service-kit
COPY services/dev-stubs ./services/dev-stubs
WORKDIR /app/services/dev-stubs
EXPOSE 3000
USER node
CMD ["node", "index.js"]
