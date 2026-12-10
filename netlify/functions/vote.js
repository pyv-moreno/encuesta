import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const CANDIDATES = ["massa", "pichetto", "moreno", "ninguno"];
const SALT = process.env.VOTE_SALT || "cambiar-esta-sal";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function getCounts(store) {
  const counts = {};
  for (const id of CANDIDATES) {
    let n = 0;
    for await (const page of store.list({ prefix: `votes/${id}/`, paginate: true })) {
      n += page.blobs.length;
    }
    counts[id] = n;
  }
  return counts;
}

function voterHash(req, context) {
  const ip = context.ip || req.headers.get("x-nf-client-connection-ip") || "";
  const ua = req.headers.get("user-agent") || "";
  return createHash("sha256").update(`${SALT}|${ip}|${ua}`).digest("hex").slice(0, 32);
}

export default async (req, context) => {
  const store = getStore({ name: "encuesta", consistency: "strong" });
  const hash = voterHash(req, context);

  if (req.method === "GET") {
    const prev = await store.get(`voters/${hash}`, { type: "json" });
    if (prev && CANDIDATES.includes(prev.candidate)) {
      await store.setJSON(`votes/${prev.candidate}/${hash}`, { ts: prev.ts || Date.now() }, { onlyIfNew: true });
    }
    return json({ counts: await getCounts(store), myVote: prev ? prev.candidate : null });
  }

  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
    const candidate = body && body.candidate;
    if (!CANDIDATES.includes(candidate)) return json({ error: "Opción inválida" }, 400);

    // Un voto por dispositivo/conexión: se guarda solo un hash, nunca la IP.
    const ts = Date.now();
    const res = await store.setJSON(`voters/${hash}`, { candidate, ts }, { onlyIfNew: true });
    if (res && res.modified === false) {
      const prev = await store.get(`voters/${hash}`, { type: "json" });
      if (prev && CANDIDATES.includes(prev.candidate)) {
        await store.setJSON(`votes/${prev.candidate}/${hash}`, { ts: prev.ts || Date.now() }, { onlyIfNew: true });
      }
      return json({ error: "duplicate", counts: await getCounts(store), myVote: prev ? prev.candidate : null }, 409);
    }
    await store.setJSON(`votes/${candidate}/${hash}`, { ts });
    return json({ counts: await getCounts(store), myVote: candidate });
  }

  return json({ error: "Método no permitido" }, 405);
};

export const config = { path: "/api/vote" };
