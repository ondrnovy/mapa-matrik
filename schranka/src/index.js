// Sběrná schránka: přijme orientační body a přepsané zápisy bez účtu GitHub a založí z nich pull requesty
// do Mapy matrik (ondrnovy/mapa-matrik) a indexu matrik (pe-pan/matriky-index). Sama nic neslučuje – kontrola
// a sloučení zůstávají v GitHub Actions obou repozitářů. Popis: schranka/README.md.

export const LIMIT_BAJTU = 256 * 1024;
export const MAX_BODU = 500;
export const MAX_ZAPISU = 200;
// Každá kniha = jeden až dva dotazy na GitHub; Worker zdarma jich smí udělat 50 na požadavek.
export const MAX_KNIH = 15;
export const ZA_DEN_Z_IP = 10;
export const ZA_DEN_CELKEM = 300;
// Archivy mapy: portál a adresa, na kterou smí vést odkaz knihy; u archivů bez vzoru adresy musí nová kniha poslat url.
const ARCHIVY_MAPY = {
  "soa-plzen": { portal: "portafontium", web: /^https:\/\/www\.portafontium\.eu\//, vzor: id => `https://www.portafontium.eu/register/soap-pn/${id}` },
  "soa-praha": { portal: "ebadatelna", web: /^https:\/\/ebadatelna\.soapraha\.cz\//, vzor: id => `https://ebadatelna.soapraha.cz/d/${id}/` },
  "soa-zamrsk": { portal: "aron", web: /^https:\/\/aron\.vychodoceskearchivy\.cz\// },
  "soa-trebon": { portal: "digi-ceskearchivy", web: /^https:\/\/digi\.ceskearchivy\.cz\// },
  "soa-litomerice": { portal: "digi-soalitomerice", web: /^https:\/\/digi\.soalitomerice\.cz\// },
  "za-opava": { portal: "digi-archives", web: /^https:\/\/digi\.archives\.cz\// },
  "mza-brno": { portal: "actapublica", web: /^https:\/\/www\.mza\.cz\/actapublica\// },
  "ahmp": { portal: "pragapublica", web: /^https:\/\/(?:digi|katalog)\.ahmp\.cz\// },
};
// Složky archivů v indexu matrik (knihy/<archiv>/<kniha>); kniha je u vca a zaopava prvních 8 znaků uuid z adresy,
// u mza, soapraha a soatrebon číslo z adresy, u portafontium název knihy z adresy.
const ARCHIVY_INDEXU = ["portafontium", "soapraha", "ahmp", "vca", "mza", "zaopava", "soatrebon"];
// Klíč přispěvatele: náhodný řetězec, který si klient vytvoří jednou a nikde neukazuje (z něj je pseudonym).
const KLIC = /^[A-Za-z0-9_-]{32,128}$/;
const DRUHY = new Set(["N", "O", "Z", "iN", "iO", "iZ", "title", "blank"]);
const LHUTA = { N: 100, O: 75, Z: 75 };
const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const ID_MAPY = /^[A-Za-z0-9][A-Za-z0-9-]{0,80}$/;
const UUID_ARCHIVY = new Set(["soa-zamrsk", "za-opava", "soa-litomerice"]);
const ROZSAH = /^(\d{4})(?:\s*[–-]\s*(\d{4}))?$/;
const DEN = String.raw`~?\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?`;
const DATUM = new RegExp(`^${DEN}(?:[–/]${DEN})?$`);
const NEJISTE_DATUM = /^(.*?)\s*\[\?\]$/;
const OSOBNI = /[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+\.[a-z]{2,}|\+42[01] ?\d{3} ?\d{3} ?\d{3}|\b[67]\d{2} \d{3} \d{3}\b|(?<![a-z])[a-z]:[\\/](?![\\/])|\/Users\/|\/home\//iu;

export class Chyba extends Error {
  constructor(kod, zprava) { super(zprava); this.kod = kod; }
}

function text(v, pole, max = 600) {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || v.length > max || /[\t\r\n]/.test(v)) throw new Chyba(400, `pole ${pole}: text bez tabulátorů a nových řádků, nejvýš ${max} znaků`);
  return v.trim();
}

function cislo(v, pole, min, max) {
  if (v === undefined || v === null || v === "") return undefined;
  if (!Number.isInteger(v) || v < min || v > max) throw new Chyba(400, `pole ${pole}: celé číslo ${min}–${max}`);
  return v;
}

// Rozsah let „1900–1905“ (nebo jeden rok) → [od, do]; špatný tvar je chyba.
function rozsah(v, pole, letos) {
  const m = String(v ?? "").match(ROZSAH);
  if (!m) throw new Chyba(400, `pole ${pole}: rok nebo rozsah let, např. 1900–1905`);
  const od = Number(m[1]), doRoku = Number(m[2] || m[1]);
  if (od < 1500 || doRoku > letos || od > doRoku) throw new Chyba(400, `pole ${pole}: roky 1500–${letos}, od ≤ do`);
  return [od, doRoku];
}

// Rozšíří records[typ] knihy o roky (min a max ze starého rozsahu a nových roků).
export function rozsirRoky(records, typ, roky) {
  const vse = [...String(records[typ] || "").matchAll(/\d{4}/g)].map(m => Number(m[0])).concat(roky);
  const a = Math.min(...vse), b = Math.max(...vse);
  records[typ] = a === b ? String(a) : `${a}–${b}`;
}

// Bod do mapy: kniha (archiv + id + popis pro novou knihu) a jeden orientační bod. Jména osob v bodech nejsou (zásada mapy).
// Identifikátor knihy v jednom tvaru jako v mapě, ať z jedné knihy nevzniknou dvě: uuid (ARON, digitální badatelny)
// malými písmeny s pomlčkami, xid AHMP 32 znaků velkými bez pomlček.
export function portalId(archive, id) {
  const s = String(id ?? "").trim();
  const hex = s.replace(/-/g, "");
  if (UUID_ARCHIVY.has(archive) && /^[0-9a-f]{32}$/i.test(hex)) {
    const h = hex.toLowerCase();
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  if (archive === "ahmp" && /^[0-9a-f]{32}$/i.test(hex)) return hex.toUpperCase();
  return s;
}

export function overBod(b, letos) {
  if (!b || typeof b !== "object") throw new Chyba(400, "bod musí být objekt");
  if (!(b.archive in ARCHIVY_MAPY)) throw new Chyba(400, `archiv ${b.archive} schránka nezná (zná ${Object.keys(ARCHIVY_MAPY).join(", ")})`);
  const portal_id = portalId(b.archive, b.portal_id);
  if (!ID_MAPY.test(portal_id)) throw new Chyba(400, "portal_id: písmena bez diakritiky, číslice, pomlčky");
  const p = { scan: cislo(b.scan, "scan", 1, 100000) };
  if (p.scan === undefined) throw new Chyba(400, "bod potřebuje scan");
  if (b.type !== undefined && !DRUHY.has(b.type)) throw new Chyba(400, `type ${b.type} neznámý`);
  p.type = b.type;
  p.year = cislo(b.year, "year", 1500, letos);
  p.year_to = cislo(b.year_to, "year_to", 1500, letos);
  for (const k of ["months", "page", "place", "letters"]) p[k] = text(b[k], k, 60);
  p.house = text(b.house, "house", 20);
  p.topic = text(b.topic, "topic", 80);
  p.note = text(b.note, "note", 300);
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  const kniha = {
    signature: text(b.signature, "signature", 120),
    url: text(b.url, "url", 300),
    scans: cislo(b.scans, "scans", 1, 100000),
    parish: text(b.parish, "parish", 120),
  };
  // places a place_codes: obce knihy (dnešní názvy) a kódy částí obcí z RÚIAN, aby knihu našel rozcestník podle obce
  if (b.places !== undefined && b.places !== null) {
    if (!Array.isArray(b.places) || b.places.length > 100) throw new Chyba(400, "places: seznam obcí, nejvýš 100");
    kniha.places = b.places.map((x, i) => text(x, `places[${i}]`, 80)).filter(Boolean);
  }
  if (b.place_codes !== undefined && b.place_codes !== null) {
    if (typeof b.place_codes !== "object" || Array.isArray(b.place_codes)) throw new Chyba(400, "place_codes: objekt {\"Obec\": kód RÚIAN}");
    kniha.place_codes = {};
    for (const [obec, kod] of Object.entries(b.place_codes)) {
      if (!(kniha.places || []).includes(obec)) throw new Chyba(400, `place_codes: obec ${obec} není v places`);
      kniha.place_codes[obec] = cislo(kod, `place_codes.${obec}`, 1, 99999999);
    }
  }
  // records: rozsah let knihy z katalogu archivu ({"N": "1900–1905"}), aby kniha byla v mapě i pro roky bez bodů
  if (b.records !== undefined && b.records !== null) {
    if (typeof b.records !== "object" || Array.isArray(b.records)) throw new Chyba(400, "records: objekt {\"N\": \"1900–1905\"}");
    kniha.records = {};
    for (const [typ, v] of Object.entries(b.records)) {
      if (!["N", "O", "Z"].includes(typ)) throw new Chyba(400, `records: druh ${typ} neznámý (N, O, Z)`);
      kniha.records[typ] = rozsah(v, `records.${typ}`, letos);
    }
  }
  if (kniha.url && !ARCHIVY_MAPY[b.archive].web.test(kniha.url)) throw new Chyba(400, `url knihy musí vést na portál archivu ${b.archive}`);
  return { archive: b.archive, portal_id, bod: p, kniha };
}

// Zápis do indexu: řádek precteno.tsv (formát indexu) + kniha. Jen zápisy starší lhůt indexu.
export function overZapis(z, letos) {
  if (!z || typeof z !== "object") throw new Chyba(400, "zápis musí být objekt");
  const archiv = ARCHIVY_INDEXU.includes(z.archiv) ? z.archiv : undefined;
  if (!archiv) throw new Chyba(400, `archiv zápisu ${z.archiv} schránka nezná (zná ${ARCHIVY_INDEXU.join(", ")})`);
  const kniha = String(z.kniha || "");
  if (!ID.test(kniha)) throw new Chyba(400, "kniha: malá písmena, číslice, pomlčky");
  if (!["N", "O", "Z"].includes(z.typ)) throw new Chyba(400, "typ zápisu N, O nebo Z");
  const nejiste = (text(z.datum, "datum", 20) || "").match(NEJISTE_DATUM);
  const datum = nejiste ? nejiste[1] : text(z.datum, "datum", 20);
  if (datum && !DATUM.test(datum)) {
    throw new Chyba(400, `datum ${datum}: 1756-01-14, 1757-04, ~1723 nebo rozsah 1756–1758; neznámý den vynech, nejisté čtení patří do ostatni`);
  }
  const roky = [...(datum || "").matchAll(/(?<!\d)(1\d{3}|20\d{2})(?!\d)/g)].map(m => Number(m[1]));
  const rok = roky.length ? Math.max(...roky) : 0;
  if (!rok || rok < 1500) throw new Chyba(400, "datum zápisu s rokem (1817-03-12, 1817-03, ~1817)");
  if (rok > letos - LHUTA[z.typ]) throw new Chyba(400, `zápis ${z.typ} z roku ${rok} je mladší než ${LHUTA[z.typ]} let – do veřejného indexu nepatří`);
  const radek = {
    snimek: text(String(z.snimek ?? ""), "snimek", 20), datum, typ: z.typ,
    obec: text(z.obec, "obec", 120) || "", osoby: text(z.osoby, "osoby"), ostatni: text(z.ostatni, "ostatni") || "",
    jistota: text(z.jistota, "jistota", 20), cetl: text(z.cetl, "cetl", 200), text: text(z.text, "text", 4000),
  };
  if (nejiste) radek.ostatni = [radek.ostatni, "datum čteno nejistě"].filter(Boolean).join("; ");
  if (!radek.snimek) throw new Chyba(400, "zápis potřebuje snímek");
  if (archiv === "portafontium" && /\d{4}-[a-z]/.test(radek.snimek)) {
    throw new Chyba(400, `snímek ${radek.snimek}: u Porta fontium je snímek pořadí v prohlížeči portálu, ne číslo souboru`);
  }
  if (!radek.osoby) throw new Chyba(400, "zápis potřebuje osoby");
  if (!/^(vysoká|střední|nízká)/.test(radek.jistota || "")) throw new Chyba(400, "jistota: vysoká, střední nebo nízká");
  if (!/[a-z][a-z0-9.-]*\/[a-z0-9]+/i.test(radek.cetl || "")) throw new Chyba(400, "cetl musí obsahovat model/effort (např. claude-opus-5-5/high)");
  const nazev = text(z.nazev, "nazev", 200);
  const url = text(z.url, "url", 300);
  for (const [pole, v] of Object.entries({ ...radek, nazev, url })) {
    if (OSOBNI.test(v || "")) {
      throw new Chyba(400, `pole ${pole}: e-mail, telefon ani cesta na disk do veřejného indexu nepatří (v cetl stačí jméno nebo přezdívka a model/effort)`);
    }
  }
  return { archiv, kniha, radek, nazev, url };
}

export function overPrispevek(data, letos = new Date().getUTCFullYear()) {
  if (!data || typeof data !== "object") throw new Chyba(400, "očekávám JSON objekt");
  const body = Array.isArray(data.body) ? data.body : [];
  const zapisy = Array.isArray(data.zapisy) ? data.zapisy : [];
  if (!body.length && !zapisy.length) throw new Chyba(400, "prázdný příspěvek");
  const nastroj = text(data.nastroj, "nastroj", 80);
  if (data.klic !== undefined && (typeof data.klic !== "string" || !KLIC.test(data.klic))) {
    throw new Chyba(400, "klic: 32–128 znaků A–Z, a–z, 0–9, _ a -");
  }
  if (body.length > MAX_BODU || zapisy.length > MAX_ZAPISU) throw new Chyba(413, `nejvýš ${MAX_BODU} bodů a ${MAX_ZAPISU} zápisů najednou`);
  const vysledek = { body: body.map(b => overBod(b, letos)), zapisy: zapisy.map(z => overZapis(z, letos)), nastroj, klic: data.klic };
  const knih = new Set(vysledek.body.map(b => `m:${b.archive}/${b.portal_id}`).concat(vysledek.zapisy.map(z => `i:${z.archiv}/${z.kniha}`))).size;
  if (knih > MAX_KNIH) throw new Chyba(413, `nejvýš ${MAX_KNIH} knih najednou (mapa a index dohromady, teď ${knih}) – pošli po dávkách`);
  return vysledek;
}

// Pseudonym přispěvatele = HMAC tajemství schránky nad jeho klíčem. Index podle něj rozliší přispěvatele, kteří posílají
// pod jedním účtem schránky; kdo klíč nezná, cizí pseudonym nenapodobí. Bez tajemství nebo klíče žádný není.
export async function pseudonym(tajemstvi, klic) {
  if (!tajemstvi || !klic) return null;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(tajemstvi), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  const podpis = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(klic)));
  return [...podpis.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// ---------- úprava dat (stejně jako tools/sdileni.py ve skillu rodokmen) ----------

export function pridejBody(vol, body, dnes) {
  let pridano = 0;
  for (const p of body) {
    p.by = "schranka";
    const stejny = q => ["scan", "type", "year", "place", "letters"].every(k => (q[k] ?? null) === (p[k] ?? null));
    if (vol.points.some(stejny)) continue;
    vol.points.push(p);
    pridano++;
    if (["N", "O", "Z"].includes(p.type) && p.year) rozsirRoky(vol.records, p.type, [p.year]);
  }
  vol.points.sort((a, b) => a.scan - b.scan);
  if (pridano && !vol.sources.some(s => s.by === "schranka" && s.date === dnes)) vol.sources.push({ by: "schranka", date: dnes });
  return pridano;
}

// Obce knihy: nové názvy na konec places, kódy RÚIAN jen tam, kde kód ještě není (existující se nepřepisují).
export function doplnObce(vol, places, codes) {
  for (const obec of places || []) if (!(vol.places ||= []).includes(obec)) vol.places.push(obec);
  for (const [obec, kod] of Object.entries(codes || {})) if (!(obec in (vol.place_codes ||= {}))) vol.place_codes[obec] = kod;
  if (vol.places && !vol.places.length) delete vol.places;
  if (vol.place_codes && !Object.keys(vol.place_codes).length) delete vol.place_codes;
}

export function novaKniha(archive, portal_id, kniha, dnes) {
  const podpis = kniha.signature || portal_id;
  const vol = {
    schema: 1, archive, portal: ARCHIVY_MAPY[archive].portal, portal_id,
    url: kniha.url || ARCHIVY_MAPY[archive].vzor?.(portal_id),
    signature: podpis, parish: kniha.parish || podpis.replace(/\s+\d+\w*$/, "") || podpis, records: {}, points: [], sources: [],
  };
  if (kniha.scans) vol.scans = kniha.scans;
  return vol;
}

export const HLAVICKA = ["snimek", "datum", "typ", "obec", "osoby", "ostatni", "jistota", "cetl", "odkaz"];

// Kdo a čím četl, bez data – totéž čtení podruhé se nepřidá, čtení jiného člověka nebo modelu ano (další čtení vedle).
const ctenar = cetl => String(cetl || "").replace(/\d{4}-\d{2}-\d{2}/g, "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");

export function pridejRadky(tsv, radky) {
  const lines = tsv ? tsv.replace(/\n+$/, "").split("\n") : [HLAVICKA.join("\t")];
  const iCetl = HLAVICKA.indexOf("cetl");
  let pridano = 0;
  for (const r of radky) {
    const klic = [r.snimek, r.datum, r.typ].join("\t");
    if (lines.some(l => l.startsWith(klic + "\t") && ctenar(l.split("\t")[iCetl]) === ctenar(r.cetl))) continue;
    if (r.text && lines[0] === HLAVICKA.join("\t")) lines[0] += "\ttext";
    const sloupce = HLAVICKA.map(k => r[k] || "");
    if (r.text && lines[0].split("\t")[HLAVICKA.length] === "text") sloupce.push(r.text);
    lines.push(sloupce.join("\t"));
    pridano++;
  }
  return { tsv: lines.join("\n") + "\n", pridano };
}

export function knihaYaml(archiv, kniha, nazev, url) {
  const q = s => JSON.stringify(s);
  return [`archiv: ${q(archiv)}`, `kniha: ${q(kniha)}`, `nazev: ${q(nazev || kniha)}`, `url: ${q(url || "")}`,
    `obsah: ${q("snímek = pořadí snímku na portálu; zatím jen jednotlivé zápisy")}`,
    `poznamka: ${q("zápisy přečtené při práci na rodokmenu, přišly sběrnou schránkou Mapy matrik; jen vybrané zápisy")}`, ""].join("\n");
}

// ---------- GitHub ----------

export function github(token, fetchFn = fetch) {
  return async function gh(metoda, cesta, telo) {
    const r = await fetchFn(`https://api.github.com${cesta}`, {
      method: metoda,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "mapa-matrik-schranka",
                 "X-GitHub-Api-Version": "2022-11-28", ...(telo ? { "Content-Type": "application/json" } : {}) },
      body: telo ? JSON.stringify(telo) : undefined,
    });
    if (r.status === 404 && metoda === "GET") return null;
    if (!r.ok) throw new Chyba(502, `GitHub ${metoda} ${cesta}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.status === 204 ? {} : r.json();
  };
}

function b64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function z64(s) {
  const bin = atob(s.replace(/\n/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

async function soubor(gh, repo, cesta, ref) {
  const r = await gh("GET", `/repos/${repo}/contents/${encodeURI(cesta)}?ref=${ref}`);
  return r ? z64(r.content) : null;
}

async function commit(gh, repo, zakladSha, soubory, zprava, vetev, existuje = false) {
  const base = await gh("GET", `/repos/${repo}/git/commits/${zakladSha}`);
  const tree = await gh("POST", `/repos/${repo}/git/trees`, {
    base_tree: base.tree.sha,
    tree: Object.entries(soubory).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
  });
  const c = await gh("POST", `/repos/${repo}/git/commits`, { message: zprava, tree: tree.sha, parents: [zakladSha] });
  if (existuje) await gh("PATCH", `/repos/${repo}/git/refs/heads/${vetev}`, { sha: c.sha, force: false });
  else await gh("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${vetev}`, sha: c.sha });
}

const znacka = kdo => (kdo ? `\n\n<!-- prispevatel: ${kdo} -->` : "");

export async function doMapy(gh, env, body, vetev, dnes, nastroj, kdo = null) {
  const repo = env.REPO_MAPA;
  const main = await gh("GET", `/repos/${repo}/git/ref/heads/main`);
  const podleKnihy = new Map();
  for (const b of body) {
    const k = `${b.archive}/${b.portal_id}`;
    if (!podleKnihy.has(k)) podleKnihy.set(k, { ...b, body: [], records: {}, places: [], place_codes: {} });
    const kn = podleKnihy.get(k);
    kn.body.push(b.bod);
    for (const [typ, roky] of Object.entries(b.kniha.records || {})) (kn.records[typ] ||= []).push(...roky);
    kn.places.push(...(b.kniha.places || []));
    Object.assign(kn.place_codes, b.kniha.place_codes || {});
  }
  const soubory = {};
  let pridano = 0, doplneno = 0;
  for (const [k, kn] of podleKnihy) {
    const cesta = `data/${kn.archive}/${String(kn.portal_id).replace(/:/g, "_")}.json`;
    const stary = await soubor(gh, repo, cesta, main.object.sha);
    const vol = stary ? JSON.parse(stary) : novaKniha(kn.archive, kn.portal_id, kn.kniha, dnes);
    if (!stary && !vol.url) throw new Chyba(400, `nová kniha ${k} potřebuje url (stránku knihy na portálu archivu)`);
    vol.sources ||= [];
    vol.records ||= {};
    const puvodni = JSON.stringify(vol);
    const n = pridejBody(vol, kn.body, dnes);
    for (const [typ, roky] of Object.entries(kn.records)) rozsirRoky(vol.records, typ, roky);
    doplnObce(vol, kn.places, kn.place_codes);
    // soubor se zapíše i bez nového bodu, když se rozšířil rozsah let nebo přibyly obce knihy
    if (n || JSON.stringify(vol) !== puvodni) {
      soubory[cesta] = JSON.stringify(vol, null, 1) + "\n";
      pridano += n;
      if (!n) doplneno++;
    }
  }
  if (!Object.keys(soubory).length) return null;
  const nazev = pridano ? `Body ze schránky: ${pridano}` : `Knihy ze schránky: doplněný rozsah nebo obce (${doplneno})`;
  await commit(gh, repo, main.object.sha, soubory, nazev, vetev);
  const pr = await gh("POST", `/repos/${repo}/pulls`, {
    title: nazev, head: vetev, base: "main",
    body: `Orientační body poslané sběrnou schránkou (bez účtu GitHub, nástroj: ${nastroj || "neuveden"}). Knih: ${Object.keys(soubory).length}` +
      (doplneno ? `, z toho ${doplneno} jen s doplněným rozsahem let nebo obcemi.` : ".") +
      znacka(kdo),
  });
  return pr.html_url;
}

// Zápisy jednoho přispěvatele (pseudonym) za jeden den jdou do jednoho pull requestu indexu: větev
// schranka-<pseudonym>-<den>, další odeslání téhož dne přidá commit do otevřeného PR. Bez pseudonymu PR na odeslání.
// Větve ve forku vycházejí přímo z main indexu (fork sdílí objekty s upstreamem), main forku se nepoužívá ani nesynchronizuje.
export async function doIndexu(gh, env, zapisy, vetev, nastroj, kdo = null, den = "") {
  const fork = env.FORK_INDEXU, upstream = env.REPO_INDEXU, owner = fork.split("/")[0];
  const main = await gh("GET", `/repos/${upstream}/git/ref/heads/main`);
  let zaklad = main.object.sha, cil = vetev, otevreny = null;
  if (kdo) {
    const denni = `schranka-${kdo}-${den.replace(/-/g, "")}`;
    const ref = await gh("GET", `/repos/${fork}/git/ref/heads/${denni}`);
    if (!ref) cil = denni;
    else {
      const prs = await gh("GET", `/repos/${upstream}/pulls?state=open&head=${owner}:${denni}`);
      if (prs?.length) { otevreny = prs[0]; zaklad = ref.object.sha; cil = denni; }
    }
  }
  const podleKnihy = new Map();
  for (const z of zapisy) {
    const k = `knihy/${z.archiv}/${z.kniha}`;
    if (!podleKnihy.has(k)) podleKnihy.set(k, { ...z, radky: [] });
    podleKnihy.get(k).radky.push(z.radek);
  }
  const soubory = {};
  let pridano = 0;
  for (const [k, kn] of podleKnihy) {
    if (!(await soubor(gh, fork, `${k}/kniha.yaml`, zaklad))) soubory[`${k}/kniha.yaml`] = knihaYaml(kn.archiv, kn.kniha, kn.nazev, kn.url);
    const { tsv, pridano: n } = pridejRadky(await soubor(gh, fork, `${k}/precteno.tsv`, zaklad), kn.radky);
    if (n) { soubory[`${k}/precteno.tsv`] = tsv; pridano += n; }
  }
  if (!pridano) return otevreny?.html_url || null;
  await commit(gh, fork, zaklad, soubory, `Zápisy ze schránky Mapy matrik: ${pridano}`, cil, Boolean(otevreny));
  if (otevreny) return otevreny.html_url;
  const pr = await gh("POST", `/repos/${upstream}/pulls`, {
    title: kdo ? `Zápisy z rodokmenu (schránka Mapy matrik, přispěvatel ${kdo}, ${den})`
      : `Zápisy z rodokmenu (schránka Mapy matrik): ${pridano} zápisů z ${podleKnihy.size} knih`,
    head: `${owner}:${cil}`, base: "main",
    body: `Zápisy přečtené při práci na rodokmenu (nástroj: ${nastroj || "neuveden"}) od uživatele bez účtu GitHub, poslané sběrnou schránkou ` +
      `Mapy matrik (https://github.com/ondrnovy/mapa-matrik/tree/main/schranka). Kdo a čím četl, je u řádků ve sloupci \`cetl\`. ` +
      `Schránka hlídá formát a lhůty; kontrola indexu běží v tomto PR.\n\n- [x] přidávám jen nové řádky, cizí jsem neměnil(a)\n` +
      `- [x] žádné zápisy mladší než 100 let (narození) / 75 let (sňatky, úmrtí)\n- [x] data pod CC BY 4.0 (souhlas dal přispěvatel ve skillu)` +
      znacka(kdo),
  });
  return pr.html_url;
}

// ---------- limity a obsluha požadavku ----------

async function limit(env, ip, den) {
  if (!env.LIMITY) return;
  const klice = [`ip:${den}:${ip}`, `vse:${den}`];
  const [zIp, celkem] = await Promise.all(klice.map(k => env.LIMITY.get(k).then(v => Number(v || 0))));
  if (zIp >= ZA_DEN_Z_IP || celkem >= ZA_DEN_CELKEM) throw new Chyba(429, "denní limit schránky je vyčerpaný, zkus to zítra");
  await Promise.all([env.LIMITY.put(klice[0], String(zIp + 1), { expirationTtl: 2 * 86400 }),
                     env.LIMITY.put(klice[1], String(celkem + 1), { expirationTtl: 2 * 86400 })]);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 1), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

export default {
  async fetch(request, env, ctx, fetchFn = fetch) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return json({ schranka: "Mapa matrik", popis: "https://github.com/ondrnovy/mapa-matrik/tree/main/schranka", prijimam: "POST /v1/prispevek" });
    }
    if (request.method !== "POST" || url.pathname !== "/v1/prispevek") return json({ chyba: "POST /v1/prispevek" }, 404);
    try {
      const delka = Number(request.headers.get("Content-Length") || 0);
      if (delka > LIMIT_BAJTU) throw new Chyba(413, `nejvýš ${LIMIT_BAJTU / 1024} kB`);
      const surove = await request.text();
      if (surove.length > LIMIT_BAJTU) throw new Chyba(413, `nejvýš ${LIMIT_BAJTU / 1024} kB`);
      let data;
      try { data = JSON.parse(surove); } catch { throw new Chyba(400, "neplatný JSON"); }
      const prispevek = overPrispevek(data);
      const ted = new Date();
      const den = ted.toISOString().slice(0, 10);
      await limit(env, request.headers.get("CF-Connecting-IP") || "?", den);
      const gh = github(env.GITHUB_TOKEN, fetchFn);
      const vetev = `schranka-${ted.toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${crypto.randomUUID().slice(0, 6)}`;
      const kdo = await pseudonym(env.PSEUDONYM_TAJEMSTVI, prispevek.klic);
      const vysledek = {
        mapa: prispevek.body.length ? await doMapy(gh, env, prispevek.body, vetev, den, prispevek.nastroj, kdo) : null,
        index: prispevek.zapisy.length ? await doIndexu(gh, env, prispevek.zapisy, vetev, prispevek.nastroj, kdo, den) : null,
      };
      return json(vysledek);
    } catch (e) {
      const kod = e instanceof Chyba ? e.kod : 500;
      return json({ chyba: e instanceof Chyba ? e.message : "chyba schránky" }, kod);
    }
  },
};
