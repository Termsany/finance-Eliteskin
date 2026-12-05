/** The one way the pages send JSON to the app's own routes (PUT/POST/PATCH/DELETE with a JSON body). */
export const sendJson = (url: string, body: unknown, method: "PUT" | "POST" | "PATCH" | "DELETE" = "PUT") =>
  fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
