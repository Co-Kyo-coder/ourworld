import { DIRECTIONS } from './protocol.js';

// Optional sync=1. Coordinates stay Float64 to preserve boundary checks.
// Client: marker, direction, x, y, optional UTF-8 floor. Server: repeated
// (room-local actor, direction, x, y) records, already filtered by floor.
export const MOVE_MARKER=0x81;
export const MOVE_BYTES=21;
function write(view,start,{dir,x,y}){
  view.setUint8(start,DIRECTIONS.indexOf(dir));
  view.setFloat64(start+1,x);
  view.setFloat64(start+9,y);
}
function read(view,start){
  return {dir:DIRECTIONS[view.getUint8(start)],x:view.getFloat64(start+1),y:view.getFloat64(start+9)};
}
export function encodeMove(move){
  const floor=move.floor?new TextEncoder().encode(move.floor):null;
  const data=new Uint8Array(18+(floor?.length??0));
  data[0]=MOVE_MARKER;
  write(new DataView(data.buffer),1,move);
  if(floor)data.set(floor,18);
  return data;
}
export function decodeMove(data){
  if(data[0]!==MOVE_MARKER||data.length<18||data.length>274)throw Error('消息格式无效');
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const floor=data.length>18?new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(18)):undefined;
  return {type:'move',...read(view,1),floor};
}
export function encodeMoves(players){
  const data=new Uint8Array(players.length*MOVE_BYTES);
  const view=new DataView(data.buffer);
  players.forEach((player,i)=>{
    view.setUint32(i*MOVE_BYTES,player.actor);
    write(view,i*MOVE_BYTES+4,player);
  });
  return data;
}
export function receiveMoves(buffer,actors,self,apply){
  if(buffer.byteLength%MOVE_BYTES)return;
  const view=new DataView(buffer);
  for(let i=0;i<buffer.byteLength;i+=MOVE_BYTES){
    const player=actors.get(view.getUint32(i));
    if(player&&player.id!==self)apply({type:'move',id:player.id,floor:player.floor,...read(view,i+4)});
  }
}
