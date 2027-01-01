# Event Manager Cloud – Einrichtung auf dem VPS

Mit der Cloud-Version läuft der Event Manager auf deinem eigenen Server im Internet.
Jeder Kunde bekommt einen eigenen Bereich mit eigenem Port und eigenen Daten, zum Beispiel:

| Kunde | Teilnehmer | Admin-Bereich |
|---|---|---|
| Open Air Events GmbH | `http://85.214.10.20:4001` | `http://85.214.10.20:4001/admin` |
| Stadtfest Herrsching | `http://85.214.10.20:4002` | `http://85.214.10.20:4002/admin` |

Jeder Kundenbereich ist genau derselbe Event Manager wie in der Windows-Version, mit allen Funktionen.
Über die **Kundenverwaltung** (`https://85.214.10.20:8443`) legst du Kunden an, vergibst Admin-Codes
und Lizenzen und startest oder stoppst die Bereiche.

## Voraussetzungen

- VPS mit Ubuntu 22.04/24.04 oder Debian 12, mindestens 2 GB RAM
- SSH-Zugang als root oder mit sudo
- Faustregel: etwa 60–100 MB RAM je laufendem Kundenbereich

## Installation

1. `EventManager-Cloud.tar.gz` auf den Server kopieren, zum Beispiel mit WinSCP, oder in der
   Windows-Eingabeaufforderung:
   ```
   scp EventManager-Cloud.tar.gz root@85.214.10.20:/root/
   ```
2. Per SSH anmelden und installieren:
   ```
   ssh root@85.214.10.20
   tar xzf EventManager-Cloud.tar.gz
   cd EventManager-Cloud
   sudo bash cloud/install.sh
   ```
   Das Skript fragt nach der öffentlichen IP-Adresse und nach einem Passwort für die Kundenverwaltung.
3. Im Kundenmenü deines Anbieters (Strato, Hetzner, IONOS …) in der Firewall freigeben:
   **TCP 8443** und **TCP 4001–4999**.
4. Im Browser `https://DEINE-IP:8443` öffnen. Der Browser warnt einmalig vor dem Zertifikat,
   weil es selbst erstellt ist: „Erweitert“ → „Weiter zu …“.
5. Unter **Einstellungen** den Inhalt von `lizenz-privat.pem` einfügen. Erst dann kannst du Lizenzen ausstellen.

## Einen Kunden anlegen

**Kunden → Neuer Kunde** → Name eintragen, Lizenz wählen → **Kunde anlegen**.
Angezeigt werden die Adressen und der **Admin-Code**. Den Admin-Code nur jetzt notieren und
dem Kunden geben; vergessen ist kein Problem, über **Neuen Admin-Code vergeben** erzeugst du einen neuen.

## Update

Neues Paket hochladen, entpacken und `sudo bash cloud/install.sh` erneut ausführen.
Kundendaten, Lizenzen und Einstellungen in `/var/lib/eventmanager` bleiben erhalten.

## Wichtige Hinweise

- **Verschlüsselung:** Die Kundenbereiche laufen über `http://IP:Port`, also unverschlüsselt.
  Admin-Codes und Chatnachrichten gehen damit im Klartext durchs Internet. Für den Echtbetrieb
  empfehlen wir eine eigene Domain mit HTTPS (z. B. `kunde.deine-domain.de`); das kann später
  ergänzt werden, ohne die Kundenbereiche zu ändern.
- **Datensicherung:** Jeder Kundenbereich sichert sich selbst (alle 15 Minuten). Zusätzlich
  solltest du `/var/lib/eventmanager` regelmäßig vom Server herunterladen oder die Backup-Funktion
  deines Anbieters nutzen.
- **Privater Lizenzschlüssel:** Liegt nach dem Hinterlegen in `/var/lib/eventmanager/lizenz-privat.pem`
  (nur für den Dienst lesbar). Wer Zugriff auf den Server hat, kann damit Lizenzen erstellen.
  Den Server deshalb gut absichern (SSH nur mit Schlüssel, regelmäßige Updates).
- **Entfernte Kunden** werden nicht gelöscht, sondern nach `/var/lib/eventmanager/papierkorb/` verschoben.

## Befehle

| Zweck | Befehl |
|---|---|
| Status | `systemctl status eventmanager-hub` |
| Protokoll live | `journalctl -u eventmanager-hub -f` |
| Neu starten | `systemctl restart eventmanager-hub` |
| Passwort zurücksetzen | `sudo -u eventmanager EM_CLOUD_DATA=/var/lib/eventmanager node /opt/eventmanager/cloud/hub.js --set-password` |
