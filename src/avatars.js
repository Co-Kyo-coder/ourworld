import { screenDirection } from '../shared/protocol.js';
import * as THREE from 'three';
import { FRAME, COLUMNS, BASE_ROWS, actionsFor, defaultFps } from '../shared/avatar.js';
import { BUILTIN_ROWS, SOLE_PADDING } from './avatar-art.js';
import { builtInSheet, imageFor, sheetInfo } from './skins.js';
const defaults=defaultFps();

export function playerSprite({color, avatar}) {
  const texture = avatar ? new THREE.Texture() : new THREE.CanvasTexture(builtInSheet(color));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.repeat.set(1/COLUMNS, 1/(avatar?.rows ?? BUILTIN_ROWS));
  texture.offset.set(0, 1 - texture.repeat.y);
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, alphaTest: .2, depthWrite: true, toneMapped: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(1.4);
  sprite.center.set(.5, SOLE_PADDING / FRAME);
  function applySheet(image) {
    const atlas=sheetInfo(image);
    if(!atlas.idle.down)throw Error('No visible avatar frames');
    sprite.userData.atlas=atlas;
    sprite.center.y=(atlas.size-1-atlas.sole)/atlas.size;
    texture.repeat.y=atlas.size/image.height;
    const pose=atlas.idle.down;
    texture.offset.set(pose.frames[0]*texture.repeat.x,1-(pose.row+1)*texture.repeat.y);
    texture.image=image;
    texture.needsUpdate=true;
  }
  if(avatar)imageFor(avatar,color).then(applySheet).catch(()=>applySheet(builtInSheet(color)));
  else applySheet(texture.image);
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
  sprite.userData.idleOffset = sprite.id * .71;
  return sprite;
}

export function animatePlayer(player, time, dt, yaw = 0) {
  const {sprite, moving} = player;
  if (moving) player.step += dt;
  const dir = screenDirection(player.dir ?? 'down',yaw);
  const map = sprite.material.map;
  const {atlas,pose}=sprite.userData;
  if(!atlas)return;
  if(pose){
    const {index,action,start}=pose;
    const tick=Math.floor(Math.max(0,performance.now()-start)*action.fps/1000);
    const frames=atlas.actions[index],count=Math.min(frames?.length??0,action.frames);
    if(tick<count*action.loops){
      map.offset.set(frames[tick%count]*map.repeat.x,1-(BASE_ROWS+1+index)*map.repeat.y);
      return;
    }
    sprite.userData.pose=null;
  }
  const clip=atlas[moving?'walk':'idle'][dir];
  const {row,frames,kind}=clip;
  const fps=(player.avatar?.fps??defaults)[kind][clip.dir];
  const t=moving ? player.step : time+sprite.userData.idleOffset;
  const frame=frames[Math.floor(t*fps)%frames.length];
  map.offset.set(frame * map.repeat.x, 1 - (row + 1) * map.repeat.y);
}

export function posePlayer(player,index,elapsed=0){
  const action=player && actionsFor(player.avatar)[index];
  if(!action||elapsed>=1000*action.frames*action.loops/action.fps)return;
  player.sprite.userData.pose={index,action,start:performance.now()-elapsed};
}
