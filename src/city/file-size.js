export function size(bytes){
  if(bytes<1024)return bytes+' B';
  const mib=bytes>=1024**2;
  return Number((bytes/(mib?1024**2:1024)).toFixed(2))+(mib?' MiB':' KiB');
}
