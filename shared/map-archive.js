import { crc32 } from './png.js';

// Small, bounded archives only. Maps are always stored verbatim. The offline
// kit can supply raw DEFLATE for its text files without a client dependency.
export function zipFiles(entries,compress) {
  const encoder = new TextEncoder();
  const files = Object.entries(entries).map(([path,source])=>{
    const data=compress?.(path,source)??source;
    return {path,name:encoder.encode(path),source,data};
  });
  const dir = files.reduce((n,f)=>n+30+f.name.length+f.data.length,0);
  const end = files.reduce((n,f)=>n+46+f.name.length,dir);
  const bytes = new Uint8Array(end+22);
  const view = new DataView(bytes.buffer);
  const u16 = (i,v)=>view.setUint16(i,v,true);
  const u32 = (i,v)=>view.setUint32(i,v,true);
  let local=0, central=dir;
  for (const {path,name,source,data} of files) {
    u32(local,0x04034b50);
    u16(local+4,20);
    if (name.length!==path.length) u16(local+6,0x800);
    if(data!==source)u16(local+8,8);
    u16(local+12,0x2821); // 2000-01-01
    u32(local+14,crc32(source));
    u32(local+18,data.length);
    u32(local+22,source.length);
    u16(local+26,name.length);
    bytes.set(name,local+30);
    bytes.set(data,local+30+name.length);

    u32(central,0x02014b50);
    u16(central+4,20);
    bytes.copyWithin(central+6,local+4,local+30);
    u32(central+42,local);
    bytes.set(name,central+46);
    local+=30+name.length+data.length;
    central+=46+name.length;
  }
  u32(end,0x06054b50);
  u16(end+8,files.length);
  u16(end+10,files.length);
  u32(end+12,end-dir);
  u32(end+16,dir);
  return bytes;
}
