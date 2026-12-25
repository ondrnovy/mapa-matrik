"""Čtení mapy z webu (GitHub Pages) s mezipamětí, nebo z místní kopie repozitáře.

Adresa webu: proměnná MAPA_MATRIK_URL, jinak mapa.WEB. Mezipaměť ~/.cache/mapa-matrik/web (platí 1 den).
"""
import json
import os
import pathlib
import time
import urllib.error
import urllib.request

from mapa import file_id, in_district, load, mark_verified, norm, parish_matches, place_names, slug, WEB

CACHE = pathlib.Path(os.environ.get("MAPA_MATRIK_CACHE", pathlib.Path.home() / ".cache" / "mapa-matrik" / "web"))
TTL = 24 * 3600


class Local:
    name = "místní data"

    @staticmethod
    def _with_pending():
        import body
        vols = {}
        for path, vol in load():
            vols[(path.parent.name, path.stem)] = mark_verified(vol)
        if body.STORE.exists():
            entries = body.pending()
            for e in entries:
                if "volume" in e:
                    v = e["volume"]
                    key = (v["archive"], file_id(v["portal_id"]))
                    vols.setdefault(key, {"schema": 1, **v, "points": [], "sources": []})
            for e in entries:
                if "point" in e:
                    key = (e["archive"], file_id(e["portal_id"]))
                    if key in vols:
                        vols[key].setdefault("points", []).append(dict(e["point"]))
        return list(vols.values())

    def volumes(self, place, okres=None):
        """Knihy obce (název, jiný název, nebo kód části obce RÚIAN), volitelně jen v okrese.
        Za nimi knihy bez vyplněných obcí, které obci odpovídají názvem fary."""
        vols = self._with_pending()
        by_parish = []
        if str(place or "").isdigit():
            vols = [v for v in vols if int(place) in (v.get("place_codes") or {}).values()]
        elif place:
            by_parish = [v for v in vols if parish_matches(v, place, okres)]
            vols = [v for v in vols if slug(place) in [slug(p) for p in place_names(v)]]
        return [v for v in vols if in_district(v, place, okres)] + by_parish

    def volume(self, archive, portal_id):
        import body
        fid = file_id(portal_id)
        found = None
        for path, vol in load():
            if path.parent.name == archive and path.stem == fid:
                found = mark_verified(vol)
                break
        if body.STORE.exists():
            entries = body.pending()
            if found is None:
                for e in entries:
                    if "volume" in e:
                        v = e["volume"]
                        if v["archive"] == archive and file_id(v["portal_id"]) == fid:
                            found = {"schema": 1, **v, "points": [], "sources": []}
                            break
            if found is not None:
                for e in entries:
                    if "point" in e and e["archive"] == archive and file_id(e["portal_id"]) == fid:
                        found.setdefault("points", []).append(dict(e["point"]))
        return found


class Web:
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.name = self.base

    def get(self, path):
        cached = CACHE / path
        if cached.exists() and time.time() - cached.stat().st_mtime < TTL:
            return json.loads(cached.read_text(encoding="utf-8"))
        req = urllib.request.Request(f"{self.base}/{path}", headers={"User-Agent": "mapa-matrik-klient"})
        for attempt in range(2):
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    body = r.read().decode("utf-8")
                break
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return None
                if e.code != 429 or attempt:
                    raise
                time.sleep(int(e.headers.get("Retry-After") or 10))
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_text(body, encoding="utf-8")
        return json.loads(body)

    def volumes(self, place, okres=None):
        path = f"obce/kod/{place}.json" if str(place).isdigit() else f"obce/{slug(place)}.json"
        refs = self.get(path) or []
        if okres:
            refs = [r for r in refs if norm((r.get("place") or {}).get("okres") or r.get("district")) == norm(okres)]
        return [v for v in (self.get(r["path"]) for r in refs) if v]

    def volume(self, archive, portal_id):
        return self.get(f"svazky/{archive}/{file_id(portal_id)}.json")


def source(mode):
    """mode: 'web', 'local' nebo 'auto' (web, při nedostupnosti místní data, jsou-li)."""
    if mode == "local":
        return Local()
    web = Web(os.environ.get("MAPA_MATRIK_URL", WEB))
    if mode == "web":
        return web
    try:
        web.get("index.json")
        return web
    except (urllib.error.URLError, OSError, ValueError):
        return Local()
