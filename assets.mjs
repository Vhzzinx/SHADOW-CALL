export const pages = {
  '/': ['index.html','text/html'],
  '/style.css': ['style.css','text/css'],
  '/app.js': ['app.js','text/javascript'],
  '/media.js': ['media.js','text/javascript'],
};
export function headers(type) {
  return {'Content-Type':type+'; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-cache'};
}
