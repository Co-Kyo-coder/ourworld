import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Build the kit's standalone script without public assets or code splitting.
// No build dependencies are needed by the installed production server.
export async function buildViewer(root){
  const {build}=await import('vite');
  const entry=join(root,'src/creator-view.js');
  const [bundle]=await build({
    root,configFile:false,publicDir:false,logLevel:'error',
    build:{write:false,lib:{entry,formats:['iife'],name:'OurWorldPreview'}}
  });
  const license=await readFile(join(root,'node_modules/three/LICENSE'),'utf8');
  return '/* Three.js\n'+license.replaceAll('\r\n','\n')+'*/\n'+bundle.output[0].code;
}
