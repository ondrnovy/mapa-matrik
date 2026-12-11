"""Server MCP pro Mapu matrik (stdio, jen standardní knihovna Pythonu).

Přidání do Claude Code:  claude mcp add mapa-matrik -- python3 /cesta/k/mapa-matrik/tools/mcp_server.py
Přepínač --lokalne čte jen místní data repozitáře; jinak zveřejněnou mapu (při nedostupnosti místní data).
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import body
from klient import source
from mapa import report, report_sources

STR = {"type": "string"}
INT = {"type": "integer"}
OBEC = {**STR, "description": "obec nebo ves, např. Krakov; funguje i německý název (Koschlan) nebo kód části obce "
                              "RÚIAN, např. 72061"}
OKRES = {**STR, "description": "okres, např. Rakovník – zadej u obcí, kterých je v ČR víc se stejným názvem"}
ARCHIV = {**STR, "description": "archiv v mapě, jak ho vrací najdi_svazek, např. soa-praha, soa-plzen, mza-brno, "
                                "za-opava"}
ID_KNIHY = {**STR, "description": "ID knihy na portálu archivu, jak ho vrací najdi_svazek, např. 4889 nebo chric-12"}
CTENI = {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True}
ZAPIS = {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}

TOOLS = [
    {
        "name": "najdi_svazek",
        "description": "Najde matriční knihu a snímek, který otevřít pro obec, rok a druh zápisu. Volej před otevřením "
                       "knihy v archivu, ať nelistuješ od začátku. Vrací text: knihy, které obec a rok pokrývají "
                       "(signatura, archiv, odkaz), nejbližší orientační body a odhad snímku. Odhad mezi dvěma body je "
                       "lineární, ověř ho na snímku. Jen čte; když obec v mapě není, řekne to. Pro sčítání, kroniky "
                       "a pozemkové knihy použij najdi_pramen.",
        "inputSchema": {"type": "object", "required": ["obec", "rok"], "properties": {
            "obec": OBEC,
            "okres": OKRES,
            "rok": {**INT, "description": "rok zápisu, který hledáš, např. 1787"},
            "druh": {**STR, "enum": ["N", "O", "Z"],
                     "description": "N narození, O oddaní, Z zemřelí; bez něj všechny druhy"}}},
        "annotations": {"title": "Najdi matriku a snímek", **CTENI},
    },
    {
        "name": "najdi_pramen",
        "description": "Najde další knihy obce mimo matriky: sčítání lidu a pozemkové knihy (který snímek je které "
                       "číslo domu) a kroniky obcí a škol (který snímek je který rok, témata jako seznam domů nebo "
                       "válka). Pro dům zadej cp, pro kroniku rok. Vrací text: knihy s odkazem, orientační body "
                       "a odhad snímku. Jen čte. Pro matriky (narození, oddaní, zemřelí) použij najdi_svazek.",
        "inputSchema": {"type": "object", "required": ["obec"], "properties": {
            "obec": OBEC,
            "okres": OKRES,
            "druh": {**STR, "enum": ["census", "chronicle", "land_book"],
                     "description": "census sčítání lidu, chronicle kronika, land_book pozemková kniha; bez něj vše"},
            "cp": {**INT, "description": "číslo popisné domu, např. 74"},
            "rok": {**INT, "description": "rok (u kroniky rok událostí, u sčítání rok sčítání)"}}},
        "annotations": {"title": "Najdi sčítání, kroniku, pozemkovou knihu", **CTENI},
    },
    {
        "name": "svazek",
        "description": "Vrátí celou mapu jedné knihy jako JSON: uspořádání (po letech nebo po vsích), rejstřík, oddíly "
                       "a všechny orientační body (snímek, druh, rok, ves, strana). Použij, když najdi_svazek nestačí "
                       "a chceš listovat od nejbližšího bodu sám. Jen čte; když kniha v mapě není, vrátí "
                       "„Kniha v mapě není.“",
        "inputSchema": {"type": "object", "required": ["archive", "portal_id"], "properties": {
            "archive": ARCHIV, "portal_id": ID_KNIHY}},
        "annotations": {"title": "Mapa knihy", **CTENI},
    },
    {
        "name": "pridej_bod",
        "description": "Zapíše orientační bod, který jsi právě viděl na snímku: snímek a co na něm začíná (rok, ves, "
                       "strana, písmena rejstříku). Jen to, co je na snímku vidět, žádné odhady ani jména osob. Zápis "
                       "jde jen do místní fronty (~/.local/share/mapa-matrik/body.jsonl), na web ani do archivu nic "
                       "neposílá; do mapy ho odešle uživatel příkazem `python3 tools/body.py odeslat` (pull request). "
                       "Duplicitní bod se při odeslání přeskočí. Kniha musí být v mapě, jinak nejdřív pridej_svazek. "
                       "Vrací uložený bod. Přepis zápisu (jména, data) patří do https://github.com/pe-pan/matriky-index.",
        "inputSchema": {"type": "object", "required": ["archive", "portal_id", "scan"], "properties": {
            "archive": ARCHIV, "portal_id": ID_KNIHY,
            "scan": {**INT, "minimum": 1, "description": "pořadové číslo snímku na portálu archivu"},
            "type": {**STR, "enum": ["N", "O", "Z", "iN", "iO", "iZ", "title", "blank"],
                     "description": "N/O/Z začátek narozených/oddaných/zemřelých, iN/iO/iZ rejstřík, title titulní "
                                    "list, blank prázdný list; u matrik povinné, u sčítání, kroniky a pozemkové "
                                    "knihy jen title nebo blank"},
            "year": {**INT, "description": "rok prvního zápisu na snímku"},
            "year_to": {**INT, "description": "poslední rok, když snímek pokrývá víc let"},
            "months": {**STR, "description": "měsíce na snímku římsky, např. I–IV"},
            "page": {**STR, "description": "strana nebo folio, jak je v knize, např. 86 nebo 12v"},
            "place": {**STR, "description": "ves, je-li kniha po vsích"},
            "letters": {**STR, "description": "u rejstříku písmena, např. L–M"},
            "house": {**STR, "description": "číslo popisné (sčítání, pozemková kniha), např. 74 nebo 70–79"},
            "topic": {**STR, "description": "u kroniky krátké téma, např. seznam domů, válka 1914–1918, požár"},
            "note": {**STR, "description": "krátká poznámka, bez jmen osob"}}},
        "annotations": {"title": "Zapiš orientační bod (lokálně)", **ZAPIS},
    },
    {
        "name": "pridej_svazek",
        "description": "Zapíše údaje o knize, která v mapě ještě není (najdi_svazek ani svazek ji nenajdou), aby k ní "
                       "šlo přidat body přes pridej_bod: matrika, sčítání lidu, kronika nebo pozemková kniha. Údaje "
                       "opiš z popisu knihy na portálu archivu. Zápis jde jen do místní fronty, nic neposílá; do mapy "
                       "se kniha dostane s prvním bodem po `python3 tools/body.py odeslat`. Vrací uložené údaje, "
                       "při chybějícím povinném poli chybu s jeho názvem.",
        "inputSchema": {"type": "object",
                        "required": ["archive", "portal", "portal_id", "url", "signature", "parish"],
                        "properties": {
                            "kind": {**STR, "enum": ["register", "census", "chronicle", "land_book"],
                                     "description": "druh knihy; bez něj matrika (register)"},
                            "archive": ARCHIV,
                            "portal": {**STR, "description": "portál archivu: ebadatelna, portafontium, aron, "
                                                             "actapublica, …"},
                            "portal_id": {**STR, "description": "ID knihy na portálu (z její adresy)"},
                            "url": {**STR, "description": "adresa knihy na portálu archivu"},
                            "scan_url": {**STR, "description": "šablona adresy snímku s {scan}"},
                            "signature": {**STR, "description": "signatura nebo název knihy, např. Čistá 06"},
                            "parish": {**STR, "description": "fara, matriční úřad nebo původce knihy"},
                            "district": {**STR, "description": "okres"},
                            "places": {"type": "array", "items": STR, "description": "obce, které kniha pokrývá"},
                            "place_codes": {"type": "object", "description": "kódy částí obcí RÚIAN {obec: kód}, "
                                            "např. {\"Kožlany\": 72061}; najde je tools/ruian.py hledej"},
                            "records": {"type": "object", "description": "u matrik povinné: roky podle druhu, např. "
                                        "{\"N\": \"1778–1817\", \"iN\": \"1778–1817\"}"},
                            "years": {**STR, "description": "u jiných knih povinné: roky knihy, např. 1921 nebo "
                                                            "1877–1970"},
                            "scans": {**INT, "description": "počet snímků knihy na portálu"},
                            "language": {**STR, "description": "jazyk zápisů, např. latina, němčina, čeština"},
                            "order": {**STR, "enum": ["chronological", "by_village", "by_village_bride", "mixed"],
                                      "description": "uspořádání: po letech, po vsích, po vsích nevěsty, smíšené"}}},
        "annotations": {"title": "Zapiš novou knihu (lokálně)", **ZAPIS},
    },
    {
        "name": "moje_body",
        "description": "Vypíše body a knihy zapsané přes pridej_bod a pridej_svazek, které ještě nebyly odeslány do "
                       "mapy – jeden JSON na řádek, nebo „Nic nečeká na odeslání.“ Použij před odesláním na kontrolu "
                       "nebo když nevíš, co už je zapsané. Jen čte místní frontu, nic nemění.",
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": {"title": "Neodeslané body", "readOnlyHint": True, "destructiveHint": False,
                        "idempotentHint": True, "openWorldHint": False},
    },
]

INSTRUKCE = ("Mapa matrik říká, KDE v naskenované knize českého archivu začíná rok, ves, rejstřík nebo číslo domu "
             "(snímek → rok, strana, ves), ne co v zápisu stojí. Před otevřením knihy zavolej najdi_svazek (matriky) "
             "nebo najdi_pramen (sčítání, kroniky, pozemkové knihy) a otevři rovnou doporučený snímek; odhad ověř na "
             "snímku. Co na snímku uvidíš, zapiš přes pridej_bod – jen lokálně, do mapy to pošle uživatel.")


def call(name, args, src):
    if name == "najdi_svazek":
        return report(src.volumes(args["obec"], args.get("okres")), args["obec"], int(args["rok"]), args.get("druh"))
    if name == "najdi_pramen":
        return report_sources(src.volumes(args["obec"], args.get("okres")), args["obec"], args.get("rok"),
                              args.get("cp"), args.get("druh"))
    if name == "svazek":
        vol = src.volume(args["archive"], str(args["portal_id"]))
        return json.dumps(vol, ensure_ascii=False, indent=1) if vol else "Kniha v mapě není."
    if name == "pridej_bod":
        point = {k: args.get(k) for k in ("scan", "type", "year", "year_to", "months", "page", "place", "letters",
                                          "house", "topic", "note")}
        return "Uloženo lokálně: " + json.dumps(body.add_point(args["archive"], args["portal_id"], point), ensure_ascii=False)
    if name == "pridej_svazek":
        return "Uloženo lokálně: " + json.dumps(body.add_volume(args), ensure_ascii=False)
    if name == "moje_body":
        entries = body.pending()
        return "\n".join(json.dumps(e, ensure_ascii=False) for e in entries) or "Nic nečeká na odeslání."
    raise KeyError(name)


def handle(msg, state):
    method, mid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if method == "initialize":
        result = {"protocolVersion": params.get("protocolVersion", "2025-06-18"),
                  "capabilities": {"tools": {}},
                  "serverInfo": {"name": "mapa-matrik", "title": "Mapa matrik", "version": "0.1.0"},
                  "instructions": INSTRUKCE}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        try:
            if "src" not in state:
                state["src"] = source(state["mode"])
            text, error = call(params["name"], params.get("arguments") or {}, state["src"]), False
        except Exception as e:
            text, error = f"Chyba: {e}", True
        result = {"content": [{"type": "text", "text": text}], "isError": error}
    elif mid is None:
        return None
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"neznámá metoda {method}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def main(argv):
    state = {"mode": "local" if "--lokalne" in argv else "auto"}
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        reply = handle(msg, state)
        if reply is not None:
            sys.stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
