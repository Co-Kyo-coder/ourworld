import { crc32 } from './png.js';

// Pixel art compresses well with unfiltered scanlines. Use the same encoding
// for the downloadable templates, converted skins and browser edits.
export function encodeSheet({width,height,data},deflate) {
  const stride=width*4;
  const raw=new Uint8Array((stride+1)*height);
  for(let y=0;y<height;y++)raw.set(data.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
  const pixels=deflate(raw);
  const png=new Uint8Array(57+pixels.length);
  const view=new DataView(png.buffer);
  png.set([137,80,78,71,13,10,26,10]);
  let pos=8;
  function chunk(type,bytes){
    view.setUint32(pos,bytes.length);
    png.set(new TextEncoder().encode(type),pos+4);
    png.set(bytes,pos+8);
    const end=pos+8+bytes.length;
    view.setUint32(end,crc32(png.subarray(pos+4,end)));
    pos=end+4;
  }
  const header=new Uint8Array(13),dims=new DataView(header.buffer);
  dims.setUint32(0,width);dims.setUint32(4,height);
  header.set([8,6],8);
  chunk('IHDR',header);
  chunk('IDAT',pixels);
  chunk('IEND',new Uint8Array());
  return png;
}
