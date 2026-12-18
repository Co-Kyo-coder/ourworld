import { ROOM_CAPACITY } from '../shared/protocol.js';
import { createWorldServer } from './world.js';

if(process.env.OURWORLD_ENV_ONLY!=='1'){
  try{process.loadEnvFile();}catch(error){if(error.code!=='ENOENT')throw error;}
}
const app=await createWorldServer({
  persistenceDir:process.env.OURWORLD_DATA_DIR||undefined,
  trustLocalProxy:process.env.OURWORLD_TRUST_LOCAL_NGINX==='1',
  simulation:process.env.OURWORLD_SIMULATE_PLANS==='1',
  adminIds:new Set((process.env.OURWORLD_ADMIN_IDS||'').split(',').map(id=>id.trim()).filter(id=>/^[a-f0-9]{24}$/.test(id)))
});
const port=Number(process.env.PORT)||3001;
await app.listen(port,process.env.OURWORLD_BIND||'0.0.0.0');
console.log(`OurWorld multiplayer server: http://localhost:${port} · ${ROOM_CAPACITY} players per room`);
let stopping=false;
async function stop(){if(stopping)return;stopping=true;await app.close();process.exit(0);}
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
