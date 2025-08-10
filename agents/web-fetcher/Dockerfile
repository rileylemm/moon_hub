FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --only=production || npm install --omit=dev
COPY . .
CMD ["node", "index.js"] 