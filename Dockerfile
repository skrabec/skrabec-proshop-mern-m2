# Express API. Node 16 is the newest release that webpack 4 in react-scripts@3.4.3
# tolerates, so both images stay on the same major.
FROM node:16-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm install

COPY backend ./backend
COPY uploads ./uploads

EXPOSE 5000

CMD ["npm", "run", "server"]
