import { writeFile } from 'node:fs/promises';
import { buildCreatorKit, KIT_NAME } from '../server/creator-kit.js';

const zip=await buildCreatorKit();
await writeFile(new URL('../docs/creator-kit/'+KIT_NAME,import.meta.url),zip);
console.log(KIT_NAME,zip.length,'bytes');
