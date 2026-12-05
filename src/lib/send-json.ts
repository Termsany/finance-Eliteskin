/** The one way the pages send JSON to the app's own routes (PUT/POST/PATCH with a JSON body). */
export const sendJson = (url: string, body: unknown, method: "PUT" | "POST" | "PATCH" = "PUT") =>
  fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
