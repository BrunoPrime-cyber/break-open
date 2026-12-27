FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server server
COPY public public
ENV HOST=0.0.0.0 NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "server/app.js"]
