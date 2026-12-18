import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync,readFileSync,readdirSync,statSync,writeFileSync } from 'node:fs';

const output='outputs/ourworld-ec2.tar.gz';
const js=dir=>readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&f.name.endsWith('.js')).map(f=>dir+'/'+f.name);
const files=[
  'dist','package.json','package-lock.json',...js('server'),...js('shared'),
  'scripts/owmap.mjs',
  ...['README.md','AVATAR.md','CREATOR.md','NightMill.owmap','Stitched.owmap'].map(name=>'docs/creator-kit/'+name),
  ...['README.md','ourworld-http.conf','ourworld.conf','ourworld.service','ourworld.env.example',
    'check-mail.mjs','check-site.mjs','reload-ourworld.sh','install-node24.sh'].map(name=>'deploy/ec2/'+name)
];
for(const path of ['dist/index.html','dist/admin.html','dist/creator-view.js',...files])statSync(path);
for(const entry of readdirSync('dist',{recursive:true,withFileTypes:true})){
  if(entry.isSymbolicLink()||entry.name.startsWith('.')||/\.(sqlite|pem|key|env|log|db)$/i.test(entry.name))
    throw Error('Unexpected build file: '+entry.name);
}
mkdirSync('outputs',{recursive:true});
execFileSync('tar',['-czf',output,...files],{stdio:'inherit'});
const entries=execFileSync('tar',['-tzf',output],{encoding:'utf8'}).split(/\r?\n/).filter(Boolean);
for(const name of entries){
  if(!name.startsWith('dist/')&&!files.includes(name))throw Error('Unexpected package entry: '+name);
}
const checksum=createHash('sha256').update(readFileSync(output)).digest('hex');
writeFileSync(output+'.sha256',checksum+'  ourworld-ec2.tar.gz\n');
writeFileSync('outputs/ow',readFileSync('deploy/ec2/ow','utf8').replaceAll('\r\n','\n'),{mode:0o755});
console.log(output,entries.length+' files and folders','SHA256',checksum);
