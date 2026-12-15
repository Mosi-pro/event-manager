'use strict';
const os = require('os');

const VIRTUAL_HINTS = /(vethernet|virtualbox|vmware|hyper-v|wsl|docker|vbox|loopback|tailscale|zerotier|hamachi|bluetooth|teredo|isatap|vpn|tap-|tun)/i;

function ipPriority(ip) {
  if (ip.startsWith('192.168.')) return 3;
  if (ip.startsWith('10.')) return 2;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m && +m[1] >= 16 && +m[1] <= 31) return 2;
  return 1;
}

/** Liefert alle nutzbaren IPv4-Adressen, beste zuerst. */
function listIPv4() {
  const result = [];
  const ifaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      const fam = typeof a.family === 'string' ? a.family : (a.family === 4 ? 'IPv4' : 'IPv6');
      if (fam !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue; // APIPA = keine DHCP-Adresse
      const virtual = VIRTUAL_HINTS.test(name);
      result.push({ name, address: a.address, netmask: a.netmask, virtual });
    }
  }
  result.sort((x, y) => (x.virtual - y.virtual) || (ipPriority(y.address) - ipPriority(x.address)));
  return result;
}

function primaryIPv4() {
  const list = listIPv4();
  return list.length ? list[0].address : '127.0.0.1';
}

module.exports = { listIPv4, primaryIPv4 };
