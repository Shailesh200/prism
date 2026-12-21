FROM node:24 AS build
COPY package.json ./
FROM nginx:1 AS runtime
COPY --from=build /app /usr/share/nginx/html
