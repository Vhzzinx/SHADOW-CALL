FROM node:24-alpine
WORKDIR /app
COPY *.js *.mjs *.sql *.html *.css *.webp *.svg ./
ENV HOST=0.0.0.0 PORT=3780 DB_PATH=/data/rooms.sqlite TRUST_PROXY=1
CMD ["node","serve.mjs"]

