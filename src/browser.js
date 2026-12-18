export function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

// Blob URLs must survive the click until the browser has started the download.
export function downloadFile(filename,source) {
  const link=document.createElement('a');
  const blob=source instanceof Blob;
  link.download=filename.replace(/[<>:"/\\|?*]/g,'_');
  link.href=blob ? URL.createObjectURL(source) : source;
  link.click();
  if(blob)setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export async function decodeImage(source) {
  const img=new Image();
  const blob=source instanceof Blob;
  img.src=blob ? URL.createObjectURL(source) : source;
  try {
    await img.decode();
    return img;
  } finally {
    if(blob)URL.revokeObjectURL(img.src);
  }
}
