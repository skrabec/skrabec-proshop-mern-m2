# Create React App dev server. react-scripts@3.4.3 uses webpack 4, which cannot
# hash with OpenSSL 3, so this must stay on Node 16 or older.
FROM node:16-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm install

COPY . .

EXPOSE 3000

CMD ["npm", "start"]
