// Utilidades IPv4: parseo, CIDR, solapes y nombres inversos. Todo en enteros sin signo de 32 bits.

export function ipToInt(s) {
  const m = String(s || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
export const intToIp = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
export const isIp = (s) => ipToInt(s) != null;

/** "10.0.0.0/24" → { net, bcast, prefix, size, first, last, cidr } (first/last = rango usable) o null */
export function parseCidr(s) {
  const m = String(s || '').trim().match(/^([\d.]+)\/(\d{1,2})$/);
  if (!m) return null;
  const ip = ipToInt(m[1]); const prefix = +m[2];
  if (ip == null || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const net = (ip & mask) >>> 0;
  const size = 2 ** (32 - prefix);
  const bcast = (net + size - 1) >>> 0;
  const usable = prefix >= 31;
  return { net, bcast, prefix, size, mask, first: usable ? net : net + 1, last: usable ? bcast : bcast - 1, cidr: `${intToIp(net)}/${prefix}`, aligned: net === ip };
}
export const maskStr = (c) => intToIp(c.mask);
export const inCidr = (ip, c) => { const n = typeof ip === 'number' ? ip : ipToInt(ip); return n != null && c && n >= c.net && n <= c.bcast; };
export const overlaps = (a, b) => a && b && a.net <= b.bcast && b.net <= a.bcast;
/** Nombre PTR: 10.1.2.3 → 3.2.1.10.in-addr.arpa */
export const ptrName = (ip) => String(ip).split('.').reverse().join('.') + '.in-addr.arpa';
/** Zona inversa por octetos según el prefijo (≥/24 → zona /24; /16–/23 → zona /16). */
export function reverseZone(c) {
  const o = intToIp(c.net).split('.');
  if (c.prefix >= 24) return `${o[2]}.${o[1]}.${o[0]}.in-addr.arpa`;
  if (c.prefix >= 16) return `${o[1]}.${o[0]}.in-addr.arpa`;
  return `${o[0]}.in-addr.arpa`;
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
export const isLabel = (s) => LABEL.test(String(s || ''));
export const isDomain = (s) => { const d = String(s || '').replace(/\.$/, ''); return d.length > 0 && d.length <= 253 && d.split('.').every(isLabel); };
