import { validPixels } from '../shared/painting.js';
import { galleries } from '../shared/stitch.js';

export function clean(value, length) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, length) : '';
}

export function artwork(art) {
  const title = clean(art?.title, 24);
  if (!title || !validPixels(art?.pixels)) throw Error('作品名称或像素画无效');
  return {title, pixels:art.pixels};
}

export function gallery(map, point) {
  return galleries(map).some(p=>p.id===point);
}
