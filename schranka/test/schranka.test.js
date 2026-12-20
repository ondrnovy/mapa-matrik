// node --test schranka/test – bez sítě: GitHub API je nahrazené pamětí.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { overPrispevek, pridejBody, pridejRadky, pseudonym, portalId, Chyba } from "../src/index.js";

const BOD = { archive: "soa-plzen", portal_id: "kozlany-22", signature: "Kožlany 22", scan: 40, type: "Z", year: 1914 };
const ZAPIS = { archiv: "portafontium", kniha: "kozlany-22", nazev: "Kožlany 22", url: "https://www.portafontium.eu/register/soap-pn/kozlany-22",
  snimek: "74", datum: "1918-01-17", typ: "Z", obec: "Kožlany 303", osoby: "zemřelý: Oldřich Nový", ostatni: "záškrt",
  jistota: "vysoká", cetl: "claude-opus-5-5/high 2026-11-11 (z rodokmenu)" };

test("ověření: lhůty, formát, neznámé archivy", () => {
  assert.equal(overPrispevek({ body: [BOD], zapisy: [ZAPIS] }, 2026).zapisy[0].radek.obec, "Kožlany 303");
  const chyba = (d, re) => assert.throws(() => overPrispevek(d, 2026), e => e instanceof Chyba && re.test(e.message));
  chyba({ zapisy: [{ ...ZAPIS, datum: "1960-02-03" }] }, /mladší než 75/);
  chyba({ zapisy: [{ ...ZAPIS, typ: "N", datum: "1930-01-01" }] }, /mladší než 100/);
  chyba({ zapisy: [{ ...ZAPIS, osoby: "a\tb" }] }, /tabulátorů/);
  chyba({ zapisy: [{ ...ZAPIS, cetl: "Claude" }] }, /model\/effort/);
  chyba({ zapisy: [{ ...ZAPIS, cetl: "jan.novak@example.com + claude-opus-5-5/high" }] }, /pole cetl: e-mail/);
  chyba({ zapisy: [{ ...ZAPIS, ostatni: "volat +420 601 234 567" }] }, /pole ostatni: e-mail/);
  chyba({ zapisy: [{ ...ZAPIS, nazev: "/Users/jan/kniha" }] }, /pole nazev: e-mail/);
  chyba({ zapisy: [{ ...ZAPIS, datum: "12. 3. 1817" }] }, /datum 12\. 3\. 1817/);
  chyba({ zapisy: [{ ...ZAPIS, datum: "1817-13-01" }] }, /datum 1817-13-01/);
  const nejiste = overPrispevek({ zapisy: [{ ...ZAPIS, datum: "1806-05-10 [?]" }, { ...ZAPIS, datum: "1739 [?]", ostatni: "" },
    { ...ZAPIS, datum: "1786/1787" }, { ...ZAPIS, datum: "~1723" }] }, 2026).zapisy.map(z => z.radek);
  assert.deepEqual(nejiste.map(r => r.datum), ["1806-05-10", "1739", "1786/1787", "~1723"]);
  assert.deepEqual(nejiste.map(r => r.ostatni), ["záškrt; datum čteno nejistě", "datum čteno nejistě", "záškrt", "záškrt"]);
  chyba({ body: [{ ...BOD, archive: "mza" }] }, /nezná/);
  chyba({ body: [{ ...BOD, portal_id: "../x" }] }, /portal_id/);
  chyba({ body: [{ ...BOD, url: "https://zlo.example/x" }] }, /portál archivu/);
  chyba({}, /prázdný/);
  chyba({ body: Array.from({ length: 16 }, (_, i) => ({ ...BOD, portal_id: `kniha-${i}` })) }, /nejvýš 15 knih/);
});

test("body: bez duplicit, rozsah knihy, zdroj", () => {
  const vol = { points: [{ scan: 40, type: "Z", year: 1914 }], records: { Z: "1900–1949" }, sources: [] };
  assert.equal(pridejBody(vol, [{ scan: 40, type: "Z", year: 1914 }, { scan: 90, type: "Z", year: 1951 }], "2026-11-11"), 1);
  assert.equal(vol.records.Z, "1900–1951");
  assert.equal(vol.points[1].by, "schranka");
  assert.deepEqual(vol.sources, [{ by: "schranka", date: "2026-11-11" }]);
});

