EVENT MANAGER – Offline-Veranstaltungssystem
=============================================

Ein lokales Veranstaltungssystem mit Zeitplan, Ansprechpartnern, Ankündigungen
und Echtzeit-Chat. Funktioniert vollständig OHNE Internet. Der Windows-Laptop ist
Webserver, Datenbank und Verwaltungszentrale; alle anderen Geräte (iPhone,
Android, Laptop, Tablet) öffnen die Web-App im Browser über das lokale WLAN.
Teilnehmer installieren nichts.


1. INBETRIEBNAHME
-----------------

  1. Den Ordner "EventManager" an einen beschreibbaren Ort kopieren,
     z. B. C:\EventManager oder auf den Desktop. (Nicht nach "C:\Programme".)
  2. Laptop mit dem Veranstaltungs-WLAN verbinden.
  3. EventManager.exe doppelklicken.
     - Beim allerersten Start: Admin-Code festlegen (mind. 6 Zeichen, gut merken).
     - Windows SmartScreen kann warnen, weil die EXE nicht signiert ist:
       "Weitere Informationen" -> "Trotzdem ausführen".
  4. "Server starten" klicken.
     - Fragt die Windows-Firewall nach, "Zugriff zulassen" wählen und dabei
       auch "Öffentliche Netzwerke" anhaken.
     - Alternativ in der App "Firewall-Freigabe einrichten" klicken
       (benötigt einmalig Administratorrechte).
  5. Den angezeigten QR-Code scannen oder die Adresse eingeben,
     z. B. http://192.168.1.10:3000
  6. Auf dem Smartphone Namen und Veranstaltungscode eingeben.

  Admin-Bereich: Schaltfläche "Admin-Bereich öffnen" in der App, oder im Browser
  http://<IP-Adresse>:<Port>/admin aufrufen und mit dem Admin-Code anmelden.

  Vorbelegte Veranstaltungscodes (im Admin-Bereich änderbar/löschbar):
    TECHNIK, TECHNIKLEITUNG, ORGANISATION  -> Chat lesen + schreiben
    HELFER, GAST                           -> Chat nur lesen
  Bitte vor der Veranstaltung eigene, schwer zu erratende Codes anlegen.


2. ORDNERSTRUKTUR
-----------------

  EventManager\
    EventManager.exe          Start- und Verwaltungsprogramm (enthält den Server)
    EventManager_Data\
      database\               SQLite-Datenbank (eventmanager.sqlite)
      backups\                automatische und manuelle Sicherungen
      config\                 config.json (Port, Hostname, Sicherungsintervall)
      logs\                   Serverprotokolle (eine Datei pro Tag)
    README.txt

  Die Daten liegen immer neben der EXE. Ist dieser Ordner schreibgeschützt,
  weicht das Programm auf %APPDATA%\EventManager\EventManager_Data aus und
  zeigt den tatsächlichen Pfad in der Oberfläche an.

  Die Ordnerversion (EventManager-Ordnerversion) enthält zusätzlich die
  Laufzeitdateien (DLLs, resources\ ...). Sie startet schneller, weil sie
  nicht bei jedem Start entpackt werden muss. Funktion und Daten sind identisch.


