FROM node:20-alpine
WORKDIR /app
COPY packages/service-kit ./packages/service-kit
COPY services/ecommerce-demo ./services/ecommerce-demo
RUN mkdir /app/data && chown node:node /app/data
USER node
CMD ["node", "services/ecommerce-demo/index.js"]
