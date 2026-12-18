import {createWorldServer} from '../server/world.js';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';

// Exercise the built client and server together without saving test maps
// or mixing real users and tests in the same rooms.
const auth={secret:randomBytes(32).toString('hex'),google:{
  authorize:(uri,state)=>uri+'?code='+state+'&state='+state,
  identify:async(uri,code)=>({subject:code,label:'Google · t…@example.test'})
}};
const app=await createWorldServer({persistenceDir:false,auth});
try{
  const {port}=await app.listen(0,'127.0.0.1');
  const runner=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test','--config','playwright.config.js',...process.argv.slice(2)],{
    stdio:'inherit',env:{...process.env,OURWORLD_ISOLATED:'1',OURWORLD_TEST_URL:'http://127.0.0.1:'+port}
  });
  process.exitCode=await new Promise((resolve,reject)=>{runner.on('exit',resolve);runner.on('error',reject);});
}finally{await app.close();}
