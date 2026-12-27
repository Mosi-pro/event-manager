# Event Manager – Build- und Entwicklungsanleitung

Offline-Veranstaltungssystem: Windows-Desktop-Anwendung (`EventManager.exe`) mit eingebettetem
Webserver, SQLite-Datenbank und Echtzeit-Chat. Teilnehmer nutzen eine responsive Web-App im lokalen WLAN.

## Architektur

```
┌──────────────────────── EventManager.exe (Electron) ────────────────────────┐
│  Desktop-Oberfläche (electron/ui)   ◄─IPC─►   Hauptprozess (electron/main.js)│
│  Start/Stopp, Status, IP, QR, Logs            │                              │
│                                               ▼                              │
│                         EventServer (server/index.js, Node.js in Electron)   │
│                         ├─ Express  – REST-API + statische Web-App           │
│                         ├─ Socket.IO – Chat, Präsenz, Live-Updates           │
│                         ├─ sql.js   – SQLite (WebAssembly), atomar gespeichert│
│                         ├─ Backups, Logs, Konfiguration (EventManager_Data)  │
│                         └─ mDNS-Responder (optional: event-manager.local)    │
└───────────────────────────────────────┬──────────────────────────────────────┘
                                        │ http://<LAN-IP>:3000  (0.0.0.0)
                 ┌──────────────────────┴──────────────────────┐
           Smartphones / Tablets / Laptops: Web-App (React, web/dist)
```

| Bereich | Technologie | Begründung |
|---|---|---|
| Desktop/Packaging | Electron 33 + electron-builder | Bringt Node.js-Laufzeit mit → keine Node-Installation auf dem Laptop; portable EXE |
| Backend | Node.js, Express 4 | Ausgereift, läuft im Electron-Hauptprozess |
| Echtzeit | Socket.IO 4 | Automatische Wiederverbindung, Polling-Fallback |
| Datenbank | SQLite über **sql.js** (WASM) | Keine nativen Module → kein Cross-Compiling für Windows nötig, Build unter Linux möglich |
| Frontend | React 18 + Vite | Komponenten, Code-Splitting (Admin separat) |
| Styling | Eigenes CSS-Design-System (`web/src/styles.css`) | 1:1 an die Designreferenz angelehnt, keine Abhängigkeit |
| Schrift | Outfit (OFL) über `@fontsource`, lokal gebündelt | Keine Google Fonts |
| QR-Code | `qrcode` (serverseitig, Data-URL) | Offline |
| Hostname | `multicast-dns` | `.local` ohne DNS-Server |

### Persistenz
sql.js hält die Datenbank im Speicher. Jede Änderung markiert sie als „dirty“; nach max. 400 ms (und
spätestens alle 10 s) wird sie **atomar** geschrieben: in `eventmanager.sqlite.tmp` schreiben, `fsync`,
dann `rename` über die alte Datei. Ein Absturz beim Schreiben kann die Datenbank daher nicht beschädigen.
Beim Stoppen, Beenden, Standby und Windows-Abmeldung wird sofort synchron gespeichert.
Sicherungen: beim Start, beim Beenden, periodisch (Standard 15 min), manuell, vor jeder Wiederherstellung.

### Sicherheit
- Admin-Code: `scrypt` (N=16384, r=8, p=1, 16 Byte Salt), Vergleich mit `timingSafeEqual`. Nie im Klartext.
- Ersteinrichtung des Admin-Codes nur in der Desktop-App oder von `localhost` (nicht über das WLAN).
- Sitzungstoken (Teilnehmer und Admin): 256 Bit Zufall, in der DB nur als SHA-256-Hash.
- Jede Aktion prüft serverseitig: Sitzung gültig, nicht gesperrt/abgemeldet, Code existiert und aktiv,
  Lese-/Schreibrecht. Rechteänderungen werden sofort an verbundene Sockets verteilt, deaktivierte Codes trennen.
- Chat: max. 1000 Zeichen, Steuer-/Bidi-Zeichen entfernt, Rate-Limit (6 / 10 s und 25 / min pro Teilnehmer),
  Duplikatschutz über `clientId`. Ausgabe nur als Text (React escaped, kein `dangerouslySetInnerHTML`).
