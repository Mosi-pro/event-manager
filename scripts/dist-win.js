'use strict';
/**
 * Windows-Build mit Code-Signierung.
 *
 *   npm run dist:win:signed
 *
 * Zwei Wege, je nachdem welche Umgebungsvariablen gesetzt sind:
 *
 *  A) Zertifikatsdatei (.pfx/.p12) eines Anbieters (OV-Zertifikat):
 *       CSC_LINK=C:\pfad\zertifikat.pfx   (oder base64 des Zertifikats)
 *       CSC_KEY_PASSWORD=…
 *     Hinweis: Neue Zertifikate werden seit Juni 2023 meist nur noch auf
 *     USB-Token oder in einem Cloud-HSM ausgegeben – dann Weg B oder
 *     WIN_CSC_SUBJECT (Zertifikat im Windows-Zertifikatsspeicher/Token) nutzen.
 *
 *  B) Microsoft Azure Trusted Signing (Cloud, ohne USB-Token):
 *       AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET
 *       AZURE_SIGN_ENDPOINT        z. B. https://weu.codesigning.azure.net
 *       AZURE_SIGN_ACCOUNT         Name des Code-Signing-Kontos
 *       AZURE_SIGN_PROFILE         Name des Zertifikatprofils
 *
 *  C) Zertifikat auf USB-Token / im Windows-Zertifikatsspeicher:
 *       WIN_CSC_SUBJECT=MOSI Media   (Antragsteller-Name des Zertifikats)
 *
 * Ohne eine dieser Angaben bricht der Build mit einer klaren Meldung ab
 * (statt still eine unsignierte EXE zu erzeugen). Für unsignierte Builds:
 *   npm run dist:win
 */
const { execFileSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const env = process.env;
const args = ['--win', 'dir', 'portable', '--x64', '-c.forceCodeSigning=true'];
let mode;

if (env.AZURE_SIGN_ENDPOINT && env.AZURE_SIGN_ACCOUNT && env.AZURE_SIGN_PROFILE) {
  for (const k of ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET']) {
    if (!env[k]) { console.error(`Fehlt: ${k} (für Azure Trusted Signing)`); process.exit(1); }
  }
  mode = 'Azure Trusted Signing';
  args.push(
    '-c.win.azureSignOptions.publisherName=MOSI Media',
    `-c.win.azureSignOptions.endpoint=${env.AZURE_SIGN_ENDPOINT}`,
    `-c.win.azureSignOptions.codeSigningAccountName=${env.AZURE_SIGN_ACCOUNT}`,
    `-c.win.azureSignOptions.certificateProfileName=${env.AZURE_SIGN_PROFILE}`,
  );
} else if (env.CSC_LINK || env.WIN_CSC_LINK) {
  mode = 'Zertifikatsdatei (CSC_LINK)';
} else if (env.WIN_CSC_SUBJECT) {
  mode = `Zertifikatsspeicher/Token (${env.WIN_CSC_SUBJECT})`;
  args.push(`-c.win.signtoolOptions.certificateSubjectName=${env.WIN_CSC_SUBJECT}`);
} else {
  console.error('Kein Signierzertifikat konfiguriert. Siehe docs/CODE-SIGNIERUNG.md.\nFür einen unsignierten Build: npm run dist:win');
  process.exit(1);
}

if (process.platform !== 'win32' && !env.AZURE_SIGN_ENDPOINT) {
  console.warn('Hinweis: Signieren mit signtool funktioniert zuverlässig nur unter Windows (oder per GitHub Actions, windows-latest).');
}
console.log(`Signiere mit: ${mode}`);
const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
execFileSync(bin, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
execFileSync(process.execPath, [path.join(__dirname, 'package-win.js')], { cwd: root, stdio: 'inherit' });
