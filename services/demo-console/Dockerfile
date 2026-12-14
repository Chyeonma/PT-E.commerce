FROM node:20-alpine
WORKDIR /app
COPY packages/service-kit ./packages/service-kit
COPY services/demo-console ./services/demo-console
USER node
CMD ["node", "services/demo-console/server.js"]