- HTTP-Header: strikte Content-Security-Policy (`default-src 'self'`), `nosniff`, `X-Frame-Options: DENY`.
- Rate-Limits für Anmeldung (12/min/IP) und Admin-Login (8 / 5 min / IP).
- Electron: `contextIsolation`, `sandbox`, kein `nodeIntegration`; Chromium-Hintergrundnetzwerk deaktiviert.

## Projektstruktur

```
electron/            Desktop-App (main.js, preload.js, ui/ – Oberfläche, Schriften, Icon)
server/              Server: index.js (Lebenszyklus, Auth, Echtzeit, Teilnehmer-API),
                     admin-routes.js, db.js, repo.js, backup.js, mdns.js, network.js,
                     security.js, logger.js, standalone.js (Start ohne Electron)
web/                 Web-App (Vite): src/participant, src/admin, src/lib, styles.css
test/                Integrationstests (node:test)
scripts/             package-win.js – stellt die Auslieferungsordner zusammen
build/icon.png       App-Icon
README.txt           Anleitung für den Veranstaltungs-Laptop
```

## Entwicklung

Voraussetzung: Node.js ≥ 20 (nur auf dem Entwicklungsrechner).

```bash
npm install
```

```bash
npm start                 # Web-App bauen und Desktop-App starten
```

```bash
npm run server            # nur Server (ohne Desktop-Oberfläche), Port 3000, Daten in ./EventManager_Data
```

```bash
npm run dev:web           # Vite-Dev-Server mit Hot-Reload (Proxy auf localhost:3000)
```

```bash
npm run iphone            # Geräte-Vorschau: echte App in iPhone-/Android-Rahmen, Live-Reload
```

Die Geräte-Vorschau startet einen eigenen Server (Port 3100, Daten in `EventManager_Data_Preview`,
beim ersten Start mit Beispieldaten, Admin-Code `vorschau-1234`), den Vite-Dev-Server (Port 5180) und
ein eigenes Fenster. Jedes Gerät läuft unter `dN.localhost` und hat dadurch eine eigene Anmeldung;
so lassen sich mehrere Crew-Mitglieder gleichzeitig testen. Optionen: `npm run iphone -- --browser`
(Standardbrowser), `--reset` (Daten neu anlegen), `--no-demo`, `--port`, `--web-port`, `--admin-code`.
Die Seite selbst (`web/preview.html`, `web/src/preview/`) wird nicht in die App gebaut.
Grenze: Die Vorschau nutzt Chromium; iOS-Systemfunktionen (Benachrichtigungen, Kamera, Hintergrund)
und Safari-Eigenheiten zeigt nur ein echtes Gerät.

```bash
npm test                  # Integrationstests (22 Tests) mit dem installierten Node
npm run test:electron     # dieselben Tests mit der Node-Version aus Electron (= Laufzeit der EXE)
```

Der Standalone-Server akzeptiert `--data <Ordner> --port <Port> --admin-code <Code>`.

## Windows-Build

```bash
npm run dist:win
```

Das erzeugt (funktioniert unter Windows **und** Linux; unter Linux ohne Wine, da electron-builder 26
Icon und Versionsinfo selbst schreibt):

```
release/
  EventManager/                         ← portable Einzeldatei (empfohlen)
    EventManager.exe
    EventManager_Data/{database,backups,config,logs}
    README.txt
  EventManager-Ordnerversion/           ← entpackt, startet schneller
    EventManager.exe, *.dll, resources/, locales/ …
    EventManager_Data/…
    README.txt
  EventManager-Windows-portable.zip
  EventManager-Windows-Ordnerversion.zip
```

Die portable EXE entpackt sich bei jedem Start in einen temporären Ordner (einige Sekunden),
ermittelt über `PORTABLE_EXECUTABLE_DIR` ihren echten Speicherort und legt die Daten **daneben** in
`EventManager_Data` ab. Die Ordnerversion verwendet den Ordner der EXE. Ist er nicht beschreibbar,
wird `%APPDATA%\EventManager\EventManager_Data` verwendet (in der Oberfläche angezeigt).
Für Tests lässt sich das Datenverzeichnis mit der Umgebungsvariable `EM_DATA_DIR` erzwingen.

Code-Signierung: nicht konfiguriert (SmartScreen-Hinweis beim ersten Start). Mit Zertifikat über
`CSC_LINK`/`CSC_KEY_PASSWORD` gemäß electron-builder-Dokumentation.

