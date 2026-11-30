# Build từ thư mục gốc repo: docker build -f services/order/Dockerfile .
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY packages/registry-client ./packages/registry-client
COPY packages/service-kit ./packages/service-kit
COPY services/order/package*.json ./services/order/
WORKDIR /app/services/order
RUN npm install --omit=dev --no-audit --no-fund
COPY services/order ./
EXPOSE 3000
USER node
CMD ["node", "index.js"]
