FROM node:22.13-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY README.md ROADMAP.md llms.txt ./
ENV PORT=3000 HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "src/index.js", "--web"]
