// Odpovědi nástrojů najdi_svazek a najdi_pramen – stejný text jako tools/mapa.py (report, report_sources),
// jen nad zveřejněnou mapou (v1/obce, v1/svazky). Obec a okres knihy bere z rozcestníku obce (pole place).

export const KINDS = { register: "matrika", census: "sčítání lidu", chronicle: "kronika", land_book: "pozemková kniha" };

export function norm(text) {
  return (text || "").toLowerCase().replace(/ß/g, "ss").replace(/ł/g, "l").normalize("NFKD").replace(/\p{M}/gu, "");
}

export function slug(text) {
  return norm(text).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function fileId(portalId) {
  return String(portalId).replace(/:/g, "_");
}

const kindOf = vol => vol.kind || "register";

function years(text) {
  const nums = (String(text || "").match(/\d{4}/g) || []).map(Number);
  return nums.length ? [Math.min(...nums), Math.max(...nums)] : null;
}

// round() Pythonu: polovina k sudému číslu
function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

// str() Pythonu pro hodnoty z JSON (slovník oddílu nebo rejstříku se vypisuje jako v Pythonu)
export function pyStr(v, inner = false) {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "string") return inner ? pyStrLiteral(v) : v;
  if (Array.isArray(v)) return `[${v.map(x => pyStr(x, true)).join(", ")}]`;
  if (typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${pyStrLiteral(k)}: ${pyStr(x, true)}`).join(", ")}}`;
  return String(v);
}

function pyStrLiteral(s) {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  return q + s.replace(/\\/g, "\\\\").replace(new RegExp(q, "g"), "\\" + q).replace(/\n/g, "\\n") + q;
}

function placeNames(vol) {
  const names = [...(vol.places || [])];
  for (const alts of Object.values(vol.aliases || {})) names.push(...alts);
  return names;
}

function resolvePlace(vol, place) {
  if (/^\d+$/.test(String(place || ""))) {
    const hit = Object.entries(vol.place_codes || {}).find(([, c]) => c === Number(place));
    return hit ? hit[0] : place;
  }
  return place;
}

function placeInfo(vol, ref, name) {
  if (ref && ref.place && name && norm(ref.place.name) === norm(ownName(vol, name))) return ref.place;
  const info = { name: ownName(vol, name) };
  const code = (vol.place_codes || {})[info.name];
  if (code) info.kod = code;
  if (vol.district) info.okres = vol.district;
  return info;
}

function ownName(vol, name) {
  const own = (vol.places || []).find(p => norm(p) === norm(name));
  if (own !== undefined) return own;
  const alias = Object.entries(vol.aliases || {}).find(([, alts]) => alts.map(norm).includes(norm(name)));
  return alias ? alias[0] : name;
}

function covers(vol, place, year, kind) {
  if (kindOf(vol) !== "register") return false;
  if (place && !placeNames(vol).map(norm).includes(norm(place))) return false;
  for (const [k, span] of Object.entries(vol.records || {})) {
    if (kind && k.replace(/^i+/, "") !== kind) continue;
    const y = years(span);
    if (y && y[0] <= year && year <= y[1]) return true;
  }
  return false;
}

function relevantPoints(vol, place, kind) {
  const pts = (vol.points || []).filter(p => p.year && (!kind || p.type === kind));
  if ((vol.order || "").startsWith("by_village") && place) {
    const local = pts.filter(p => norm(p.place) === norm(place));
    if (local.length) return [local, true];
  }
  return [pts, false];
}

const yearTo = p => (p.year_to ?? p.year);
const minBy = (arr, key) => arr.reduce((a, b) => (cmp(key(b), key(a)) < 0 ? b : a));
const maxBy = (arr, key) => arr.reduce((a, b) => (cmp(key(b), key(a)) > 0 ? b : a));
function cmp(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

export function estimate(pts, year) {
  const exact = pts.filter(p => p.year <= year && year <= yearTo(p));
  if (exact.length) return [Math.min(...exact.map(p => p.scan)), Math.max(...exact.map(p => p.scan)), "přímo z bodu"];
  const before = pts.filter(p => p.year <= year), after = pts.filter(p => yearTo(p) >= year);
  if (before.length && after.length) {
    const a = maxBy(before, p => [p.year, p.scan]), b = minBy(after, p => [p.year, p.scan]);
    if (b.year !== a.year) {
      const s = pyRound(a.scan + (year - a.year) * (b.scan - a.scan) / (b.year - a.year));
      return [s, s, `odhad mezi sn. ${a.scan} (${a.year}) a ${b.scan} (${b.year})`];
    }
  }
  return null;
}

function scanLink(vol, scan) {
  return vol.scan_url ? vol.scan_url.replace("{scan}", String(scan)) : `${vol.url} (snímek ${scan})`;
}

const sortBy = (arr, key) => [...arr].sort((a, b) => cmp([key(a)], [key(b)]));
const extras = (p, skip) => Object.entries(p).filter(([k]) => !skip.includes(k)).map(([k, v]) => `${k}=${pyStr(v)}`).join(" ");

// volumes: [[ref z rozcestníku obce, svazek], …]
export function report(volumes, place, year, kind) {
  const out = [], asked = place;
  const districts = [...new Set(volumes.map(([ref, v]) => placeInfo(v, ref, resolvePlace(v, place)).okres || "?"))].sort();
  if (place && districts.length > 1)
    out.push(`⚠ ${place} je v mapě ve více okresech (${districts.join(", ")}) – u každé knihy je okres; ` +
             "upřesni okres nebo hledej podle kódu RÚIAN");
  for (const [ref, vol] of volumes) {
    place = resolvePlace(vol, asked);
    if (!covers(vol, place, year, kind)) continue;
    const info = place ? placeInfo(vol, ref, place) : {};
    const rec = Object.entries(vol.records).map(([k, v]) => `${k} ${v}`).join(", ");
    const where = info.okres ? `; ${info.name}, okres ${info.okres}` : "";
    out.push(`\n${vol.signature} (${vol.archive}, ${vol.portal} ${vol.portal_id}${where}) – ${rec}`);
    out.push(`  uspořádání: ${vol.order ?? "?"}; snímků: ${vol.scans ?? "?"}`);
    if (vol.index) out.push(`  rejstřík: ${pyStr(vol.index)}`);
    let [pts, local] = relevantPoints(vol, place, kind);
    if (!(vol.points || []).length)
      out.push("  orientační body zatím nejsou (kniha je jen z katalogu archivu) – po přečtení snímku zapiš bod");
    if ((vol.order || "").startsWith("by_village") && !local) {
      out.push(`  ⚠ kniha je po vsích a oddíl ${place} v mapě zatím není – odhad podle jiných vsí nemá smysl`);
      pts = [];
    }
    for (const s of vol.sections || []) if (!place || norm(s.place) === norm(place)) out.push(`  oddíl: ${pyStr(s)}`);
    const near = sortBy(pts, p => Math.abs(p.year - year)).slice(0, 4);
    for (const p of sortBy(near, p => p.scan)) {
      const mark = p.verified ? " ✓ověřený" : "";
      out.push(`  bod: sn. ${p.scan} = ${pyStr(p.type)} ${p.year} ${extras(p, ["scan", "type", "year", "verified", "by"])}${mark}`);
    }
    const est = estimate(pts, year);
    if (est) {
      const [lo, hi, how] = est;
      out.push(`  → začni na ${lo === hi ? `sn. ${lo}` : `sn. ${lo}–${hi}`} (${how}): ${scanLink(vol, lo)}`);
    } else out.push(`  kniha: ${vol.url}`);
    for (const n of vol.notes || []) out.push(`  pozn.: ${n}`);
  }
  const other = [...new Set(volumes.filter(([, v]) => kindOf(v) !== "register")
    .map(([, v]) => `${KINDS[kindOf(v)]} ${v.years ?? "?"}`))].sort();
  const hint = other.length ? `\nDalší prameny k obci v mapě: ${other.join(", ")} (najdi_pramen)` : "";
  if (!out.some(l => l.startsWith("\n")))
    return `Žádná kniha v mapě nepokrývá ${asked} ${year} ${kind || ""}. (Mapa je zatím malá – přidej ji.)${hint}`;
  return out.join("\n").replace(/^\n+/, "") + hint;
}

function houseRange(text) {
  const nums = (String(text ?? "").match(/\d+/g) || []).map(Number);
  return nums.length ? [Math.min(...nums), Math.max(...nums)] : null;
}

function estimateHouse(pts, house) {
  const ranged = pts.map(p => [houseRange(p.house), p]).filter(([r]) => r);
  const exact = ranged.filter(([r]) => r[0] <= house && house <= r[1]).map(([, p]) => p);
  if (exact.length) return [Math.min(...exact.map(p => p.scan)), Math.max(...exact.map(p => p.scan)), "přímo z bodu"];
  const before = ranged.filter(([r]) => r[1] < house), after = ranged.filter(([r]) => r[0] > house);
  if (before.length && after.length) {
    const [ra, a] = maxBy(before, ([r, p]) => [r[1], p.scan]), [rb, b] = minBy(after, ([r, p]) => [r[0], p.scan]);
    const s = pyRound(a.scan + (house - ra[1]) * (b.scan - a.scan) / (rb[0] - ra[1]));
    return [s, s, `odhad mezi sn. ${a.scan} (čp. ${a.house}) a sn. ${b.scan} (čp. ${b.house})`];
  }
  return null;
}

export function reportSources(volumes, place, year = null, house = null, kind = null) {
  const out = [], asked = place;
  for (const [ref, vol] of volumes) {
    const k = kindOf(vol);
    if (k === "register" || (kind && k !== kind)) continue;
    place = resolvePlace(vol, asked);
    const info = place ? placeInfo(vol, ref, place) : {};
    const where = info.okres ? `; ${info.name}, okres ${info.okres}` : "";
    out.push(`\n${vol.signature} – ${KINDS[k]} ${vol.years ?? "?"} (${vol.archive}, ${vol.portal} ${vol.portal_id}${where})`);
    out.push(`  snímků: ${vol.scans ?? "?"}`);
    let pts = vol.points || [];
    const local = pts.filter(p => place && norm(p.place) === norm(place));
    if (local.length) pts = local;
    if (year && k !== "chronicle" && pts.some(p => p.year === year)) pts = pts.filter(p => p.year === year);
    if (!pts.length) out.push("  orientační body zatím nejsou – po přečtení snímku zapiš bod (čp., rok, téma)");
    let est = null, near;
    if (house !== null && house !== undefined) {
      near = sortBy(pts.filter(p => houseRange(p.house)), p => Math.min(...houseRange(p.house).map(n => Math.abs(house - n)))).slice(0, 4);
      est = estimateHouse(pts, house);
    } else if (year) {
      const dated = pts.filter(p => p.year);
      near = sortBy(dated, p => Math.abs(p.year - year)).slice(0, 4);
      est = estimate(dated, year);
    } else near = pts.slice(0, 8);
    for (const p of sortBy(near, p => p.scan)) {
      const mark = p.verified ? " ✓ověřený" : "";
      out.push(`  bod: sn. ${p.scan} ${extras(p, ["scan", "verified", "by"])}${mark}`);
    }
    for (const p of pts.filter(p => p.topic && !near.includes(p)).slice(0, 6))
      out.push(`  téma: sn. ${p.scan} ${p.topic}` + (p.year ? ` (${p.year})` : ""));
    if (est) {
      const [lo, hi, how] = est;
      out.push(`  → začni na ${lo === hi ? `sn. ${lo}` : `sn. ${lo}–${hi}`} (${how}): ${scanLink(vol, lo)}`);
    } else out.push(`  kniha: ${vol.url}`);
    for (const n of vol.notes || []) out.push(`  pozn.: ${n}`);
  }
  if (!out.length) {
    const what = KINDS[kind] || "sčítání lidu, kronika ani pozemková kniha";
    return `Pro ${asked} v mapě není ${what}. (Mapa je zatím malá – přidej ji.)`;
  }
  return out.join("\n").replace(/^\n+/, "");
}
