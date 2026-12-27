// Ersatz für socket.io-client in der Website-Demo: Verbindung zum simulierten Server.
export function io(nsp, opts) {
  if (nsp && typeof nsp === 'object') { opts = nsp; nsp = '/'; }
  const demo = window.parent.EMDemo;
  return demo.connect(nsp || '/', opts);
}
export default io;
