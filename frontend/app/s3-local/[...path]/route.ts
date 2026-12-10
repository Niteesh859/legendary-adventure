import https from "node:https";

// Local mode only. The local stack signs audio links for https://127.0.0.1:9297, which uses a self-signed
// certificate the browser will not accept. lib/backend.ts rewrites those links to /s3-local/..., and this route
// fetches them from the local S3 with the certificate check turned off, for this one host only.
const LOCAL_S3 = process.env.LOCAL_S3 || "https://127.0.0.1:9297";
const agent = new https.Agent({ rejectUnauthorized: false });

export async function GET(request: Request) {
  if (process.env.NEXT_PUBLIC_AUTH_MODE !== "local") {
    return new Response("Not found", { status: 404 });
  }
  const url = new URL(request.url);
  // Keep the path and query exactly as signed.
  const target = new URL(
    url.pathname.replace(/^\/s3-local/, "") + url.search,
    LOCAL_S3,
  );
  const range = request.headers.get("range");

  return new Promise<Response>((resolve) => {
    const req = https.get(
      target,
      { agent, headers: range ? { range } : {} },
      (res) => {
        const headers = new Headers();
        for (const name of [
          "content-type",
          "content-length",
          "content-range",
          "accept-ranges",
          "etag",
          "last-modified",
        ]) {
          const value = res.headers[name];
          if (typeof value === "string") headers.set(name, value);
        }
        const body = new ReadableStream({
          start(controller) {
            res.on("data", (chunk) =>
              controller.enqueue(new Uint8Array(chunk)),
            );
            res.on("end", () => controller.close());
            res.on("error", (err) => controller.error(err));
          },
        });
        resolve(new Response(body, { status: res.statusCode || 502, headers }));
      },
    );
    req.on("error", () =>
      resolve(new Response("Local S3 is not reachable", { status: 502 })),
    );
  });
}