test("řádky indexu: hlavička, bez duplicit", () => {
  const { tsv, pridano } = pridejRadky(null, [{ snimek: "74", datum: "1918-01-17", typ: "Z", osoby: "x" }]);
  assert.equal(pridano, 1);
  assert.match(tsv, /^snimek\tdatum\ttyp\tobec\tosoby\tostatni\tjistota\tcetl\todkaz\n74\t1918-01-17\tZ\t\tx\t/);
  assert.equal(pridejRadky(tsv, [{ snimek: "74", datum: "1918-01-17", typ: "Z", osoby: "y" }]).pridano, 0);
  const s1 = pridejRadky(null, [{ snimek: "74", datum: "1918-01-17", typ: "Z", osoby: "x", cetl: "claude-opus-5-5/high 2026-11-11" }]).tsv;
  assert.equal(pridejRadky(s1, [{ snimek: "74", datum: "1918-01-17", typ: "Z", osoby: "x", cetl: "claude-opus-5-5/high 2026-11-16" }]).pridano, 0, "totéž čtení");
  assert.equal(pridejRadky(s1, [{ snimek: "74", datum: "1918-01-17", typ: "Z", osoby: "x", cetl: "claude-sonnet-5-5/high 2026-11-16" }]).pridano, 1, "druhé čtení");
});

function falesnyGitHub({ vetve = {}, otevrene = {}, navic = {} } = {}) {
  const volani = [], tela = [];
  const soubory = { "ondrnovy/mapa-matrik:data/soa-plzen/kozlany-22.json": JSON.stringify({ schema: 1, archive: "soa-plzen", points: [], records: {}, sources: [] }), ...navic };
  const fetchFn = async (url, opt) => {
    const cesta = url.replace("https://api.github.com", "");
    volani.push(`${opt.method} ${cesta.split("?")[0]}`);
    if (opt.body) tela.push(JSON.parse(opt.body));
    const ok = d => new Response(JSON.stringify(d), { status: 200 });
    let m;
    if ((m = cesta.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/([^?]+)/))) {
      const obsah = soubory[`${m[1]}:${decodeURI(m[2])}`];
      return obsah ? ok({ content: Buffer.from(obsah).toString("base64") }) : new Response("", { status: 404 });
    }
    if (cesta.includes("/git/ref/heads/main")) return ok({ object: { sha: "abc" } });
    if ((m = cesta.match(/\/git\/ref\/heads\/(.+)$/))) {
      return vetve[m[1]] ? ok({ object: { sha: vetve[m[1]] } }) : new Response("", { status: 404 });
    }
    if ((m = cesta.match(/\/pulls\?state=open&head=[^:]+:(.+)$/))) return ok(otevrene[m[1]] ? [{ html_url: otevrene[m[1]] }] : []);
    if (opt.method === "PATCH" && cesta.includes("/git/refs/heads/")) return ok({});
    if (cesta.includes("/git/commits/") && !cesta.endsWith("/git/commits")) return ok({ tree: { sha: "t0" } });
    if (cesta.includes("/git/commits/abc")) return ok({ tree: { sha: "t0" } });
    if (cesta.endsWith("/git/trees")) return ok({ sha: "t1" });
    if (cesta.endsWith("/git/commits")) return ok({ sha: "c1" });
    if (cesta.endsWith("/git/refs") || cesta.endsWith("/merge-upstream")) return ok({});
    if (cesta.endsWith("/pulls")) return ok({ html_url: `https://github.com${cesta.replace("/repos", "").replace("/pulls", "/pull/1")}` });
    return new Response("?", { status: 500 });
  };
  return { fetchFn, volani, tela };
}

const ENV = { GITHUB_TOKEN: "x", REPO_MAPA: "ondrnovy/mapa-matrik", REPO_INDEXU: "pe-pan/matriky-index", FORK_INDEXU: "ondrnovy/matriky-index" };

test("řádky indexu: doslovný text zápisu rozšíří hlavičku", () => {
  const stary = "snimek\tdatum\ttyp\tobec\tosoby\tostatni\tjistota\tcetl\todkaz\n1\t1800-01-01\tN\tA\tdítě: X\t\tvysoká\tJan 2026-01-01\t\n";
  const radek = overPrispevek({ zapisy: [{ ...ZAPIS, text: "Die 17 Jan:|obiit Udalricus" }] }, 2026).zapisy[0].radek;
  const { tsv } = pridejRadky(stary, [radek, { ...radek, snimek: "75", text: undefined }]);
  const radky = tsv.replace(/\n$/, "").split("\n").map(l => l.split("\t"));
  assert.equal(radky[0][9], "text");
  assert.equal(radky[1].length, 9);
  assert.equal(radky[2][9], "Die 17 Jan:|obiit Udalricus");
  assert.equal(radky[3].length, 9);
  assert.equal(pridejRadky(null, [{ ...radek, text: undefined }]).tsv.split("\n")[0].split("\t").length, 9);
  assert.throws(() => overPrispevek({ zapisy: [{ ...ZAPIS, text: "a\nb" }] }, 2026), /pole text/);
});

