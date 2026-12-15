import { screenDirection } from '../shared/protocol.js';
import * as THREE from 'three';
import { LIMITS } from '../shared/avatar.js';
const directions = ['down', 'left', 'right', 'up', 'down-left', 'down-right', 'up-left', 'up-right'];
const walkCycle = [1, 3, 2, 4]; // heel contact, passing pose, repeat on the other foot
const atlases = new Map();

// These dependency-free drawing routines also ship in the downloadable pixel source.
// BEGIN AVATAR ART
export const AVATAR_COLORS = ['#e6a050', '#5b9384', '#8a7bb0', '#ca7270', '#6b99bb', '#d3b85f'];

// Hand-drawn 32px characters. Each letter is one solid pixel in a short
// colour ramp, periods are transparent and spaces start a new scanline.
function costume(color) {
  const [kind, coat, hair] = [
    ['scout',   '192643 233f69 315789 4370a1', '36232b 523435 74473d ab6750'],
    ['picker',  '244443 3c6c53 89aa6e e6eaaa', '30222b 55322c 804635 b9714b'],
    ['beret',   '493456 70578e a885c4 d5b7ed', '422934 863f32 c26733 f09d51'],
    ['straw',   '99516c d88191 f3a2b1 ffc4c9', '352430 563737 86503d b87451'],
    ['sailor',  '324266 5075a4 789cca a5c8ec', '252237 3d3b50 555269 75708a'],
    ['baker',   '955424 bb782e edb844 f9de80', '583130 955337 bf7546 f4ac60'],
  ][AVATAR_COLORS.indexOf(color)] || ['sailor', `293847 ${color.slice(1)} ${color.slice(1)} ffebb4`, '282534 513434 754638 ae7045'];
  const colors = {};
  const ramp = (keys, hex) => hex.split(' ').forEach((rgb, i) => { colors[keys[i]] = parseInt(rgb, 16); });
  ramp('X', '160f1a');
  ramp('StsP', 'c76f59 f4ad87 ffe1bd f89979'); // skin and blush
  ramp('HhaL', hair);
  ramp('CcbB', coat);
  ramp('Rreo', '962037 da2937 f84438 ff6e43'); // scarf & apples
  ramp('TUVYW', kind === 'straw' ? '94533a cb8352 efaf68 ffd889 fff0b9' : '72382a b76630 ed9c39 ffc44a ffe57f');
  ramp('gGfF', '673726 a85427 dd8935 f7b447'); // satchel & brass
  ramp('mnN', '442734 733e27 b06b35'); // boots
  ramp('Ddwi', '28253c 4a5068 b0bdd0 fff4da'); // shorts & cuffs
  return { kind, colors };
}

const tiltedHat = `
.........YYYY
.....VVYYWWYYY
...VVYYYYYYYYYY
..UVVYYYYYYVVTTYY
..UVVYYYVVTTYYYYYY
..UUVVVTTYYWWVV..U
..UVVTTYYWYV
..TTTYYYYV
.UVYYYYV
VYYYYV
UVV`;
const roundHat = `
......VYYYYV
....VVYWWWYYYV
...UVYYYYYYYVVU
...UVVYYYYYVVVU
...UUVVVVVVVVUU
..VTTTTTTTTTTTTV
.VYYYWWWWYYYYYYYV
UVVVUUUUUUUUUUVVVU`;
const backHat = `
......VYYYYV
....VVYYWWYYYV
...UVYYYYYYYYVU
...UVVYYYYYYVVU
..VTUVVVVVVVVUTV
.VYTTUUUUUUUUTTYV
UYYYVTTTTTTTTVYYYU
.UVYYYYYYWYYYYYVU
...UVVVYYYYVVVU
.....UUVVVVUU`;
const tiltedBackHat = `
........VYYYY
.....VVYWWYYYY
...UVYYYYYYYYVVYY
..UVVYYYYYYYVUTVYY
..UVVYYYYYVVUTYYYV
..UUVVVVVVUTVYYVU
..TTUUUUUTVYYYV
.UYYTTTTVYYYV
VYYYYYYYYVV
UVYYYYVVU
..UVVU`;
const pack = '.fFFF. GFfFFF GfGfff ggWigg GfgFfG gGGGGg';
const apples = `.e..e. oerorr rerRer WFFFWW GgGGgG FfGFFf GFGfGF .GfGG.`;
const tail = [
  'ooeee..er reeeeeero .rRRreee .oeeerr .errr',
  '.......er ..oooeee eeeeeerr .rRrere ..eeerr .er',
  '.ooo...er oeeeeree rr..rreee ..eeeerr ..rr',
];

