// FPL read proxy (edge). GET only, fixed path allowlist, numeric ids only, 60s CDN cache.
// The browser cannot call FPL directly (no CORS); nothing user-supplied reaches the upstream URL unchecked.
export const config = { regions: ["fra1"] };

const UPSTREAM = "https://fantasy.premierleague.com/api/";
const ID = "[1-9][0-9]{0,9}";
const ALLOW = [
  new RegExp(`^bootstrap-static/$`),
  new RegExp(`^fixtures/$`),
  new RegExp(`^event/${ID}/live/$`),
  new RegExp(`^leagues-classic/${ID}/standings/$`),
  new RegExp(`^entry/${ID}/$`),
  new RegExp(`^entry/${ID}/history/$`),
  new RegExp(`^entry/${ID}/event/${ID}/picks/$`),
];
const QUERY = new Set(["event", "page_standings"]); // values must be numeric

const json = (status: number, body: unknown, cache = "no-store") =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": cache, "access-control-allow-origin": "*" },
  });

// Node runtime in lhr1: FPL blocks the edge network (403). Bridge the node req/res to the fetch-style handler below.
import type { IncomingMessage, ServerResponse } from "node:http";
export default async function node(req: IncomingMessage, res: ServerResponse) {
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "rivals.seedlesslabs.xyz");
  const r = await handler(new Request(`https://${host}${req.url ?? "/"}`, { method: req.method }));
  res.statusCode = r.status;
  r.headers.forEach((v, k) => res.setHeader(k, v));
  res.end(Buffer.from(await r.arrayBuffer()));
}
async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" } });
  if (req.method !== "GET") return json(405, { error: "method" });
  const url = new URL(req.url);
  const raw = (url.searchParams.get("path") ?? "").replace(/^\/+|\/+$/g, "");
  const path = raw ? `${raw}/` : "";
  if (path.length > 80 || !ALLOW.some((r) => r.test(path))) return json(404, { error: "path" });
  const q = new URLSearchParams();
  for (const [k, v] of url.searchParams) {
    if (k === "path") continue;
    if (!QUERY.has(k) || !/^[0-9]{1,6}$/.test(v)) return json(400, { error: "query" });
    q.set(k, v);
  }
  const target = UPSTREAM + path + (q.size ? `?${q}` : "");
  const up = await fetch(target, { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", accept: "application/json, text/plain, */*", "accept-language": "en-GB,en;q=0.9" }, redirect: "manual" });
  if (!up.ok) {
    // FPL blocks cloud IPs at times (403). Fall back to the snapshot taken from a home connection.
    const key = (path + (q.size ? `?${q}` : "")).replace(/\/$/, "").replace(/[/?=&]/g, "_") + ".json";
    const snap = await fetch(`${url.origin}/fpl-snap/${key}`).catch(() => null);
    if (snap?.ok && (snap.headers.get("content-type") ?? "").includes("json"))
      return new Response(await snap.text(), {
        status: 200,
        headers: { "content-type": "application/json", "cache-control": "public, s-maxage=60", "access-control-allow-origin": "*", "x-fpl-source": "snapshot" },
      });
    return json(up.status === 404 ? 404 : 502, { error: "upstream", status: up.status });
  }
  const body = await up.text();
  if (body.length > 4_000_000) return json(502, { error: "size" });
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": "public, s-maxage=60, stale-while-revalidate=30",
      "access-control-allow-origin": "*",
    },
  });
}
