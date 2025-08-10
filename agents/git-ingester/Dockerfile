FROM node:20-alpine
RUN apk add --no-cache git
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --only=production || npm install --omit=dev
COPY . .
VOLUME ["/data/git_cache"]
CMD ["node", "index.js"] 