function drawHead(stamp, kind, face, blink) {
  const away = face === 'up' || face === 'back';
  const angled = face !== 'down' && face !== 'up';
  if (kind === 'picker') {
    stamp(angled ? 5 : 7, 3, '..aa .aLahh haahhHH ahhhHWV hhhHHV .hhH ..H');
  }
  if (kind === 'straw' || kind === 'beret') {
    stamp(9, 10, 'hhhhhh hhhaah hahahh hhhahh hhhahH hhahHH haahHH ahhhHH .hhH.H ..H');
    if (!angled || face === 'back') stamp(18, 10, 'hhhha hhhah hhaah hhhah hhhah Hhhah Hhhha Hhhha .HhH ..H');
    if (away) stamp(12, 12, 'aahhahha hhhahhah hhhaahhh hahhahha hhhhahhh hhhHhhHH HhhHHhH .H...H', null);
  }
  if (kind === 'sailor') {
    stamp(8, 4, `
      ....a...a
      ....haaaa.aaa
      ..ahaaaaaaaaa
      ..haLaLaahaaLaa
      .haLLaaaahaLaaaa
      hhaaaahaaaahaahh
      .haahhahahhhah.a
      hhahhahhhahaahh
      .hhahhhhHhhahhh
      .HhhHhhhhhHhhh
      .HHhhHhhHhhHhH
      ...H.HH.HH.H`);
  } else {
    stamp(9, 5, `
      ....aaaaaa
      ..haaLaaLaaa
      .haLaahaaaLaa
      hhaaaahaahaaha
      hhahahhaahahaah
      hhaahhaahahhah
      .hahhhahhahhhH
      .hhahHhahhhahH
      .HhahhhHhhhHh
      ..HhhHhhHhhH
      ...H.HHHHHH`);
  }
  if (kind === 'picker') stamp(angled ? 9 : 11, 5, '.WY YV V', null);
  const eye = (x, y) => {
    if (blink) stamp(x >= 18 ? x - 1 : x, y + 2, 'XX', null);
    else stamp(x, y, 'X X X', null);
  };
  if (face === 'side') {
    stamp(15, 9, '.....t ....tss ...tsss t.tssss t.tssss ..tPsss ...ssss', 'H');
    eye(20, 11);
  } else if (face === 'front') {
    stamp(12, 9, '.......t .....ttss. ...ttssssst t.tssssssss t.tPsssssss ..tssssssst ...tssssss', 'H');
    eye(16, 11); eye(21, 11);
  } else if (face === 'down') {
    stamp(10, 9, '......tt ...tttsst ..tsssssst t.ssssssss.t t.ssssssss.t ..PssssssP ...tsssst', 'H');
    eye(13, 11); eye(18, 11);
  } else if (face === 'back') {
    stamp(19, 12, 't.t t.s .ts', 'H');
  }
  // Caps sit over the fringe and cast their own dark one-pixel rim.
  if (kind === 'scout' || kind === 'straw') stamp(angled ? 8 : 7, 2, angled ? (away ? tiltedBackHat : tiltedHat) : (away ? backHat : roundHat));
  if (kind === 'beret') stamp(8, 2, '.......B ....bbBbbb ..bBBbbbbbbb .bBBbbbbbbbbb bbbbbbbbbbbbcc cbbbbbbbbbccC .ccccccccCC ..CCCCC');
  if (kind === 'baker') stamp(9, 2, '....iiiii ..iiiiiiwiwi .iiiwiwiiiiii iiiwiwiiiiiiiw wiiiiiiwwwwwi .wwiiiiiiiww .wiiiiiiiiiw');
}