## HTTPS und Benachrichtigungen

- `server/tls.js`: lokale CA (RSA 2048, 10 Jahre, `pathlen:0`, Name Constraints auf private
  IPv4-Bereiche sowie `local`/`localhost`, nicht kritisch markiert) und Serverzertifikat
  (397 Tage, SAN = aktuelle private IPv4-Adressen + `127.0.0.1` + `localhost` + `<hostname>.local`).
  Erzeugt mit `node-forge` (reines JavaScript) und Node-`crypto` für die Schlüssel. Bei
  IP-Wechsel wird das Serverzertifikat per `setSecureContext` ausgetauscht.
- Ein Port für HTTP und HTTPS: `net.Server` prüft das erste Byte (0x16 = TLS-Handshake) und
  übergibt die Verbindung an den HTTP- bzw. HTTPS-Server; HTTPS-Anfragen laufen danach
  durch denselben Express-/Socket.IO-Server.
- `GET /zertifikat/eventmanager-ca.crt` (DER), `GET /api/tls` (Fingerabdruck, ob die
  aufgerufene Adresse im Zertifikat enthalten ist).
- Web-App: `web/public/sw.js` (Service Worker, nur `notificationclick`, kein Caching),
  `manifest.webmanifest`, `web/src/lib/notify.js`, `web/src/participant/Notify.jsx`.
  Die Sitzung wird beim Wechsel auf HTTPS im URL-Fragment übergeben (nicht an den Server
  gesendet) und sofort aus der Adresse entfernt.
- Kein Web-Push (würde Push-Dienste im Internet benötigen): Benachrichtigungen werden von
  der laufenden Seite über `ServiceWorkerRegistration.showNotification` erzeugt.

Hinweis Test: Electrons Node (BoringSSL) kann als TLS-*Client* keine IP-Name-Constraints
prüfen; der Test prüft die Zertifikatskette unter Electron daher manuell. Der Electron-
Hauptprozess ist nie Client des eigenen HTTPS-Servers.

## Konfiguration (`EventManager_Data/config/config.json`)

| Schlüssel | Standard | Bedeutung |
|---|---|---|
| `port` | 3000 | HTTP-Port (1024–65535) |
| `hostname` | `event-manager` | mDNS-Name → `event-manager.local` |
| `mdns` | `true` | mDNS-Responder aktiv |
| `preferredIp` | `""` | feste Adresse für QR-Code, leer = automatisch |
| `backupIntervalMinutes` | 15 | 0 = keine periodischen Sicherungen |
| `backupKeep` | 48 | Anzahl aufbewahrter automatischer Sicherungen |
| `autoStart` | `false` | Server beim Programmstart starten |

Alle Werte sind in der Desktop-App bzw. im Admin-Bereich änderbar.

## API-Überblick

Teilnehmer (`Authorization: Bearer <token>`): `POST /api/join`, `GET /api/me`, `POST /api/logout`,
`GET /api/state` (inkl. `crew`), `GET /api/messages?before|after&limit`, `POST /api/messages`.
PDF (Teilnehmer- oder Admin-Token): `GET /api/pdf/zeitplan[?day=N]`, `GET /api/pdf/aufbau-abbau[?phase=setup|teardown]`
(erzeugt mit pdfkit, Schrift Outfit aus `server/fonts/`, keine externen Ressourcen).
Socket.IO (Namespace `/`, `auth.token`): `chat:send`, `chat:sync` → `chat:new`, `chat:deleted`,
`chat:restored`, `content:changed`, `crew:assigned`, `announcement:new`, `presence`, `me:changed`, `session:revoked`.

Admin (`/api/admin/*`): `status`, `setup` (nur localhost), `login`, `logout`, `overview`, `qr`,
`codes` (CRUD, `/:id/participants`), `participants` (`ban`, `unban`, `logout`, `purge-messages`, DELETE),
`messages` (Liste/Suche, POST, DELETE, `restore`), `schedule` (CRUD, `shift`, `move`), `contacts` (CRUD, `move`),
`announcements` (CRUD, Veröffentlichung über `published`), `crew` (Auf-/Abbau-Aufgaben CRUD inkl. `assignees`), `settings` (`event`, `server`, `admin-code`),
`backups` (Liste, POST, `download`, `restore`, DELETE), `restore-upload`, `export/{database,messages.csv,data.json}`,
`logs`. Socket.IO-Namespace `/admin` liefert `stats`, `activity`, `presence` und Chat-Ereignisse live.

