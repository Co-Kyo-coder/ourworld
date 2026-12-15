// Frozen defaults for already published v1 files which only named a layout.
// New archives include their own scene. Keep these independent of installed
// rooms, which operators may replace or remove without touching legacy maps.
const layouts={"terrace":{"parts":["peaks","cliffs","terraces","garden","arch","lanterns"],
  "frames":"stand","camera":{"yaw":7.162,"pitch":20.741,"centerX":0,"followX":0.88,"overview":[0,-1.6,25,39]},
  "slopes":[{"axis":"y","from":478,"to":286,"rise":2.3,"area":[0,0,515,335]},{"axis":"y","from":478,"to":286,"rise":2.3,"area":[515,0,760,478]},{"axis":"y","from":260,"to":185,"rise":1.15,"area":[0,0,760,260]},{"axis":"x","from":1240,"to":1640,"rise":0.73,"arch":true,"area":[1240,0,1672,560]},{"axis":"x","from":1180,"to":1298,"rise":-0.54,"area":[1130,680,1672,941]},{"axis":"y","from":800,"to":920,"rise":-0.82,"area":[0,800,700,941]}],
  "markers":[{"kind":"portal","anchor":[-5.08,3.56,-3.33],
  "box":[[-6.68,0,-4],[-3.52,2.94,-3.35]]},{"kind":"boat","anchor":[8.25,1,3.25],
  "box":[[6.85,-0.68,3.76],[10.9,0.62,5.05]]}],
  "lights":[[-0.25,2,-1.42,8],[3.8,2,-1.44,8],[-5.25,1.46,-3.02,9],[-2.41,2,-3.99,7],[-1.57,1.25,3.3,6],[6.17,1.5,1.96,9],[-6.5,1.42,0.65,5],[-5.8,4,-5.8,11]],
  "environment":{"water":"teal","falls":[6.65,2.93,-9.54],
  "motes":true}},
  "lamplight":{"parts":["quay","shopfronts","firs","streetFurniture","towers","skyline"],
  "frames":"easel","camera":{"fov":28,"lockYaw":true,"pitch":13,"distance":19.45,"centerX":15,"followX":0.9,"leadLimit":0.55,"lift":1.39,"followZ":0.89,"zOffset":-0.48,"overview":[15,0,36,104],
  "transition":{"from":747.4,"to":950.2,"pitch":42,"distance":21.25,"lift":0.93,"zOffset":0.51}},
  "slopes":[{"axis":"y","from":464,"to":308,"rise":1.5},{"axis":"y","from":776,"to":880,"rise":-0.6}],
  "outfit":"winter","actorScale":1.11,"hints":["board","boat","portal"],
  "markers":[{"kind":"boat","anchor":[34,1.68,7.36],
  "box":[[30,-0.85,7.7],[38,1.37,9.8]]}],
  "lights":[[33.6,0.77,7.87,6],[8.51,3.3,-8.11,7],[26.51,3.25,-8.1,7]],
  "environment":{"sky":"#263e5b","fog":"#55759b","fogRange":[1.3,17],
  "sun":"#9dc2ff","sunAt":[6,20,9],
  "sunTarget":[15,0,-1],
  "shadowSize":28,"sunPower":1.12,"ambient":0.81,"halo":3.1,"lens":"crisp","water":"cool","snow":true,"smoke":[[33.15,2.17,8.68],[-6.38,10.02,-5.54],[31.92,7.74,-5.65],[14.24,10.02,-5.52],[19.08,7.74,-5.62],[23.72,10.02,-5.64]],
  "mist":[[8.5,1.28,-5],[26.5,1.28,-5],[-5,-0.72,4],[4,-0.72,4],[13,-0.72,4],[22,-0.72,4],[31,-0.72,4],[39,-0.72,4]]}},
  "atelier":{"parts":["peaks","interior","pendants"],
  "frames":"wall","camera":{"yaw":7.162,"pitch":24.35,"distance":15.75,"centerX":0,"followX":0.88,"lift":0.95,"overview":[0,-1.6,25,39]},
  "slopes":[{"axis":"y","from":805,"to":901,"rise":-0.6}],
  "lights":[[-2.24,3,-3.21,7],[0.45,3,-3.21,8],[3.1,3,-3.21,7],[-6,1.9,-1.35,12],[5,2,2.2,8],[0.5,3,1,12]],
  "environment":{"water":"teal","motes":true}}};

export function legacyScene({layout,sites}){
  return {...layouts[layout],sites};
}
