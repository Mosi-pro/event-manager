'use strict';
/**
 * Optionaler lokaler Hostname (z. B. event-manager.local) per Multicast-DNS.
 * Funktioniert ohne DNS-Server und ohne Internet. iOS, macOS, Windows 10/11 und
 * aktuelle Android-Versionen lösen .local-Namen auf; die IP-Adresse bleibt aber
 * immer die verbindliche Fallback-Adresse.
 */
const os = require('os');

class MdnsResponder {
  constructor({ hostname, getIp, logger }) {
    this.hostname = String(hostname || 'event-manager').toLowerCase().replace(/\.local$/, '');
    this.fqdn = this.hostname + '.local';
    this.getIp = getIp;
    this.logger = logger;
    this.mdns = null;
    this.active = false;
  }

  start() {
    try {
      const mdnsFactory = require('multicast-dns');
      this.mdns = mdnsFactory({ reuseAddr: true, loopback: true });
      this.mdns.on('error', (e) => {
        this.logger.warn(`mDNS nicht verfügbar (${e.code || e.message}). Zugriff weiterhin über die IP-Adresse.`);
        this.active = false;
      });
      this.mdns.on('warning', () => {});
      this.mdns.on('ready', () => { this.active = true; this.logger.info(`Lokaler Hostname aktiv: http://${this.fqdn}`); });
      this.mdns.on('query', (q, rinfo) => {
        for (const question of q.questions || []) {
          const name = String(question.name || '').toLowerCase();
          if (name !== this.fqdn) continue;
          if (question.type === 'A' || question.type === 'ANY') {
            const ip = this.pickIpFor(rinfo && rinfo.address);
            this.mdns.respond({ answers: [{ name: this.fqdn, type: 'A', ttl: 120, flush: true, data: ip }] });
          }
        }
      });
    } catch (e) {
      this.logger.warn('mDNS konnte nicht gestartet werden: ' + e.message);
    }
  }

  /** Wählt die eigene Adresse im selben Subnetz wie der Anfragende. */
  pickIpFor(remote) {
    if (remote && /^\d+\.\d+\.\d+\.\d+$/.test(remote)) {
      for (const addrs of Object.values(os.networkInterfaces())) {
        for (const a of addrs || []) {
          if (a.family !== 'IPv4' && a.family !== 4) continue;
          if (a.internal) continue;
          if (sameSubnet(a.address, remote, a.netmask)) return a.address;
        }
      }
    }
    return this.getIp();
  }

  stop() {
    if (this.mdns) {
      try { this.mdns.destroy(); } catch (_) { /* ignore */ }
    }
    this.mdns = null;
    this.active = false;
  }
}

function toInt(ip) { return ip.split('.').reduce((a, b) => (a << 8) + (+b), 0) >>> 0; }
function sameSubnet(a, b, mask) {
  try { return (toInt(a) & toInt(mask)) === (toInt(b) & toInt(mask)); } catch (_) { return false; }
}

module.exports = { MdnsResponder };