test("celý požadavek: dva PR", async () => {
  const { fetchFn, volani } = falesnyGitHub();
  const req = new Request("https://s.example/v1/prispevek", { method: "POST", body: JSON.stringify({ body: [BOD], zapisy: [ZAPIS] }) });
  const r = await worker.fetch(req, ENV, {}, fetchFn);
  const data = await r.json();
  assert.equal(r.status, 200, JSON.stringify(data));
  assert.match(data.mapa, /mapa-matrik\/pull/);
  assert.match(data.index, /pe-pan\/matriky-index\/pull/);
  assert.ok(volani.includes("GET /repos/pe-pan/matriky-index/git/ref/heads/main"));
  assert.ok(!volani.some(v => v.includes("merge-upstream")), "main forku se nesynchronizuje");
  assert.ok(!volani.some(v => /merge$|\/merges/.test(v) && !v.includes("merge-upstream")), "schránka nic neslučuje");
});

test("špatný požadavek: 400, bez volání GitHubu", async () => {
  const { fetchFn, volani } = falesnyGitHub();
  const r = await worker.fetch(new Request("https://s.example/v1/prispevek", { method: "POST", body: "{" }), ENV, {}, fetchFn);
  assert.equal(r.status, 400);
  assert.equal(volani.length, 0);
});

test("rozsah knihy z katalogu a nástroj v popisu PR", async () => {
  const { fetchFn, tela } = falesnyGitHub();
  const bod = { ...BOD, type: "N", year: 1902, records: { N: "1900–1905" } };
  const req = new Request("https://s.example/v1/prispevek", { method: "POST", body: JSON.stringify({ nastroj: "dejiny-domu/sdileni.py", body: [bod] }) });
  const r = await worker.fetch(req, ENV, {}, fetchFn);
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const strom = tela.find(t => t.tree);
  const kniha = JSON.parse(strom.tree[0].content);
  assert.equal(kniha.records.N, "1900–1905");
  assert.match(tela.find(t => t.title).body, /nástroj: dejiny-domu\/sdileni\.py/);
});

test("rozsah knihy: špatný tvar je 400", async () => {
  const { fetchFn, volani } = falesnyGitHub();
  const bod = { ...BOD, records: { N: "1900 až 1905" } };
  const r = await worker.fetch(new Request("https://s.example/v1/prispevek", { method: "POST", body: JSON.stringify({ body: [bod] }) }), ENV, {}, fetchFn);
  assert.equal(r.status, 400);
  assert.equal(volani.length, 0);
});

test("další archivy: nová kniha ARON s odkazem, bez odkazu 400", async () => {
  const aron = { archive: "soa-zamrsk", portal_id: "0a1b2c3d-4e5f", signature: "Holice 12", scan: 5, type: "N", year: 1890,
    url: "https://aron.vychodoceskearchivy.cz/apu/0a1b2c3d-4e5f" };
  const posli = async b => {
    const gh = falesnyGitHub();
    const r = await worker.fetch(new Request("https://s.example/v1/prispevek", { method: "POST", body: JSON.stringify({ body: [b] }) }), ENV, {}, gh.fetchFn);
    return { r, data: await r.json(), ...gh };
  };
  const ok = await posli(aron);
  assert.equal(ok.r.status, 200, JSON.stringify(ok.data));
  const vol = JSON.parse(ok.tela.find(t => t.tree).tree[0].content);
  assert.equal(vol.portal, "aron");
  assert.equal(vol.url, aron.url);
  const bez = await posli({ ...aron, url: undefined });
  assert.equal(bez.r.status, 400);
  assert.match(bez.data.chyba, /potřebuje url/);
  assert.ok(!bez.volani.some(v => v.endsWith("/pulls")));
  const cizi = await posli({ ...aron, url: "https://www.portafontium.eu/register/soap-pn/x" });
  assert.match(cizi.data.chyba, /portál archivu soa-zamrsk/);
});

const KLIC = "k".repeat(40);

test("pseudonym: stejný klíč stejný, jiný klíč jiný, bez tajemství žádný", async () => {
  const a = await pseudonym("tajne", KLIC);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(await pseudonym("tajne", KLIC), a);
  assert.notEqual(await pseudonym("tajne", "j".repeat(40)), a);
  assert.notEqual(await pseudonym("jine", KLIC), a);
  assert.equal(await pseudonym(undefined, KLIC), null);
  assert.equal(await pseudonym("tajne", undefined), null);
});

test("ověření: klíč a snímek Porta fontium", () => {
  const chyba = (d, re) => assert.throws(() => overPrispevek(d, 2026), e => e instanceof Chyba && re.test(e.message));
  chyba({ zapisy: [ZAPIS], klic: "kratky" }, /klic/);
  chyba({ zapisy: [{ ...ZAPIS, snimek: "0740-z" }] }, /pořadí v prohlížeči/);
  assert.equal(overPrispevek({ zapisy: [{ ...ZAPIS, archiv: "vca", kniha: "0a1b2c3d" }], klic: KLIC }, 2026).klic, KLIC);
});

