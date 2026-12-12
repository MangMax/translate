// MD5 (RFC 1321) in plain TypeScript, for the Baidu signing scheme.
// Written for release hardening: no prototype mutation, no eval.
function rotateLeft(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) | 0;
}
function add32(x: number, y: number): number {
  return (x + y) | 0;
}
function md5Round(input: number[], length: number): number[] {
  const a0 = 0x67452301;
  const b0 = 0xefcdab89;
  const c0 = 0x98badcfe;
  const d0 = 0x10325476;
  let a = a0;
  let b = b0;
  let c = c0;
  let d = d0;
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const k: number[] = [];
  for (let i = 0; i < 64; i++) {
    k.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);
  }
  const m: number[] = [];
  for (let block = 0; block < input.length; block += 64) {
    for (let i = 0; i < 16; i++) {
      m[i] = input[block + i * 4] | (input[block + i * 4 + 1] << 8) | (input[block + i * 4 + 2] << 16) | (input[block + i * 4 + 3] << 24);
    }
    let aa = a;
    let bb = b;
    let cc = c;
    let dd = d;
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
      const temp = d;
      d = c;
      c = b;
      b = add32(b, rotateLeft(add32(add32(a, f), add32(k[i], m[g])), s[i]));
      a = temp;
    }
    a = add32(a, aa);
    b = add32(b, bb);
    c = add32(c, cc);
    d = add32(d, dd);
  }
  return [a, b, c, d].map((v) => v >>> 0);
}
export function md5(text: string): string {
  const bytes = unescape(encodeURIComponent(text));
  const length = bytes.length;
  const words: number[] = [];
  for (let i = 0; i < length; i++) words.push(bytes.charCodeAt(i));
  const bitLength = length * 8;
  words.push(0x80);
  while (words.length % 64 !== 56) words.push(0);
  for (let i = 0; i < 8; i++) words.push((bitLength >>> (i * 8)) & 0xff);
  const digest = md5Round(words, length);
  let out = "";
  for (const word of digest) {
    for (let i = 0; i < 4; i++) {
      out += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
    }
  }
  return out;
}
