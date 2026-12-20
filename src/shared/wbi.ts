/**
 * Minimal zero-dependency Bilibili WBI signing helper.
 * Implements standard MD5 (RFC 1321) + Bilibili mixin key derivation.
 */

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

const MD5_SHIFT_TABLE = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_SINE_TABLE = (() => {
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }
  return k;
})();

const CHR_FILTER = /[!'()*]/g;

let cachedMixinKeyKey = '';
let cachedMixinKey = '';

function rotateLeft(value: number, shift: number): number {
  return (value << shift) | (value >>> (32 - shift));
}

function addUnsigned(x: number, y: number): number {
  return (x + y) >>> 0;
}

/** Pure TypeScript RFC 1321 MD5 returning lowercase 32-char hex string */
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const m = new Uint32Array(16);
    for (let j = 0; j < 16; j++) {
      m[j] = view.getUint32(offset + j * 4, true);
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < 64; i++) {
      let f = 0;
      let g = 0;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }

      const nextD = d;
      d = c;
      c = b;
      const sum = addUnsigned(addUnsigned(a, f), addUnsigned(MD5_SINE_TABLE[i], m[g]));
      b = addUnsigned(b, rotateLeft(sum, MD5_SHIFT_TABLE[i]));
      a = nextD;
    }

    a0 = addUnsigned(a0, a);
    b0 = addUnsigned(b0, b);
    c0 = addUnsigned(c0, c);
    d0 = addUnsigned(d0, d);
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);

  return Array.from(out)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getMixinKey(imgKey: string, subKey: string): string {
  const cacheKey = `${imgKey}:${subKey}`;
  if (cacheKey === cachedMixinKeyKey) return cachedMixinKey;
  const orig = imgKey + subKey;
  cachedMixinKey = MIXIN_KEY_ENC_TAB.map((i) => orig[i] ?? '')
    .join('')
    .slice(0, 32);
  cachedMixinKeyKey = cacheKey;
  return cachedMixinKey;
}

export function extractWbiKeyFromUrl(url: string): string {
  const lastSegment = url.slice(url.lastIndexOf('/') + 1);
  const dotIdx = lastSegment.indexOf('.');
  return dotIdx > 0 ? lastSegment.slice(0, dotIdx) : lastSegment;
}

export function signWbiParams(
  params: Record<string, string | number>,
  imgKey: string,
  subKey: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const mixinKey = getMixinKey(imgKey, subKey);
  const signed: Record<string, string> = {};

  for (const [key, val] of Object.entries({ ...params, wts: nowSec })) {
    signed[key] = String(val).replace(CHR_FILTER, '');
  }

  const query = Object.keys(signed)
    .sort()
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(signed[key])}`)
    .join('&');

  const wRid = md5(query + mixinKey);
  return `${query}&w_rid=${wRid}`;
}
