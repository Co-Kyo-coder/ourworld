// Run without arguments to regenerate the built-in template, or supply a
// PNG and output path to package custom art with default action metadata.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { pngChunks } from '../shared/png.js';
import { scanFrames } from '../shared/avatar-frames.js';
import { encodeSheet } from '../shared/avatar-png.js';
import { avatarGrid, avatarLayout, validateAvatar, LIMITS, FRAME, HD_FRAME, SHEET_WIDTH, BASE_ROWS, DEFAULT_ACTIONS } from '../shared/avatar.js';
import { drawAvatarArt, BUILTIN_ROWS } from '../src/avatar-art.js';

function encodePng(data,height,scale=1) {
  const width=SHEET_WIDTH*scale;
  if(scale!==1){
    const enlarged=Buffer.alloc(width*height*scale*4);
    for(let y=0;y<height*scale;y++)for(let x=0;x<width;x++){
      const source=Math.floor(y/scale)*SHEET_WIDTH+Math.floor(x/scale);
      enlarged.writeUInt32BE(data.readUInt32BE(source*4),(y*width+x)*4);
    }
    data=enlarged;
  }
  return Buffer.from(encodeSheet({width,height:height*scale,data},raw=>deflateSync(raw,{level:9})));
}

// Read just the alpha channel of the validated 8-bit RGBA PNG. PNG filters
// predict each channel independently, including across row boundaries.
function countFrames(png,layout) {
  const width=layout.frameWidth*layout.columns,height=layout.frameHeight*layout.rows;
  const stride=width*4, length=(stride+1)*height;
  const chunks=[];
  for(const {type,bytes} of pngChunks(png,'角色'))if(type==='IDAT')chunks.push(bytes);
  const raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:length});
  if(raw.length!==length)throw Error('PNG 数据长度无效');
  const data=Buffer.alloc(height*stride);
  for(let y=0;y<height;y++){
    const start=y*(stride+1),filter=raw[start];
    if(filter>4)throw Error('PNG 行过滤器无效');
    for(let x=3;x<stride;x+=4){
      const i=y*stride+x;
      const a=x>3?data[i-4]:0,b=y?data[i-stride]:0,c=x>3&&y?data[i-stride-4]:0;
      const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);
      const paeth=pa<=pb&&pa<=pc?a:pb<=pc?b:c;
      const prediction=filter===0?0:filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth;
      data[i]=raw[start+1+x]+prediction;
    }
  }
  const {visible}=scanFrames({data,width,height},layout.frameWidth);
  if(!visible.slice(0,BASE_ROWS).some(row=>row.length))throw Error('请至少画一帧待机或行走动画');
  layout.actions.forEach((action,i)=>{action.frames=visible[BASE_ROWS+i].length||1;});
}

function pack(png, layout, name) {
  if (!layout) throw Error('请使用 12 列、16–24 行的角色图，每帧 64 × 64 或 128 × 128 像素');
  const check = validateAvatar({...layout, name, sprite:'data:image/png;base64,'+png.toString('base64')});
  if (!check.ok) throw Error(check.errors.join('\n'));
  if(input)countFrames(png,check.value);
  return JSON.stringify(check.value,null,2)+'\n';
}

const [input,output,name='我的角色'] = process.argv.slice(2);
if (input) {
  if (!output) throw Error('node scripts/avatar.mjs input.png output.json "角色名"');
  if (statSync(input).size > LIMITS.avatarBytes) throw Error('角色 PNG 不能超过 256 KiB。');
  const png = readFileSync(input);
  const layout = png.length >= 24 && avatarLayout(png.readUInt32BE(16),png.readUInt32BE(20));
  writeFileSync(output,pack(png,layout,name),{flag:'wx'});
} else {
  const height = BUILTIN_ROWS * FRAME;
  const data = Buffer.alloc(SHEET_WIDTH * height * 4);
  drawAvatarArt({width:SHEET_WIDTH,height,data});
  const png = encodePng(data,height);
  const json = pack(png,avatarGrid(DEFAULT_ACTIONS),'小镇旅人');
  const save = (file,bytes)=>writeFileSync(new URL('../public/templates/'+file,import.meta.url),bytes);
  save('avatar-actions.png',png);
  save('avatar-actions-128.png',encodePng(data,height,HD_FRAME/FRAME));
  save('avatar-actions.json',json);
  save('action-wave.png',encodePng(data.subarray(BASE_ROWS * FRAME * SHEET_WIDTH * 4),FRAME));
}
