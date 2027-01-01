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
   bash cloud/install.sh
   ```
   Das Skript fragt nach der öffentlichen IP-Adresse und nach einem Passwort für die Kundenverwaltung.
3. Im Kundenmenü deines Anbieters (Strato, Hetzner, IONOS …) in der Firewall freigeben:
   **TCP 8443** und **TCP 4001–4999**.
4. Im Browser `https://DEINE-IP:8443` öffnen. Der Browser warnt einmalig vor dem Zertifikat,
   weil es selbst erstellt ist: „Erweitert“ → „Weiter zu …“.
5. Unter **Einstellungen → Server & Lizenzschlüssel** den Inhalt von `lizenz-privat.pem` einfügen.
   Erst dann kannst du Lizenzen ausstellen.
6. Unter **Einstellungen → E-Mail-Versand** den Versand einrichten (siehe unten) und eine Testnachricht senden.
7. Unter **Einstellungen → Sicherheit** die Zwei-Faktor-Anmeldung einschalten.

Die **Übersicht** zeigt, welche dieser Schritte noch offen sind.

## Einen Kunden anlegen

**Kunden → Neuer Kunde** → Firma, Ansprechpartner und E-Mail eintragen, Lizenz wählen → **Kunde anlegen**.
Angezeigt werden die Adressen und der **Admin-Code**. Ist der E-Mail-Versand eingerichtet, bekommt
der Kunde die Zugangsdaten automatisch per E-Mail. Vergessen ist kein Problem: über
**Neuen Admin-Code vergeben** erzeugst du einen neuen (auf Wunsch direkt per E-Mail).

## E-Mail-Versand

Unter **Einstellungen → E-Mail-Versand** gibt es drei Wege:

### Direkt vom Server (ohne fremden Dienst)

Die Verwaltung stellt jede Mail selbst beim Mailserver des Empfängers zu, signiert sie (DKIM)
und versucht es bei vorübergehenden Ablehnungen automatisch später erneut (bis zu 2 Tage).

1. „Direkt vom Server“ wählen, **Absenderadresse** eintragen (z. B. `noreply@eventmanager.mosi-media.de`), **Speichern**.
2. Rechts erscheinen drei **DNS-Einträge (SPF, DKIM, DMARC)**. Diese bei Strato unter
   **Domains → Verwalten → DNS** als **TXT-Eintrag** anlegen – Name und Wert genau so übernehmen.
   Gibt es schon einen SPF-Eintrag, diesen **ersetzen**.
3. 15–60 Minuten warten, **DNS prüfen**, dann **Testnachricht senden**.
4. Steht bei **Port 25** „blockiert“: beim Server-Anbieter (netcup) die Freischaltung von Port 25 anfragen.
5. Optional, verbessert die Zustellung: bei netcup im Server Control Panel **rDNS** der IP auf einen
   Namen setzen, der auf diese IP zeigt.

Ohne die DNS-Einträge lehnen große Anbieter (Gmail, Outlook) die Mails ab oder legen sie in den Spam.

### Über die Website (PHP)

PHP-Datei herunterladen, bei Strato hochladen, Adresse eintragen.

### SMTP-Server

Strato: `smtp.strato.de`, Port `465`, SSL, Benutzername = E-Mail-Adresse, Passwort des Postfachs.

Was automatisch verschickt wird (abschaltbar unter **Einstellungen → Automatik**):

- **Zugangsdaten**, wenn du einen Kunden mit E-Mail-Adresse anlegst
- **Erinnerung vor Ablauf einer Lizenz**, standardmäßig 30 und 7 Tage vorher, jede Stufe nur einmal
- auf Wunsch eine **Kopie jeder E-Mail an dich** (BCC)

Die Texte bearbeitest du unter **E-Mails → Vorlagen**; jede versendete Nachricht steht im
**Versandprotokoll**.

## Datenschutz

- **Protokoll:** Anmeldungen und Änderungen werden mit IP-Adresse protokolliert und nach
  90 Tagen automatisch gelöscht, das E-Mail-Versandprotokoll nach 365 Tagen
  (einstellbar unter **Einstellungen → Datenschutz**).
- **Datenauskunft (Art. 15 DSGVO):** Kunde öffnen → **Kontakt** → **Datenauskunft herunterladen**.
- **Kunden-Veranstaltungsdaten** verarbeitest du im Auftrag deiner Kunden. Dafür brauchst du mit
  jedem Cloud-Kunden einen Vertrag zur Auftragsverarbeitung (AVV).

## Update

Neues Paket hochladen, entpacken und `bash cloud/install.sh` erneut ausführen.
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
| Passwort zurücksetzen | `runuser -u eventmanager -- env EM_CLOUD_DATA=/var/lib/eventmanager node /opt/eventmanager/cloud/hub.js --set-password` |
| Zwei-Faktor abschalten (Handy verloren) | `runuser -u eventmanager -- env EM_CLOUD_DATA=/var/lib/eventmanager node /opt/eventmanager/cloud/hub.js --reset-2fa` und danach `systemctl restart eventmanager-hub` |
