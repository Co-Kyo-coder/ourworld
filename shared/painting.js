// Each square is a palette index in row-major order. Keep these indices stable:
// the same strings are saved in albums, transmitted in games and hung on maps.
export const SIDE = 32;
export const PAPER = '0'.repeat(SIDE * SIDE);
export const PALETTE = [
  '#fff3d9', '#262333', '#75677a', '#8f4c38', '#dc5148', '#f79947', '#ffdb6b', '#ffe9ac',
  '#305949', '#71aa5e', '#a9dca0', '#429e9a', '#345990', '#72b7e1', '#9264be', '#ee91ac',
];

export function validPixels(value) {
  return typeof value === 'string' && value.length === PAPER.length && !/[^0-9a-f]/.test(value);
}

export const DRAW_TIMES = [15,30,45,60,90,120,150,180,240,300];
export const DEFAULT_DRAW_TIME = 90;

export const PAINT_MODES = {
  duo: {label:'双人模式', min:2, max:2, description:'两人轮流选词作画，另一人猜。满两人开局，其他人可围观。'},
  relay: {label:'接龙模式', min:3, description:'每人选词开画，轮流看图猜词、看词作画。满三人由首位入座者开始，最后回看投票。'},
  group: {label:'一画众猜', min:2, description:'一人画，其他人抢答。两人即可开局，随时能加入，画师轮换。'},
};
