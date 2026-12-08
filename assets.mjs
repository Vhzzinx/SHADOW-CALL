export const pages = {
  '/': ['index.html','text/html'],
  '/banner-shadow.webp': ['banner-shadow.webp','image/webp'],
  '/noite-shadow.webp': ['noite-shadow.webp','image/webp'],
  '/simbolo-shadow.svg': ['simbolo-shadow.svg','image/svg+xml'],
  '/style.css': ['style.css','text/css'],
  '/app.js': ['app.js','text/javascript'],
  '/media.js': ['media.js','text/javascript'],
};
export function headers(type) {
  return {'Content-Type':type+'; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-cache'};
}
