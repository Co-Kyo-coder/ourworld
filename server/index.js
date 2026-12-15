import { ROOM_CAPACITY } from '../shared/protocol.js';
import { createWorldServer } from './world.js';

const app=await createWorldServer();
const port=Number(process.env.PORT)||3001;
await app.listen(port);
console.log(`OurWorld multiplayer server: http://localhost:${port} · ${ROOM_CAPACITY} players per room`);
let stopping=false;
async function stop(){if(stopping)return;stopping=true;await app.close();process.exit(0);}
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
