import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";

const CANDIDATES = ["massa", "pichetto", "moreno", "ninguno"];
const TZ = "-03:00"; // Argentina

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function authorized(req) {
  const key = process.env.ADMIN_KEY;
  const given = req.headers.get("x-admin-key") || "";
  if (!key || !given) return false;
  const a = Buffer.from(key), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function allVotes(store) {
  const rows = [];
  for (const id of CANDIDATES) {
    for await (const page of store.list({ prefix: `votes/${id}/`, paginate: true })) {
      const items = await Promise.all(
        page.blobs.map(async (b) => {
          const v = await store.get(b.key, { type: "json" });
          return { candidate: id, ts: v && v.ts ? v.ts : null };
        })
      );
      rows.push(...items);
    }
  }
  return rows;
}

export default async (req) => {
  if (!process.env.ADMIN_KEY) return json({ error: "Falta configurar ADMIN_KEY en Netlify" }, 503);
  if (!authorized(req)) return json({ error: "Clave incorrecta" }, 401);

  const store = getStore({ name: "encuesta", consistency: "strong" });
  const url = new URL(req.url);

  if (req.method === "GET") {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const fromTs = from ? new Date(`${from}T00:00:00${TZ}`).getTime() : -Infinity;
    const toTs = to ? new Date(`${to}T23:59:59.999${TZ}`).getTime() : Infinity;

    const rows = (await allVotes(store)).filter((r) => r.ts === null || (r.ts >= fromTs && r.ts <= toTs));
    const counts = Object.fromEntries(CANDIDATES.map((c) => [c, 0]));
    const byDay = {};
    for (const r of rows) {
      counts[r.candidate]++;
      const day = r.ts
        ? new Date(r.ts - 3 * 3600 * 1000).toISOString().slice(0, 10)
        : "sin fecha";
      byDay[day] = byDay[day] || Object.fromEntries(CANDIDATES.map((c) => [c, 0]));
      byDay[day][r.candidate]++;
    }

    if (url.searchParams.get("format") === "csv") {
      const lines = ["candidato,fecha_arg"].concat(
        rows.map((r) => `${r.candidate},${r.ts ? new Date(r.ts - 3 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19) : ""}`)
      );
      return new Response(lines.join("\n"), {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=votos.csv" },
      });
    }
    return json({ total: rows.length, counts, byDay });
  }

  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    if (body.action !== "reset" || body.confirm !== "REINICIAR") return json({ error: "Confirmación inválida" }, 400);
    let deleted = 0;
    for (const prefix of ["votes/", "voters/"]) {
      for await (const page of store.list({ prefix, paginate: true })) {
        await Promise.all(page.blobs.map((b) => store.delete(b.key)));
        deleted += page.blobs.length;
      }
    }
    return json({ ok: true, deleted });
  }

  return json({ error: "Método no permitido" }, 405);
};

export const config = { path: "/api/admin" };
