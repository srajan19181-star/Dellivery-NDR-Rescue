FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY config ./config
RUN mkdir data && chown node data
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
