export default async (request) => {
  const url = new URL(request.url);
  if (url.hostname.toLowerCase() !== "admin.onvousramene.com") return;
  if (url.pathname === "/") return new URL("/administration.html", url);
  if (["/administration.html", "/reinitialiser-mot-de-passe.html", "/styles.css", "/script.js", "/service-worker.js"].includes(url.pathname) || url.pathname.startsWith("/assets/")) return;
  return new Response("Page introuvable.", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" },
  });
};

export const config = { path: "/*" };