test("pseudonym: denní PR přispěvatele, další odeslání téhož dne do něj přidá commit", async () => {
  const env = { ...ENV, PSEUDONYM_TAJEMSTVI: "tajne" };
  const kdo = await pseudonym("tajne", KLIC);
  const den = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const vetev = `schranka-${kdo}-${den}`;
  const posli = gh => worker.fetch(new Request("https://s.example/v1/prispevek",
    { method: "POST", body: JSON.stringify({ zapisy: [ZAPIS], klic: KLIC }) }), env, {}, gh.fetchFn);

  const prvni = falesnyGitHub();
  const r1 = await posli(prvni);
  assert.equal(r1.status, 200, JSON.stringify(await r1.clone().json()));
  const pr = prvni.tela.find(t => t.title);
  assert.equal(pr.head, `ondrnovy:${vetev}`);
  assert.match(pr.body, new RegExp(`<!-- prispevatel: ${kdo} -->`));
  assert.ok(prvni.tela.some(t => t.ref === `refs/heads/${vetev}`));

  const druhy = falesnyGitHub({ vetve: { [vetev]: "d1" }, otevrene: { [vetev]: "https://github.com/pe-pan/matriky-index/pull/7" } });
  const r2 = await posli(druhy);
  assert.equal((await r2.json()).index, "https://github.com/pe-pan/matriky-index/pull/7");
  assert.ok(druhy.volani.includes(`PATCH /repos/ondrnovy/matriky-index/git/refs/heads/${vetev}`));
  assert.ok(!druhy.volani.includes("POST /repos/pe-pan/matriky-index/pulls"), "nový PR nevzniká");
  assert.deepEqual(druhy.tela.find(t => t.parents)?.parents, ["d1"]);
});

test("kniha bez nového bodu: rozsah a obce se uloží", async () => {
  const kniha = { schema: 1, archive: "soa-praha", portal: "ebadatelna", portal_id: "4889", url: "https://ebadatelna.soapraha.cz/d/4889/",
    signature: "Beroun 52", parish: "Beroun", records: { N: "1902" }, points: [{ scan: 10, type: "N", year: 1902, by: "x" }], sources: [] };
  const posli = async vol => {
    const gh = falesnyGitHub({ navic: { "ondrnovy/mapa-matrik:data/soa-praha/4889.json": JSON.stringify(vol) } });
    const bod = { archive: "soa-praha", portal_id: "4889", scan: 10, type: "N", year: 1902, records: { N: "1900–1905" },
      places: ["Beroun", "Hlína"], place_codes: { "Hlína": 12345 } };
    const r = await worker.fetch(new Request("https://s.example/v1/prispevek", { method: "POST", body: JSON.stringify({ body: [bod] }) }), ENV, {}, gh.fetchFn);
    return { r, data: await r.json(), ...gh };
  };
  const ok = await posli(kniha);
  assert.equal(ok.r.status, 200, JSON.stringify(ok.data));
  assert.match(ok.data.mapa, /pull/);
  const vol = JSON.parse(ok.tela.find(t => t.tree).tree[0].content);
  assert.equal(vol.records.N, "1900–1905");
  assert.deepEqual(vol.places, ["Beroun", "Hlína"]);
  assert.deepEqual(vol.place_codes, { "Hlína": 12345 });
  assert.equal(vol.points.length, 1);
  assert.match(ok.tela.find(t => t.title).title, /doplněný rozsah nebo obce \(1\)/);
  assert.equal((await posli(vol)).data.mapa, null, "nic nového = žádný PR");
});

test("farnost, obce a tvar identifikátoru", () => {
  const b = overPrispevek({ body: [{ archive: "za-opava", portal_id: "BE930F8CF13C102F82550050568C0263", scan: 3, parish: "Rynárec",
    url: "https://digi.archives.cz/da/permalink?xid=be930f8c", places: ["Pavlov"], place_codes: { Pavlov: 1 } }] }, 2026).body[0];
  assert.equal(b.portal_id, "be930f8c-f13c-102f-8255-0050568c0263");
  assert.equal(b.kniha.parish, "Rynárec");
  assert.equal(portalId("ahmp", "144286c6-ccb6-4896-8f0c-7879316827d0"), "144286C6CCB648968F0C7879316827D0");
  assert.equal(portalId("soa-plzen", "kozlany-22"), "kozlany-22");
  assert.throws(() => overPrispevek({ body: [{ ...BOD, places: ["A"], place_codes: { B: 1 } }] }, 2026), /není v places/);
});