// stamp() outlines each part before painting its opaque pixels. A different edge ink
// separates cloth folds and hair without cutting the silhouette into boxes.
function drawPose({kind, colors}, row, frame, image) {
  const pixels = Array(32 * 32);
  const sitting = row > 7;
  const mirror = row === 1 || row === 4 || row === 6 || row === 8;
  const face = ['down', 'side', 'side', 'up', 'front', 'front', 'back', 'back', 'side', 'side'][row];
  const angled = face !== 'down' && face !== 'up';
  const scout = kind === 'scout';
  const step = [0, 1, -1, 1, -1, 0, 0][frame];
  const passing = frame === 3 || frame === 4;
  const swing = passing ? 0 : step;
  const bob = passing ? -1 : 0;
  function stamp(x, y, art, edge = 'X') {
    const rows = art.trim().split(/\s+/);
    const paint = outline => {
      for (let i = 0; i < rows.length; ++i) {
        const line = rows[i];
        for (let j = 0; j < line.length; ++j) {
          if (line[j] === '.') continue;
          const k = x + j + (y + i) * 32;
          if (outline) pixels[k - 1] = pixels[k + 1] = pixels[k - 32] = pixels[k + 32] = edge;
          else pixels[k] = line[j];
        }
      }
    };
    if (edge) paint(true);
    paint(false);
  }

  const wind = frame === 5 || frame === 2 ? 1 : passing ? 2 : 0;
  if (sitting) {
    stamp(17, 22, 'ddddss dddtts ....nm ....nnn ....mmm');
    stamp(11, 23, 'ddddddts Ddddddts DDDDDDSt ......mNn ......nnNN ......mnnn');
    stamp(11, 17, '.bbbb .bBbbb cbbbbbb cbbbbbC cbbbbbC ccbbcC ccccC CCC');
    if (scout) {
      stamp(2, 18, tail[wind]);
      stamp(7, 20, pack);
    }
    // Grip (22, 20.5), measured relative to sole (16, 30).
    stamp(13, 19, 'BBb.....st bbBbiCXsss .cbbwiXtts');
    if (scout) stamp(10, 18, 'reeeeor erreeoe', null);
  } else {
    for (const near of [false, true]) {
      const stride = near ? step : -step;
      const raised = face === 'up' || face === 'back' ? stride > 0 : stride < 0;
      const y = raised ? (passing || face !== 'side' ? 21 : 22) : 23;
      let x = near ? 12 : 17;
      if (face === 'side' && step) x = passing ? (raised ? 12 : 15) : 14 + stride * 4;
      else if (angled && !passing) x += stride * 2;
      if (angled) {
        // Tilt the shin toward the planted foot. Bend the lifted knee on the return.
        const shin = raised && passing ? '..ddd .dddd ddd' :
          x < 12 ? '..ddd .ddd ddd' : x > 17 ? 'ddd .ddd ..ddd' : 'ddd ddd ddd';
        stamp(x > 17 ? x - 2 : x, y, near ? shin : shin.toUpperCase());
        stamp(x, y + 3, near ? 'nNn nnNN mnnn' : 'mnm mnnN mmmm');
      } else stamp(x, y, face === 'up' ? 'ddd Ddd Ddd nnn mnm mmm' : 'ddd Ddd ddd nNn nNN mnn');
    }
    const arm = (x, y, near) => stamp(x, y, near ? 'bBb cbb bbb ccc CcC tss .ss' : 'ccb ccc ccc Ccc CCC tts .ts');
    if (angled) {
      arm(17 + swing * 3, 18 + bob - Math.abs(swing), false);
      stamp(12, 16 + bob, '.bbbbb. cbbbbbbc Ccbbbbbc Cccbbbcc Cccbbbcc cccbbbbc cbbbbbbc CccccccC CCCCCCCC');
      if (scout && face === 'front') stamp(19, 18 + bob, 'F G g G', null);
      if (scout && face !== 'back') stamp(face === 'side' ? 10 : 9, 19 + bob, pack);
      arm((face === 'front' ? 13 : 17) - swing * 3, 18 + bob - Math.abs(swing), true);
      if (scout && face === 'back') stamp(11, 19 + bob, pack);
    } else {
      const reach = face === 'down' ? -swing : swing;
      arm(10, 17 + bob + reach, true);
      arm(19, 17 + bob - reach, true);
      stamp(12, 16 + bob, '.bbbbbb. cbbbbbbc cbbbbbbc cbbbbbbc CcbbbbcC CcbbbbcC ccbbbbcc cccccccc CCCCCCCC');
      if (scout && face === 'up') stamp(13, 19 + bob, pack);
      if (face === 'down') {
        stamp(16, 18 + bob, 'c W c W c c', null);
        if (scout) stamp(13, 18 + bob, 'F....F G....G g....g G....G', null);
      }
    }
    if (scout) {
      stamp(4, 16 + bob, tail[wind]);
      stamp(12, 16 + bob, 'reerrooe reeeeoee ....rree', null);
    } else if (kind === 'picker') stamp(angled ? 9 : 8, 18 + bob, apples);
    else if (kind === 'sailor' && face !== 'up' && face !== 'back') stamp(angled ? 18 : 14, 17 + bob, angled ? 'ii .w' : 'ii.ii .www', null);
  }
  const head = (x, y, art, edge) => stamp(sitting ? x - 3 : x, y + (sitting ? 2 : bob), art, edge);
  drawHead(head, kind, face, frame === 6);

  for (let i = 0; i < pixels.length; ++i) {
    if (!pixels[i]) continue;
    const x = mirror ? 31 - i % 32 : i % 32;
    const k = 4 * (frame * 32 + x + (row * 32 + Math.floor(i / 32)) * image.width);
    const rgb = colors[pixels[i]];
    image.data[k] = rgb >>> 16;
    image.data[k + 1] = (rgb >>> 8) & 255;
    image.data[k + 2] = rgb & 255;
    image.data[k + 3] = 255;
  }
}

