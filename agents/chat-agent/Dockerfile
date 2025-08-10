FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --production || (echo "No lockfile, installing anyway" && npm install --production)
COPY index.js ./
ENV NODE_ENV=production
CMD ["node", "index.js"] 