## Testabdeckung und Verifikationsstand

Automatisiert (`npm test` und `npm run test:electron` – vor jedem Release beide ausführen,
da Electron eine ältere Node-Version mitbringt, die z. B. reine ES-Module nicht per `require` laden kann): Lauschen auf 0.0.0.0, nur lokale Ressourcen, Anmeldung gültig/ungültig,
Hash-Speicherung des Admin-Codes, Schreibrechte serverseitig, Echtzeit, XSS/Validierung,
Duplikatschutz, Rate-Limits, Nachsynchronisierung nach Wiederverbindung, sofortige Wirkung von
Rechteänderungen/Deaktivierung, Sperren, Zeitplan, Ansprechpartner, Ankündigungen, Moderation,
Sicherung/Wiederherstellung, Persistenz über Neustart, Start/Stopp, belegter Port,
Auf-/Abbau-Aufgaben (Validierung, Zuweisung, Benachrichtigung, Löschen von Teilnehmern),
PDF-Export (Teilnehmer/Admin, ohne Token abgelehnt), HTTPS auf demselben Port (CA, Download,
Name Constraints, Socket.IO über wss).

Zusätzlich manuell/automatisiert in dieser Build-Umgebung geprüft: Desktop-App unter Linux (Start,
Ersteinrichtung, Serverstart, QR, Live-Teilnehmerzahl, Admin-Fenster, Stopp, Beenden), gepackte
Linux-Version (Datenordner neben der Programmdatei, Auslieferung aus dem asar-Archiv), Offline-Warteschlange
im Browser (iPhone-/Android-Emulation), keine externen Netzwerkzugriffe von Web-App und Desktop-App.

**Nicht verifiziert** (in der Linux-Build-Umgebung nicht möglich): tatsächliche Ausführung der
Windows-EXE auf Windows, Windows-Firewall-Dialog und -Regel, Zugriff von echten iPhones/Android-Geräten
im WLAN, mDNS-Auflösung auf echten Geräten, Zertifikatsinstallation und Benachrichtigungen auf echten
Android-Handys und iPhones (im Test: Chromium mit installiertem Zertifikat unter Linux – Wechsel auf
HTTPS, Erlaubnis, alle Benachrichtigungsarten und die Anzeige der aktuellen Aufgabe geprüft). Die Windows-EXE wurde statisch geprüft (PE32+ x64-GUI,
Icon und Versionsinfo eingebettet, vollständiger App-Inhalt im asar-Archiv).

## Lizenzen ausstellen (nur MOSI Media)

Der private Schlüssel `lizenz-privat.pem` gehört **niemals** ins Repository oder zum Kunden. Wer ihn hat, kann beliebige Lizenzen erzeugen.

```
npm run license -- --key C:\Pfad\lizenz-privat.pem --name "Firma GmbH" --email kunde@firma.de --out firma.emlicense
npm run license -- --key C:\Pfad\lizenz-privat.pem --name "Firma GmbH" --expires 2027-12-31 --max 200
npm run license -- --check EM1.xxxx
```

- Ohne `--max` gilt die Lizenz für unbegrenzt viele Teilnehmer. Ohne `--expires` läuft sie nicht ab.
- Jede ausgestellte Lizenz wird in `ausgestellte-lizenzen.csv` neben dem privaten Schlüssel protokolliert.
- Der Kunde trägt den Schlüssel oder die Datei unter Admin → Einstellungen → Lizenz ein.
- Ohne Lizenz läuft die App als Testversion mit maximal 10 Teilnehmern.
- Neues Schlüsselpaar (macht alle bisherigen Lizenzen ungültig!): `node tools/license.js --keygen --key neu.pem`

## Handbuch neu erzeugen

`npm run build:manual` nimmt die Bildschirmfotos mit Demodaten neu auf und erzeugt `docs/Handbuch.pdf`. Benötigt wird Playwright mit Chromium. Das Handbuch wird in die EXE eingebaut und lässt sich in der Desktop-App über „Handbuch (PDF)“ öffnen.

## Signierte EXE

Siehe `docs/CODE-SIGNIERUNG.md`: `npm run dist:win:signed` oder den GitHub-Workflow „Windows-Build“.
