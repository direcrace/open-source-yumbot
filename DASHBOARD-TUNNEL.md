# Dashboard-Zugriff über den Panel-Proxy

Ziel: Das Web-Dashboard `/ui` sicher erreichbar machen — ausschließlich über den
**Panel-Proxy**. Der Panel liefert bereits HTTPS und das Zertifikat; ein
zusätzlicher Tunnel-Prozess ist weder nötig noch vorgesehen.

> **Wichtig:** Seit dem Fix liest der Bot `SERVER_PORT` automatisch und bindet
> im Panel-Modus auf `0.0.0.0`. Die Meldung
> *„We forwarded the request to your app and got nothing back on its port"*
> kam daher, dass vorher auf `ADMIN_HTTP_PORT` und `127.0.0.1` gehört wurde.

---

## 0. Vorbereitung (einmalig)

Im Panel **Files → .env** (oder in der Web-Konsole) setzen:

```env
ADMIN_HTTP_TOKEN=<LANGES_ZUFÄLLIGES_TOKEN>
ADMIN_HTTP_HOST=0.0.0.0
```

- `SERVER_PORT` **nicht selbst setzen** — das Panel injiziert ihn automatisch.
- `ADMIN_HTTP_PORT` darf bleiben, wird aber ignoriert, wenn `SERVER_PORT` da ist.
- Token ist **pflicht**: ohne Token startet der HTTP-Server gar nicht.
- Token nie in Chats, Screenshots oder öffentliche Repos posten.

Code aktualisieren (Web-Konsole):

```bash
cd /home/container
git pull origin main
npm install --no-fund --no-audit
```

Startbefehl im Panel (*Startup Command*):

```bash
cd /home/container && if [ -f package.json ]; then npm install --no-fund --no-audit; fi && exec node ${STARTUP_FILE}
```

`STARTUP_FILE=index.js` setzen, dann **Restart** im Panel. Nach jeder `.env`-Änderung gilt ebenfalls: Panel-Restart, nicht nur Bot-Reboot.

---

## 1. Panel-Proxy einrichten

1. Obenstehende `.env` setzen und neu starten.
2. Prüfen, dass die App auf dem vom Panel vergebenen Port lauscht:

```bash
echo "Port: $SERVER_PORT"
curl -s "http://127.0.0.1:${SERVER_PORT}/health"
```

Erwartung (JSON, ohne Token erreichbar):

```json
{"ok":true,"name":"YumBot","version":"...","mode":"public","ffmpeg":true,"setup":true,"logGroup":true,"queue":...,"uptime":...}
```

3. Im Bot (Owner) prüfen:

```text
#control
```

Zeigt jetzt z. B. `Web dashboard: port 3000 @ 0.0.0.0 (panel)`.

4. Dashboard öffnen:

```text
https://<DEINE-PANEL-DOMAIN>/ui?token=<ADMIN_HTTP_TOKEN>
```

Die HTTPS-Domain und das Zertifikat stellt das Panel bereit. Es gibt keinen
zweiten Prozess und keine zusätzliche URL.

---

## 2. Fehlerbehebung

| Symptom | Command | Lösung |
|---|---|---|
| „got nothing back on its port" | `echo $SERVER_PORT; curl -s http://127.0.0.1:$SERVER_PORT/health` | App lauscht nicht auf dem Panel-Port → `git pull`, `ADMIN_HTTP_HOST=0.0.0.0`, Restart |
| `/health` antwortet auf 9000, aber nicht auf `$SERVER_PORT` | `curl -s http://127.0.0.1:9000/health` | Alte Version / `ADMIN_HTTP_PORT` hartgesetzt → `git pull` + Restart |
| Nichts hört auf dem Port | `ss -ltnp \| grep -E 'node\|SERVER_PORT'` | Bot-Crash? Letzte Console-Zeilen prüfen; Token fehlt? |
| `HTTP port set but ADMIN_HTTP_TOKEN missing` | `grep ADMIN_HTTP .env` | `ADMIN_HTTP_TOKEN` setzen und neu starten |
| Panel-Proxy sieht nichts, lokales curl geht | `grep ADMIN_HTTP_HOST .env` | Host auf `0.0.0.0` setzen (nicht `127.0.0.1`) |
| `401 unauthorized` im Browser | — | Token in `?token=…` stimmt nicht mit `ADMIN_HTTP_TOKEN` überein |

Umgebung auf einmal anzeigen:

```bash
env | grep -E 'SERVER_PORT|ADMIN_HTTP|STARTUP_FILE'
```

Prozess prüfen:

```bash
ps aux | grep -E 'node' | grep -v grep
```

---

## 3. Sicherheit

- `/health` ist bewusst **ohne** Token erreichbar (für Healthchecks).
- `/ui` und alle `/api/...`-Routes brauchen `?token=…` oder `Authorization: Bearer …`.
- Token nie in Chats, Screenshots oder öffentliche Repos posten. Bei Verdacht auf
  Weitergabe: neues Token setzen und neu starten.
- `ADMIN_HTTP_HOST=0.0.0.0` ist nur sicher, weil der Token-Schutz greift — nie
  Token entfernen, während der Port aktiv ist.
- Es gibt zwei Token-Tiers: `ADMIN_HTTP_TOKEN` (Creator, alles) und
  `ADMIN_OPERATOR_TOKEN` (eingeschränkt, z. B. kein Reboot/Terminal/Panic).

---

## 4. Relevante Bot-Befehle (Owner)

```text
#update               → git pull + npm install + Neustart (Creator)
#control              → Runtime, Supervisor, Dashboard-Port/-Host anzeigen
#status               → Bot-/Verbindungsstatus
#minilog              → Letzte Konsolen-Einträge (falls verfügbar)
#reboot               → Prozess sauber neu starten (Auto-Restart an oder Pterodactyl Client API gesetzt)
```

`#update` benutzt jetzt `git pull --ff-only origin <branch>` und funktioniert
damit auch auf Panel-Clones ohne Upstream-Tracking. Falls du manuell pullst:

```bash
cd /home/container
git pull origin main
npm install --no-fund --no-audit
```

---

## 5. Schnellkopie (Panel-Variante)

```bash
cd /home/container
git pull origin main
npm install --no-fund --no-audit
echo "Port: $SERVER_PORT"
curl -s "http://127.0.0.1:${SERVER_PORT}/health"
```

`.env`:

```env
ADMIN_HTTP_TOKEN=<langes-token>
ADMIN_HTTP_HOST=0.0.0.0
```

Dann: Restart → `https://<PANEL-DOMAIN>/ui?token=<TOKEN>`.
