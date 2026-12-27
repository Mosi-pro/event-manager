# Signierte EXE (weniger bzw. keine Windows-Warnung)

Ohne Signatur zeigt Windows beim ersten Start „Der Computer wurde durch Windows geschützt“
(SmartScreen, „Unbekannter Herausgeber“). Mit Signatur steht dort **MOSI Media** als Herausgeber.

Im Projekt ist bereits alles vorbereitet. Es fehlt nur das Zertifikat. **Das Zertifikat muss gekauft werden.**
Niemand kann es für dich erzeugen, denn der Anbieter prüft deine Identität bzw. deine Firma.

## Was du realistisch erwarten kannst

| | ohne Signatur | OV-Zertifikat / Azure Trusted Signing |
|---|---|---|
| Herausgeber im Windows-Dialog | „Unbekannter Herausgeber“ | „MOSI Media“ |
| SmartScreen-Warnung | ja | anfangs **noch möglich**. Sie verschwindet, sobald die signierte Datei genug „Reputation“ gesammelt hat (Downloads ohne Meldungen) |
| Virenscanner-Fehlalarme | häufiger | deutlich seltener |

Wichtig:

- Seit 2024 bekommen auch teure EV-Zertifikate **keinen** sofortigen SmartScreen-Bonus mehr.
- Jede Signatur baut Reputation erst über die Zeit auf. Danach sind auch neue Versionen mit demselben Zertifikat sofort „bekannt“.
- Eine Garantie für „nie eine Warnung“ gibt es nicht. Die Signatur ist aber der einzige seriöse Weg dorthin.

## Option 1 (empfohlen): Microsoft Azure Trusted Signing

Läuft in der Cloud: kein USB-Token und kein Windows-PC zum Signieren nötig. Es funktioniert auch über GitHub Actions.

- **Kosten:** laut Microsoft ab ca. 10 $ pro Monat (Basic). Bitte vor dem Abschluss im Azure-Portal prüfen.
- **Voraussetzungen:** Azure-Konto und Identitätsprüfung. Microsoft hat die Zulassung für Einzelpersonen bzw. junge Firmen und für Länder schrittweise erweitert. Bitte aktuell prüfen, ob MOSI Media (Deutschland) zugelassen wird.

**Einrichtung:**
1. Im Azure-Portal eine „Trusted Signing“-Ressource anlegen:
   - Code-Signing-Konto anlegen.
   - Identitätsprüfung durchlaufen.
   - Zertifikatprofil „Public Trust“ anlegen.
2. Eine App-Registrierung (Service Principal) anlegen und ihr die Rolle **„Trusted Signing Certificate Profile Signer“** geben.
3. In GitHub unter Repository → Settings → Secrets → Actions eintragen:
   - `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`
   - `AZURE_SIGN_ENDPOINT` (z. B. `https://weu.codesigning.azure.net` für Westeuropa)
   - `AZURE_SIGN_ACCOUNT` (Name des Kontos)
   - `AZURE_SIGN_PROFILE` (Name des Zertifikatprofils)
4. GitHub → Actions → **Windows-Build** → „Run workflow“.
   Die signierte EXE liegt danach als ZIP unter „Artifacts“.

## Option 2: Klassisches OV-Code-Signing-Zertifikat

Anbieter sind zum Beispiel Certum, Sectigo, SSL.com, GlobalSign und DigiCert.

- **Kosten:** grob 100 bis 400 € pro Jahr, je nach Anbieter.
- **USB-Token:** Seit Juni 2023 werden die Zertifikate auf einem USB-Token oder in einem Cloud-HSM ausgeliefert, nicht mehr als einfache .pfx-Datei.

**Mit USB-Token (Windows-PC, Token eingesteckt, Treiber des Anbieters installiert):**
```
set WIN_CSC_SUBJECT=MOSI Media
npm run dist:win:signed
```

**Falls du doch eine .pfx-Datei bekommst:**
```
set CSC_LINK=C:\Zertifikate\mosi-media.pfx
set CSC_KEY_PASSWORD=dein-passwort
npm run dist:win:signed
```

Für GitHub Actions trägst du die .pfx als Base64 im Secret `WIN_CSC_LINK` ein und das Passwort im Secret `WIN_CSC_KEY_PASSWORD`.

## Prüfen

Rechtsklick auf `EventManager.exe` → Eigenschaften → Reiter **„Digitale Signaturen“**.
Dort muss „MOSI Media“ mit Zeitstempel stehen. Der GitHub-Build zeigt das Ergebnis auch im Schritt „Signatur prüfen“.

## Was im Projekt eingestellt ist

- `package.json` → `build.win.signtoolOptions`:
  - Herausgeber „MOSI Media“
  - SHA-256
  - RFC-3161-Zeitstempel: Die Signatur bleibt auch nach Ablauf des Zertifikats gültig.
- `scripts/dist-win.js`: Wählt automatisch Azure, .pfx-Datei oder Token. Ohne Zertifikat bricht es mit einer klaren Meldung ab, statt still unsigniert zu bauen.
- `.github/workflows/windows-build.yml`: Baut auf einem echten Windows-Rechner, signiert, wenn Secrets vorhanden sind, und prüft die Signatur.

Noch nicht getestet: Das Signieren selbst konnte ohne gekauftes Zertifikat nicht ausprobiert werden.
