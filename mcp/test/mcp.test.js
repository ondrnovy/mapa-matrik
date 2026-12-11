// node --test mcp/test – bez sítě: mapa na GitHub Pages je nahrazená pamětí.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { obsluz } from "../src/index.js";
import { estimate, pyStr, slug } from "../src/mapa.js";

const VOL = {
  schema: 1, archive: "soa-praha", portal: "ebadatelna", portal_id: "4889", signature: "Čistá 06", parish: "Čistá",
  url: "https://ebadatelna.soapraha.cz/pages/MatrikaPage/matrikaId/4889", scan_url: "https://ebadatelna.soapraha.cz/d/4889/{scan}",
  places: ["Čistá", "Krakov"], records: { N: "1778–1817" }, scans: 120, order: "chronological",
  points: [{ scan: 10, type: "N", year: 1780, verified: true }, { scan: 50, type: "N", year: 1790, verified: false }],
};
const MAPA = {
  "obce/krakov.json": [{ archive: "soa-praha", portal_id: "4889", path: "svazky/soa-praha/4889.json",
                         place: { name: "Krakov", kod: 72338, obec: "Krakov", okres: "Rakovník" } }],
  "svazky/soa-praha/4889.json": VOL,
};
const fakeFetch = async url => {
  const path = decodeURIComponent(url.replace("https://ondrnovy.github.io/mapa-matrik/v1/", ""));
  return path in MAPA ? new Response(JSON.stringify(MAPA[path])) : new Response("", { status: 404 });
};
const post = body => worker.fetch(new Request("https://x.dev/mcp", { method: "POST", body: JSON.stringify(body),
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" } }), {}, {}, fakeFetch);

test("odhad a pomocné funkce jako v Pythonu", () => {
  assert.deepEqual(estimate(VOL.points, 1785), [30, 30, "odhad mezi sn. 10 (1780) a 50 (1790)"]);
  assert.deepEqual(estimate([{ scan: 1, year: 1800 }, { scan: 4, year: 1802 }], 1801).slice(0, 2), [2, 2], "round k sudému");
  assert.equal(estimate(VOL.points, 1700), null);
  assert.equal(pyStr({ refers_to: "page", volume: "soa-praha/4888", ok: true }), "{'refers_to': 'page', 'volume': 'soa-praha/4888', 'ok': True}");
  assert.equal(slug("Wisła"), "wisla");
  assert.equal(slug("Nová Ves u Žďáru"), "nova-ves-u-zdaru");
});

test("initialize, tools/list a notifikace", async () => {
  const init = await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, "mapa-matrik");
  const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(list.result.tools.map(t => t.name), ["najdi_svazek", "najdi_pramen", "svazek"]);
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await obsluz({ jsonrpc: "2.0", id: 3, method: "nic" })).error.code, -32601);
});

test("najdi_svazek a svazek nad mapou", async () => {
  const call = async (name, args) => (await (await post({ jsonrpc: "2.0", id: 4, method: "tools/call",
                                                           params: { name, arguments: args } })).json()).result;
  const r = await call("najdi_svazek", { obec: "Krakov", rok: 1785, druh: "N" });
  assert.equal(r.isError, false);
  assert.match(r.content[0].text, /^Čistá 06 \(soa-praha, ebadatelna 4889; Krakov, okres Rakovník\) – N 1778–1817/);
  assert.match(r.content[0].text, /bod: sn\. 10 = N 1780  ✓ověřený/);
  assert.match(r.content[0].text, /→ začni na sn\. 30 \(odhad mezi sn\. 10 \(1780\) a 50 \(1790\)\): https:\/\/ebadatelna\.soapraha\.cz\/d\/4889\/30/);
  assert.match((await call("najdi_svazek", { obec: "Nikde", rok: 1800 })).content[0].text, /^Žádná kniha v mapě nepokrývá Nikde 1800/);
  assert.equal(JSON.parse((await call("svazek", { archive: "soa-praha", portal_id: "4889" })).content[0].text).signature, "Čistá 06");
  assert.equal((await call("svazek", { archive: "../x", portal_id: "1" })).isError, true);
});

test("jiné cesty a metody", async () => {
  const info = await worker.fetch(new Request("https://x.dev/"), {}, {}, fakeFetch);
  assert.match(await info.text(), /claude mcp add --transport http mapa-matrik https:\/\/x\.dev\/mcp/);
  assert.equal((await worker.fetch(new Request("https://x.dev/mcp"), {}, {}, fakeFetch)).status, 405);
  const bad = await worker.fetch(new Request("https://x.dev/mcp", { method: "POST", body: "{" }), {}, {}, fakeFetch);
  assert.equal((await bad.json()).error.code, -32700);
});