3. NETZWERK-VORAUSSETZUNGEN
---------------------------

  - Alle Geräte im SELBEN WLAN. Internet wird nicht benötigt.
  - WLAN-Client-Isolation (auch "AP-Isolation", "Gast-Modus",
    "Geräte dürfen nicht miteinander kommunizieren") MUSS im Router/Access-Point
    AUSGESCHALTET sein. Sonst erreichen die Smartphones den Laptop nicht.
    Gäste-WLANs haben die Isolation fast immer aktiv -> normales WLAN verwenden.
  - Feste IP-Adresse empfohlen (DHCP-Reservierung):
      Router-Oberfläche öffnen (z. B. http://192.168.1.1 oder fritz.box)
      -> Heimnetz / LAN / DHCP -> Liste der Geräte -> Laptop auswählen
      -> "Immer dieselbe IPv4-Adresse zuweisen" bzw. "DHCP-Reservierung"
      anhand der MAC-Adresse aktivieren. Danach Laptop neu mit dem WLAN verbinden.
    Ändert sich die IP trotzdem, erkennt der Event Manager das automatisch
    und aktualisiert Adresse und QR-Code innerhalb weniger Sekunden.
  - Port: Standard 3000, in der App oder unter Einstellungen änderbar.
    Der Server lauscht auf allen Netzwerkschnittstellen (0.0.0.0).
  - Lokaler Hostname (optional): http://event-manager.local:3000
    funktioniert per mDNS ohne DNS-Server auf den meisten iPhones, Macs und
    Windows-Geräten, auf manchen Android-Geräten nicht. Die IP-Adresse
    funktioniert immer und ist die verbindliche Adresse.
  - Windows-Firewall: Netzwerkprofil des WLANs ist oft "Öffentlich".
    Die Freigabe der App gilt für alle Profile ("Firewall-Freigabe einrichten").
    Manuell (Eingabeaufforderung als Administrator):
      netsh advfirewall firewall add rule name="Event Manager (TCP 3000)" dir=in action=allow protocol=TCP localport=3000 profile=any


4. BETRIEB
----------

  - Die Desktop-Anwendung während der Veranstaltung geöffnet lassen.
    Schließen = Server sauber stoppen und Daten speichern.
  - Energieoptionen: Laptop ans Netzteil, Ruhezustand und "Bildschirm aus ->
    Standby" deaktivieren, sonst ist der Server während des Standbys nicht
    erreichbar.
  - Nach einem Windows-Neustart einfach EventManager.exe erneut starten.
    Mit "Server beim Programmstart automatisch starten" startet der Server sofort.
    Optional: Verknüpfung der EXE in den Autostart-Ordner legen
    (Win+R -> shell:startup).
  - Alle Änderungen werden sofort in der Datenbank gespeichert.
    Sicherungen: beim Start, beim Beenden, automatisch alle 15 Minuten
    (einstellbar) und manuell ("Jetzt sichern").
  - Wiederherstellen: Admin-Bereich -> Einstellungen -> Datenbank & Sicherungen.
    Vor jeder Wiederherstellung wird automatisch der aktuelle Stand gesichert.
  - Umzug auf einen anderen Laptop: gesamten Ordner EventManager kopieren.
  - Zeitplan als PDF: Teilnehmer tippen im Zeitplan auf "PDF", im Admin-Bereich
    gibt es "PDF Tag" (gewählter Tag) und "PDF komplett". Das PDF wird lokal
    auf dem Laptop erzeugt und ist zum Drucken (A4) geeignet.
  - Auf- & Abbau: Admin-Bereich -> "Auf- & Abbau". Aufgaben mit Datum, Uhrzeit,
    Ort, Beschreibung und Anzahl benötigter Personen anlegen. Personen zuweisen:
    angemeldete Teilnehmer suchen und antippen oder beliebige Namen eintragen
    (z. B. externe Helfer ohne Gerät). Zugewiesene Teilnehmer werden sofort
    benachrichtigt und sehen ihre Aufgaben in der App unter "Auf- & Abbau" und
    auf der Startseite. Unterbesetzte Aufgaben sind orange markiert.
    PDF-Export für Aufbau, Abbau oder beides zusammen.


4a. BENACHRICHTIGUNGEN AUFS HANDY (PUSH) UND SPERRBILDSCHIRM
-------------------------------------------------------------

  Handys zeigen Benachrichtigungen einer Webseite nur über eine verschlüsselte
  Verbindung (HTTPS) mit vertrauenswürdigem Zertifikat an. Der Event Manager
  bringt dafür eine eigene, lokale Zertifizierungsstelle mit:

  - HTTPS läuft automatisch auf demselben Port wie HTTP (z. B.
    https://192.168.1.10:3000). Firewall und QR-Code bleiben gleich.
  - Das Zertifikat wird beim ersten Start in EventManager_Data\config erzeugt
    (ca-cert.pem / ca-key.pem) und bleibt gleich, solange dieser Ordner
    erhalten bleibt. ca-key.pem niemals weitergeben.
  - Es gilt nur für private Netzwerkadressen (192.168.x.x, 10.x.x.x,
    172.16–31.x.x) und *.local – nicht für Internetseiten.

  Einrichtung je Handy (einmalig, ca. 2 Minuten):
    App öffnen -> Startseite "Benachrichtigungen aufs Handy: Einrichten"
    (oder Profil-Symbol -> Benachrichtigungen). Die App führt Schritt für
    Schritt durch: Zertifikat laden und installieren, "Prüfen und wechseln",
    Benachrichtigungen erlauben. Danach wechselt die App beim Öffnen über die
    normale Adresse/QR-Code automatisch auf die sichere Verbindung.

  Was dann passiert:
    - Meldung bei neuen Ankündigungen, Änderungen am Zeitplan, am Auf-/Abbau-
      plan, an Ansprechpartnern und bei neuen Aufgaben für die Person.
      Chat-Nachrichten optional (standardmäßig aus).
    - "Aktuelle Aufgabe": stille, dauerhafte Benachrichtigung mit dem, was
      gerade läuft (eigene Auf-/Abbauaufgabe hat Vorrang, sonst der aktuelle
      Programmpunkt, sonst der nächste Termin). Sie erscheint in der
      Benachrichtigungsleiste und auf dem Sperrbildschirm und wird
      aktualisiert, wenn sich etwas ändert.

  WICHTIGE GRENZEN (technisch bedingt, ohne Internet nicht lösbar):
    - Es gibt keinen Push-Dienst (Google/Apple brauchen Internet). Meldungen
      kommen nur, solange der Browser bzw. die App im Hintergrund noch läuft.
      Wird sie vom Handy beendet oder aus der App-Liste gewischt, kommen erst
      wieder Meldungen, wenn sie geöffnet wird. Android: Akku-Optimierung für
      Chrome ausschalten verbessert das deutlich.
    - iPhone: Benachrichtigungen gibt es nur, wenn die Seite über "Teilen ->
      Zum Home-Bildschirm" als App hinzugefügt wurde (ab iOS 16.4) – dort ist
      eine neue Anmeldung nötig. Eine dauerhafte Anzeige auf dem Sperrbild-
      schirm (wie "Live-Aktivitäten") ist auf dem iPhone ohne App-Store-App
      nicht möglich.
    - Nach der Veranstaltung das Zertifikat auf den Handys wieder entfernen:
      iPhone: Einstellungen -> Allgemein -> VPN und Geräteverwaltung.
      Android: Einstellungen -> nach "Nutzerzertifikate" suchen.

5. FEHLERBEHEBUNG
-----------------

  Smartphone erreicht die Seite nicht:
    - Gleiches WLAN? (Nicht Mobilfunk! Am Handy ggf. mobile Daten aus.)
    - Client-Isolation im Router aus? Gäste-WLAN vermeiden.
    - Firewall-Freigabe eingerichtet? (Knopf in der App)
    - Richtige Adresse? Bei mehreren Netzwerkkarten in der App unter
      "Netzwerkadresse für QR-Code" das WLAN-Interface wählen.
    - Test am Laptop selbst: http://localhost:3000 im Browser.
  "Port 3000 ist bereits belegt":
    - Anderen Port eintragen (z. B. 3001) und erneut starten.
  Keine IP-Adresse angezeigt:
    - Laptop ist mit keinem Netzwerk verbunden. WLAN verbinden; die Anzeige
      aktualisiert sich automatisch.
  iPhone zeigt "Keine Verbindung" nach Bildschirmsperre:
    - Normal. Die App verbindet sich beim Entsperren automatisch neu und lädt
      verpasste Nachrichten nach. Nachrichten, die offline geschrieben wurden,
      werden automatisch nachgesendet.
  Teilnehmer meldet "Veranstaltungscode deaktiviert":
    - Code im Admin-Bereich unter "Zugangscodes" wieder aktivieren.
  Admin-Code vergessen:
    - Programm beenden, Sicherung der Datenbank anlegen (Ordner kopieren).
      Es gibt bewusst keine Hintertür. Einen neuen Admin-Code kann man nur
      über eine neue, leere Datenbank vergeben (database\eventmanager.sqlite
      umbenennen). Alternativ eine Sicherung mit bekanntem Admin-Code einspielen.
  Protokolle: EventManager_Data\logs\server-JJJJ-MM-TT.log
