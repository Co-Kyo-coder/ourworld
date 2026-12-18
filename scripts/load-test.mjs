import { encodeMove,MOVE_BYTES } from '../shared/movement.js';
import { ROOM_CAPACITY, SOCKET_PATH } from '../shared/protocol.js';
import WebSocket from 'ws';
import { performance } from 'node:perf_hooks';

const url=process.argv.find(v=>v.startsWith('ws:')||v.startsWith('wss:'))??'ws://127.0.0.1:3001'+SOCKET_PATH;
const countArg=process.argv.find(v=>v.startsWith('--clients='));
const durationArg=process.argv.find(v=>v.startsWith('--duration='));
const count=countArg?Number(countArg.split('=')[1]):100;
const duration=durationArg?Number(durationArg.split('=')[1]):10;
if(!Number.isInteger(count)||count<1||count>1000||!Number.isFinite(duration)||duration<1||duration>300)throw new Error('Use --clients=1..1000 --duration=1..300 seconds');
const legacy=process.argv.includes('--legacy');
const sockets=[];const rooms=new Map();const latencies=[];let moves=0,bytes=0,failures=0;
const started=performance.now();
try {
  await Promise.all(Array.from({length:count},(_,i)=>new Promise((resolve,reject)=>{
    const ws=new WebSocket(url);sockets.push(ws);
    const timeout=setTimeout(()=>reject(new Error(`Client ${i} join timeout`)),15000);
    ws.on('open',()=>ws.send(JSON.stringify({type:'join',sync:legacy?undefined:1,name:`Load ${i}`,mapFormat:'owmap',color:'#558877'})));
    ws.on('message',(raw,binary)=>{
      bytes+=raw.length;
      if(binary){moves+=raw.length/MOVE_BYTES;return;}
      const msg=JSON.parse(raw);
      if(msg.type==='welcome'){
        const {x,y}=msg.players.find(p=>p.id===msg.id);
        ws.position={x,y,floor:msg.floor};
        ws.compact=msg.sync===1;
        clearTimeout(timeout);rooms.set(msg.room,(rooms.get(msg.room)??0)+1);resolve();}
      if(msg.type==='move')moves++;

      if(msg.type==='error')failures++;
    });
    ws.on('pong',raw=>latencies.push(performance.now()-Number(raw)));
    ws.on('error',err=>{clearTimeout(timeout);failures++;reject(err);});
  })));
  const input=setInterval(()=>{
    for(const ws of sockets){
      if(ws.readyState!==WebSocket.OPEN)continue;
      const move={type:'move',...ws.position,dir:ws.faceLeft?'left':'right'};
      ws.send(ws.compact?encodeMove(move):JSON.stringify(move));
      ws.faceLeft=!ws.faceLeft;
    }
  },100);
  const measure=()=>{
    for(const ws of sockets)if(ws.readyState===WebSocket.OPEN)ws.ping(String(performance.now()));
  };
  measure();
  const ping=setInterval(measure,1000);
  await new Promise(resolve=>setTimeout(resolve,duration*1000));clearInterval(input);clearInterval(ping);
  latencies.sort((a,b)=>a-b);
  const report={clients:count,rooms:Object.fromEntries(rooms),seconds:+((performance.now()-started)/1000).toFixed(2),moves,receivedMiB:+(bytes/1024/1024).toFixed(2),roundTripMs:{median:+(latencies[Math.floor(latencies.length*.5)]??0).toFixed(2),p95:+(latencies[Math.floor(latencies.length*.95)]??0).toFixed(2)},failures};
  console.log(JSON.stringify(report,null,2));
  if([...rooms.values()].some(n=>n>ROOM_CAPACITY)||failures||latencies.length<count||(count>1&&!moves))process.exitCode=1;
} finally {for(const ws of sockets)ws.close();}
