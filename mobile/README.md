# Event Manager – iOS-App

Die App ist ein schlanker Rahmen um die bestehende Event-Manager-Oberfläche. Beim Start zeigt sie
die Server-Auswahl (Adresse eingeben oder QR-Code scannen), danach lädt sie die unveränderte
Teilnehmer- bzw. Admin-Oberfläche direkt vom Server (Cloud-VPS oder Veranstaltungsrechner im WLAN).

- `www/` – Startseite der App (Server-Auswahl, QR-Scanner)
- `ios/` – Xcode-Projekt (Capacitor 7)
- Build: GitHub Actions, Workflow `iOS-App bauen` (`.github/workflows/ios-build.yml`)

Zurück zur Server-Auswahl: vom linken Bildschirmrand nach rechts wischen.
