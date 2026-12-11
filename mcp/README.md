# Vzdálený server MCP Mapy matrik

Cloudflare Worker, který nabízí nástroje Mapy matrik přes MCP (Streamable HTTP, bez relací). Nic se neinstaluje:

```bash
claude mcp add --transport http mapa-matrik https://mapa-matrik-mcp.schranka.workers.dev/mcp
```

V claude.ai stačí stejnou adresu přidat jako vlastní konektor.

Nástroje `najdi_svazek`, `najdi_pramen` a `svazek` vracejí stejný text jako lokální `tools/mcp_server.py`, jen čtou
zveřejněnou mapu (`https://ondrnovy.github.io/mapa-matrik/v1/`). Zápis bodů (`pridej_bod` …) tu není. Body se dál
posílají pull requestem (`tools/body.py`) nebo sběrnou schránkou (`schranka/`).

- testy bez sítě: `node --test mcp/test`
- lokálně: `cd mcp && npx wrangler dev`
- nasazení: `cd mcp && npx wrangler deploy`
- zápis do MCP Registry (`server.json`): `brew install mcp-publisher`, pak v `mcp/` `mcp-publisher login github`
  a `mcp-publisher publish`. Při změně nástrojů zvyš `version` v `server.json` i `VERZE` v `src/index.js`.
