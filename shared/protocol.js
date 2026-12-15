export const ROOM_CAPACITY = 20;
export const SOCKET_PATH = '/ws-city';

// Clockwise, starting at the positive x axis.
export const DIRECTIONS = Object.freeze(['right','down-right','down','down-left','left','up-left','up','up-right']);

function directionAt(angle, offset = 0) {
  const index = Math.round(angle / (Math.PI / 4)) + offset;
  return DIRECTIONS[(index % 8 + 8) % 8];
}

export function bearing(dx,dy) {
  return directionAt(Math.atan2(dy,dx));
}

export function screenDirection(dir,yaw) {
  return directionAt(yaw,DIRECTIONS.indexOf(dir));
}
