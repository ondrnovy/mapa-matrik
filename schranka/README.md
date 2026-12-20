# Sběrná schránka

Cloudflare Worker, přes který můžou přispívat i lidé bez účtu GitHub (skill rodokmen, `tools/sdileni.py`).
Přijme orientační body a přepsané zápisy, ověří je a založí z nich pull requesty:

- **body** → [ondrnovy/mapa-matrik](https://github.com/ondrnovy/mapa-matrik) (sloučí je automatická kontrola PR jako ostatní datové PR),
- **zápisy** → [pe-pan/matriky-index](https://github.com/pe-pan/matriky-index) přes fork `ondrnovy/matriky-index` (slučuje správce indexu).

Schránka **nic neslučuje** – jen zakládá větve a PR. Kontrola dat a sloučení zůstávají v GitHub Actions obou repozitářů,
takže nesmysl nebo spam skončí jako zamítnutý PR.

## Co hlídá

- velikost (256 kB), nejvýš 500 bodů, 200 zápisů a 15 knih (mapa a index dohromady) najednou – víc pošli po dávkách, 10 odeslání z jedné IP za den, 300 celkem za den (KV `LIMITY`);
- body: archivy SOA Plzeň, SOA Praha, SOA Zámrsk, SOA Třeboň, SOA Litoměřice, ZA Opava, MZA Brno a AHMP (tabulka `ARCHIVY_MAPY`),
  známá pole, bez tabulátorů a nových řádků, odkaz knihy jen na portál toho archivu; nová kniha mimo SOA Plzeň a Praha
  musí poslat `url` (adresu knihy schránka sestaví jen u těch dvou);
- zápisy: archivy indexu `portafontium`, `soapraha`, `ahmp`, `vca`, `mza`, `zaopava`, `soatrebon`, formát řádku indexu,
  lhůty (narození 100 let, sňatky a úmrtí 75 let), `cetl` s modelem/effortem, jistota; u Porta fontium snímek jako
  pořadí v prohlížeči portálu, ne číslo souboru (`0740-z` odmítne);
- zápisy: datum ve tvaru indexu (`1756-01-14`, `1757-04`, `~1723`, rozsah `1756–1758` nebo `1786/1787`); z data
  s `[?]` na konci otazník odebere a do `ostatni` připíše „datum čteno nejistě“;
- zápisy: e-mail, telefon nebo cestu na disk v kterémkoli poli odmítne – do `cetl` patří jméno nebo přezdívka
  a model/effort, ne adresa;
- duplicity: bod, který v knize už je, se nepřidá; řádek indexu se stejným snímkem, datem a druhem jen tehdy, když ho
  četl jiný člověk nebo jiný model (`cetl` bez data) – nezávislé druhé čtení jde vedle prvního.

## API

`POST /v1/prispevek`, JSON:

```json
{"body": [{"archive": "soa-plzen", "portal_id": "kozlany-22", "signature": "Kožlany 22", "url": "https://www.portafontium.eu/register/soap-pn/kozlany-22",
           "scan": 40, "type": "Z", "year": 1914}],
 "zapisy": [{"archiv": "portafontium", "kniha": "kozlany-22", "nazev": "Kožlany 22", "url": "…", "snimek": "74", "datum": "1918-01-17", "typ": "Z",
             "obec": "Kožlany 303", "osoby": "zemřelý: …", "ostatni": "…", "jistota": "vysoká", "cetl": "claude-opus-5-5/high 2026-11-11 (z rodokmenu)"}]}
```

Nepovinně:
- u zápisu `"text": "…"` – celý zápis doslovně, konec každého řádku zápisu `|` (do 4000 znaků; formát v `docs/FORMAT.md`
  indexu). Index ho od 20. 12. 2026 u čtení jazykovým modelem vyžaduje, bez něj PR neprojde jeho kontrolou. Schránka
  ho zapíše do sloupce `text` a hlavičku souboru o něj rozšíří;
- `"klic": "…"` – náhodný řetězec 32–128 znaků (A–Z, a–z, 0–9, `_`, `-`), který si klient vytvoří jednou a nikde
  neukazuje. Schránka z něj spočítá pseudonym (HMAC se svým tajemstvím `PSEUDONYM_TAJEMSTVI`) a zapíše ho do popisu
  PR (`<!-- prispevatel: <pseudonym> -->`): index podle něj rozliší přispěvatele, kteří všichni posílají pod účtem
  schránky, a ověřené z nich slučuje sám. Zápisy jednoho pseudonymu za den jdou do jednoho PR indexu (větev
  `schranka-<pseudonym>-<den>`); další odeslání téhož dne do něj přidá commit;
- `"nastroj": "rodokmen/sdileni.py"` – čím byl příspěvek poslán (do 80 znaků); objeví se v popisu PR;
- u bodu `"records": {"N": "1900–1905"}` – rozsah let knihy z katalogu archivu (druhy N, O, Z). Kniha se pak v mapě
  najde pro celý rozsah, ne jen pro roky poslaných bodů; existující rozsah se jen rozšíří.
- u bodu `"places": ["Pavlov"]` a `"place_codes": {"Pavlov": 12345}` – obce knihy a kódy částí obcí z RÚIAN (viz
  `docs/FORMAT.md`); u existující knihy se nové obce přidají, existující kódy se nepřepisují;
- u bodu `"parish"` – farnost nové knihy (jinak se odvodí z `signature` bez čísla na konci).

Rozsah let a obce se uloží i tehdy, když žádný bod nepřibude (PR „Knihy ze schránky: doplněný rozsah nebo obce“).
`portal_id` schránka sjednotí s mapou: uuid (ARON, digitální badatelny Opava a Litoměřice) malými písmeny s pomlčkami,
xid AHMP velkými bez pomlček.

Odpověď `{"mapa": "<odkaz na PR>|null", "index": "<odkaz na PR>|null"}`, chyba `{"chyba": "…"}` s kódem 400/413/429.

## Nasazení (jednou)

Potřeba: účet Cloudflare (zdarma) a token GitHub účtu, pod kterým schránka zakládá PR.

1. Cloudflare: v dashboardu **My Profile → API Tokens → Create Token → „Edit Cloudflare Workers“** (přidej i
   *Workers KV Storage: Edit*). Token a Account ID ulož mimo git, např. `~/.config/mapa-matrik/cloudflare.env`:
   `CLOUDFLARE_API_TOKEN=…` a `CLOUDFLARE_ACCOUNT_ID=…` (`chmod 600`).
2. GitHub: **Settings → Developer settings → Personal access tokens (classic)**, jen scope `public_repo`
   (zakládá větve a PR ve veřejných repozitářích; nic víc). Fork `ondrnovy/matriky-index` musí existovat.
3. Ze složky `schranka/`:
   ```bash
   set -a; . ~/.config/mapa-matrik/cloudflare.env; set +a
   npx -y wrangler@4 kv namespace create LIMITY      # id dej do wrangler.toml
   npx -y wrangler@4 secret put GITHUB_TOKEN         # vlož token z kroku 2
   npx -y wrangler@4 secret put PSEUDONYM_TAJEMSTVI  # náhodný řetězec; po změně dostanou přispěvatelé nové pseudonymy
   npx -y wrangler@4 deploy
   ```
4. Adresu (`https://mapa-matrik-schranka.<účet>.workers.dev`) dej do `SCHRANKA` v `tools/sdileni.py` skillu rodokmen.

Test bez sítě: `cd schranka && node --test test/schranka.test.js`.
