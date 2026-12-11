// Vzdálený server MCP Mapy matrik (Cloudflare Worker, Streamable HTTP bez relací): jen čte zveřejněnou mapu.
// Nástroje a odpovědi jako tools/mcp_server.py; zápis bodů zůstává lokálně (tools/body.py) a ve sběrné schránce.
import { fileId, norm, report, reportSources, slug } from "./mapa.js";

const WEB = "https://ondrnovy.github.io/mapa-matrik/v1";
const VERZE = "0.1.0";
const PROTOKOLY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const STR = { type: "string" }, INT = { type: "integer" };

export const TOOLS = [
  {
    name: "najdi_svazek",
    description: "Kterou matriční knihu a který snímek otevřít pro obec, rok a druh zápisu. Vrací knihy, " +
      "nejbližší orientační body a odhad snímku s odkazem. Volej před otevřením knihy v archivu.",
    inputSchema: { type: "object", required: ["obec", "rok"], properties: {
      obec: { ...STR, description: "obec, např. Krakov, nebo kód části obce RÚIAN" },
      okres: { ...STR, description: "okres, např. Rakovník – u obcí, kterých je v ČR víc se stejným názvem" },
      rok: INT,
      druh: { ...STR, enum: ["N", "O", "Z"], description: "N narození, O oddaní, Z zemřelí" } } },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "najdi_pramen",
    description: "Další knihy obce mimo matriky: sčítání lidu a pozemkové knihy (který snímek je které číslo " +
      "domu), kroniky obcí a škol (který snímek je který rok, témata jako seznam domů nebo válka). " +
      "Vrací knihy, orientační body a odhad snímku. Pro dům zadej cp, pro kroniku rok.",
    inputSchema: { type: "object", required: ["obec"], properties: {
      obec: { ...STR, description: "obec, např. Kožlany, nebo kód části obce RÚIAN" },
      okres: { ...STR, description: "okres – u obcí, kterých je v ČR víc se stejným názvem" },
      druh: { ...STR, enum: ["census", "chronicle", "land_book"],
              description: "census sčítání lidu, chronicle kronika, land_book pozemková kniha; bez něj vše" },
      cp: { ...INT, description: "číslo popisné domu" },
      rok: { ...INT, description: "rok (u kroniky rok událostí, u sčítání rok sčítání)" } } },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "svazek",
    description: "Celá mapa jedné knihy (JSON): uspořádání, rejstřík, oddíly, všechny orientační body.",
    inputSchema: { type: "object", required: ["archive", "portal_id"], properties: {
      archive: { ...STR, description: "např. soa-praha, soa-plzen" },
      portal_id: { ...STR, description: "ID knihy na portálu, např. 4889 nebo chric-12" } } },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

const INSTRUKCE = "Mapa matrik říká, KDE v naskenované matriční knize českého archivu začíná rok, ves nebo rejstřík " +
  "(snímek → rok, strana, ves), ne co v zápisu stojí. Před otevřením knihy zavolej najdi_svazek a otevři rovnou " +
  "doporučený snímek; odhad ověř na snímku. Nové body se do mapy posílají pull requestem nebo sběrnou schránkou " +
  "(https://github.com/ondrnovy/mapa-matrik#jak-přispět).";

export async function nacti(path, fetchFn = fetch) {
  const res = await fetchFn(`${WEB}/${path.split("/").map(encodeURIComponent).join("/")}`,
                            { cf: { cacheTtl: 600, cacheEverything: true } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mapa odpověděla ${res.status} na ${path}`);
  return res.json();
}

export async function svazkyObce(obec, okres, fetchFn = fetch) {
  const path = /^\d+$/.test(String(obec)) ? `obce/kod/${obec}.json` : `obce/${slug(obec)}.json`;
  let refs = (await nacti(path, fetchFn)) || [];
  if (/^\d+$/.test(String(obec)) && refs.some(r => !r.place)) {
    const misto = ((await nacti("index.json", fetchFn)) || {}).codes?.[obec];
    if (misto) refs = refs.map(r => (r.place ? r : { ...r, place: { name: misto.name, kod: Number(obec), obec: misto.obec, okres: misto.okres } }));
  }
  if (okres) refs = refs.filter(r => norm((r.place || {}).okres || r.district) === norm(okres));
  const vols = await Promise.all(refs.map(r => nacti(r.path, fetchFn)));
  return refs.map((r, i) => [r, vols[i]]).filter(([, v]) => v);
}

const cislo = v => (v === undefined || v === null || v === "" ? null : Number.parseInt(v, 10));

export async function zavolej(name, args, fetchFn = fetch) {
  if (name === "najdi_svazek") {
    const rok = cislo(args.rok);
    if (!args.obec || !Number.isInteger(rok)) throw new Error("zadej obec a rok");
    return report(await svazkyObce(args.obec, args.okres, fetchFn), args.obec, rok, args.druh || null);
  }
  if (name === "najdi_pramen") {
    if (!args.obec) throw new Error("zadej obec");
    return reportSources(await svazkyObce(args.obec, args.okres, fetchFn), args.obec, cislo(args.rok), cislo(args.cp),
                         args.druh || null);
  }
  if (name === "svazek") {
    if (!/^[a-z0-9-]+$/.test(args.archive || "") || !args.portal_id) throw new Error("zadej archive a portal_id");
    const vol = await nacti(`svazky/${args.archive}/${fileId(args.portal_id)}.json`, fetchFn);
    return vol ? JSON.stringify(vol, null, 1) : "Kniha v mapě není.";
  }
  const e = new Error(`neznámý nástroj ${name}`);
  e.code = -32602;
  throw e;
}

export async function obsluz(msg, fetchFn = fetch) {
  const { method, id, params = {} } = msg || {};
  const ok = result => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    const chce = params.protocolVersion;
    return ok({ protocolVersion: PROTOKOLY.includes(chce) ? chce : PROTOKOLY[0], capabilities: { tools: {} },
                serverInfo: { name: "mapa-matrik", title: "Mapa matrik", version: VERZE }, instructions: INSTRUKCE });
  }
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: TOOLS });
  if (method === "tools/call") {
    try {
      const text = await zavolej(params.name, params.arguments || {}, fetchFn);
      return ok({ content: [{ type: "text", text }], isError: false });
    } catch (e) {
      if (e.code) return { jsonrpc: "2.0", id, error: { code: e.code, message: e.message } };
      return ok({ content: [{ type: "text", text: `Chyba: ${e.message}` }], isError: true });
    }
  }
  if (id === undefined || id === null) return null;
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `neznámá metoda ${method}` } };
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Authorization",
  "Access-Control-Expose-Headers": "Mcp-Session-Id" };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status,
  headers: { "Content-Type": "application/json; charset=utf-8", ...CORS } });

export default {
  async fetch(request, env, ctx, fetchFn = fetch) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname !== "/mcp") {
      return new Response("Mapa matrik – server MCP: https://github.com/ondrnovy/mapa-matrik\n" +
                          "Claude Code: claude mcp add --transport http mapa-matrik " + `${url.origin}/mcp\n`,
                          { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS } });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST", ...CORS } });
    let msg;
    try {
      msg = await request.json();
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "neplatný JSON" } }, 400);
    }
    if (Array.isArray(msg)) {
      const odp = (await Promise.all(msg.map(m => obsluz(m, fetchFn)))).filter(Boolean);
      return odp.length ? json(odp) : new Response(null, { status: 202, headers: CORS });
    }
    const odp = await obsluz(msg, fetchFn);
    return odp ? json(odp) : new Response(null, { status: 202, headers: CORS });
  },
};
