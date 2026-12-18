const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});
export function crc32(bytes) {
  let n = -1;
  for (let i = 0; i < bytes.length; i++) n = (n >>> 8) ^ crcTable[(n ^ bytes[i]) & 255];
  return (n ^ -1) >>> 0;
}

// Shared framing and integrity checks. Maps and avatars have distinct pixel formats.
export function* pngChunks(bytes, name) {
  const invalid = name + ' 不是有效的非交错静态 PNG';
  if (bytes.length < 57 || ![137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) throw Error(invalid);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let start = 8; start + 12 <= bytes.length;) {
    const size = view.getUint32(start), end = start + size + 12;
    if (end > bytes.length) throw Error(invalid);
    const type = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    if (!/^[A-Za-z]{4}$/.test(type) || ['acTL','fcTL','fdAT'].includes(type)) throw Error(invalid);
    if (crc32(bytes.subarray(start + 4, end - 4)) !== view.getUint32(end - 4)) {
      throw Error(name + ' 的 PNG 校验失败');
    }
    if ((start === 8) !== (type === 'IHDR') || (type === 'IHDR' && size !== 13)) throw Error(invalid);
    if (type === 'IEND' && (size || end !== bytes.length)) throw Error(invalid);
    yield {type, size, view, bytes:bytes.subarray(start+8,end-4)};
    if (type === 'IEND') return;
    start = end;
  }
  throw Error(invalid);
}