export function drawAvatarArt(image, color = AVATAR_COLORS[0]) {
  const look = costume(color);
  for (let row = 0; row < 10; ++row) for (let frame = 0; frame < 7; ++frame) {
    if (row >= 8 && frame > 0 && frame < 5) continue;
    drawPose(look, row, frame, image);
  }
}
// END AVATAR ART

function atlasFor(color = AVATAR_COLORS[0]) {
  if (atlases.has(color)) return atlases.get(color);
  const canvas = document.createElement('canvas');
  canvas.width = LIMITS.spriteWidth; canvas.height = LIMITS.spriteHeight;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);
  drawAvatarArt(image, color);
  ctx.putImageData(image, 0, 0);
  const atlas = new THREE.CanvasTexture(canvas);
  if (atlases.size >= 24) atlases.delete(atlases.keys().next().value);
  atlases.set(color, atlas);
  return atlas;
}

export function makeAvatarSheet(color = AVATAR_COLORS[0]) {
  return atlasFor(color).image;
}

// Imported PNGs sometimes leave an extra row of transparent pixels.
// Find the shared sole once, preserving any lift drawn into individual poses.
function uploadedPivot(image, size) {
  const { width, height } = image;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  // Extra action rows may contain effects below the soles. Only use walking
  // and idle frames to set the persistent pivot.
  const { data } = ctx.getImageData(0, 0, width, Math.min(height,8*size));
  let sole = -1;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] >= 51) sole = Math.max(sole, Math.floor(i / (width * 4)) % size);
  }
  return sole < 0 ? 2 / 32 : (size - 1 - sole) / size;
}

export function makeSprite(color, avatar, sheet) {
  const uploaded = Boolean(avatar?.sprite);
  const legacy = uploaded && avatar.version === 1;
  const texture = uploaded ? new THREE.TextureLoader().load(avatar.sprite, loaded => {
    sprite.center.y = uploadedPivot(loaded.image,avatar.frameHeight);
  }) : sheet ? new THREE.CanvasTexture(sheet) : atlasFor(color).clone();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  const rows=avatar?.rows??(sheet ? sheet.height/(sheet.width/7) : LIMITS.rows);
  texture.repeat.set(1/(avatar?.columns??LIMITS.columns),1/rows);
  texture.offset.set(0, 1 - texture.repeat.y);
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, alphaTest: .2, depthWrite: true, toneMapped: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(1.4);
  sprite.center.set(.5, sheet?.width===56*7 ? 3/56 : 2/32);
  // Reuse this frame's alpha and pivot, including uploaded artwork.
  const blue = new THREE.SpriteMaterial({
    map: texture, color: '#429dff', transparent: true, opacity: .88,
    alphaTest: .17, depthFunc: THREE.GreaterDepth, depthWrite: false, toneMapped: false
  });
  blue.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n diffuseColor.rgb = diffuse;');
  };
  const silhouette = new THREE.Sprite(blue);
  silhouette.center = sprite.center;
  silhouette.userData.silhouette = true;
  // Compare with the completed depth of the scene, including other avatars.
  silhouette.renderOrder = 3;
  sprite.add(silhouette);
  material.addEventListener('dispose', () => blue.dispose());
  sprite.userData.uploaded = uploaded;
  sprite.userData.legacy = legacy;
  sprite.userData.idleOffset = sprite.id * .71;
  return sprite;
}

export function animatePlayer(player, time, dt, yaw = 0) {
  const {sprite, moving} = player;
  if (moving) player.step += dt;
  const dir = screenDirection(player.dir ?? 'down',yaw);
  const map = sprite.material.map;
  const pose=sprite.userData.pose;
  if(pose){
    const {index,action,start}=pose;
    const tick=Math.floor(Math.max(0,performance.now()-start)*action.fps/1000);
    if(tick<action.frames*action.loops){
      map.offset.set((tick%action.frames)*map.repeat.x,1-(11+index)*map.repeat.y);
      return;
    }
    sprite.userData.pose=null;
  }
  let row = directions.indexOf(dir);
  const left = row === 1 || row === 4 || row === 6;
  const stride = Math.floor(player.step * 10) % walkCycle.length;
  let frame = 0;
  if (sprite.userData.legacy) {
    if (row >= 4) row = left ? 1 : 2;
    if (moving) frame = stride % 2 ? 0 : walkCycle[stride];
  } else {
    if (moving) frame = walkCycle[stride];
    else {
      const t = time + sprite.userData.idleOffset;
      frame = t % 4.7 < .13 ? 6 : t % 1.14 < .42 ? 5 : 0;
    }
  }
  map.offset.set(frame * map.repeat.x, 1 - (row + 1) * map.repeat.y);
}
