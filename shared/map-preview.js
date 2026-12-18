import { mapImages } from './owmap.js';
import { buildLayout } from './stitch.js';

// A self-contained HTML file, with the same renderer for the starter project
// and all CLI previews. Escape all map data, including the JSON script block.
export function preview(root,files,warnings,script) {
  const layout=buildLayout(root);
  const floors=layout?[...layout.values()]:[{...root,parts:[{map:root,x:0,y:0}],gates:[]}];
  const w=Math.max(...floors.map(f=>f.width)),h=Math.max(...floors.map(f=>f.height));
  const text=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const join=(items,fn)=>items.map(fn).join('\n');
  const images=mapImages(root);
  const polygon=pts=>'<polygon points="'+pts.join(' ')+'"/>';
  const ratio=Math.max(1,w/1200);
  const label=(p,title)=>`<circle cx="${p.x}" cy="${p.y}" r="${5*ratio}"/>
    <text x="${p.x}" y="${p.y-12*ratio}" text-anchor="middle">${text(title)}</text>`;
  return `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>OurWorld · ${text(root.name)}</title>
    <style>
    body{background:#101f2a;color:#f7e2c2;text-align:center;font:15px system-ui;margin:0}
    header{padding:14px;display:flex;flex-wrap:wrap;gap:20px;justify-content:center}
    svg{width:98vw;max-height:88vh;cursor:crosshair}
    text{font:bold ${15*ratio}px system-ui;paint-order:stroke;stroke:#0e1820;stroke-width:${4*ratio};fill:#fff}
    output{min-width:120px;font:16px monospace}
    [hidden]{display:none!important}
    #advice{padding:10px;background:#483624;color:#ffde99}
    </style>
    ${warnings.length?'<div id="advice">'+warnings.map(text).join('<br>')+'</div>':''}
    <header><b>${text(root.name)} · ${w} × ${h}</b>
    ${floors.length>1?'<select aria-label="楼层">'+join(floors,f=>'<option>'+text(f.parts[0].map.name)+'</option>')+'</select>':''}
    <label><input type="checkbox" checked data-group="paths"> 通行与障碍</label>
    <label><input type="checkbox" checked data-group="sites"> 互动与展示</label>
    <label><input type="checkbox" data-group="lighting"> 灯光与特效</label>
    <output>移动指针取坐标</output></header>
    <svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>${join(images,(name,i)=>`<image id="img${i}" width="1" height="1" preserveAspectRatio="none" href="data:image/png;base64,${Buffer.from(files[name]).toString('base64')}"/>`)}</defs>
    ${join(floors,(floor,index)=>`<g class="floor" style="display:${index?'none':'inline'}">
    ${join(floor.parts,({map,x,y})=>`<use href="#img${images.indexOf(map.background)}" transform="translate(${x} ${y}) scale(${map.width} ${map.height})"/>`)}
    ${join(floor.parts,({map,x,y},part)=>`<g transform="translate(${x} ${y})">
    ${join(map.layers,(l,i)=>{
      const mask='mask-'+index+'-'+part+'-'+i;
      return `${l.clip?'<clipPath id="'+mask+'">'+polygon(l.clip)+'</clipPath>':''}
      <g clip-path="${l.clip?'url(#'+mask+')':'none'}"><use href="#img${images.indexOf(l.src)}" transform="translate(${l.x} ${l.y}) scale(${l.w} ${l.h})" opacity="${l.opacity??1}"/></g>`;
    })}
    <g class="paths" stroke-width="2">
      <g fill="#56dfae" fill-opacity=".26" stroke="#8dffdb">${join(map.walk,polygon)}</g>
      <g fill="#df4256" fill-opacity=".6" stroke="#ffb9bb">${join(map.blocks,polygon)}</g>
    </g>
    <g class="sites" fill="#ffdf8b">
    ${join(map.points,p=>`<circle cx="${p.x}" cy="${p.y}" r="${p.r}" stroke="#ffdf8b" stroke-dasharray="6 4" stroke-width="2" fill-opacity=".12"/>`)}
    ${join(map.points.filter(p=>p.display),({display:d})=>`<rect x="${d.x}" y="${d.y}" width="${d.w}" height="${d.h}" stroke="#faf4fc" stroke-width="3" fill="none"/>`)}
    ${join(map.points,p=>label(p,p.label))}
    ${map===root?label(map.spawn,'出生点'):''}</g>
    <g class="lighting" style="display:none">
    ${join(map.lights,l=>`<circle cx="${l.x}" cy="${l.y}" r="${l.r}" stroke="${l.color}" fill="${l.color}" fill-opacity=".3"/>`)}
    ${join(map.effects,e=>`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" stroke="#adcaff" fill="#699bff" fill-opacity=".25"/>${label({x:e.x+e.w/2,y:e.y+e.h/2},e.kind)}`)}
    </g></g>`)}
    <g class="sites" fill="#a5ebff">
    ${join(floor.gates,({rect:r,label:name})=>`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" stroke="#a5ebff" fill-opacity=".35"/>${label(r,'↕ '+name)}`)}
    </g></g>`)}
    </svg>
    <script>
    const svg=document.querySelector('svg');
    svg.onpointermove=e=>{
      const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      document.querySelector('output').textContent='['+Math.round(p.x)+', '+Math.round(p.y)+']';
    };
    const select=document.querySelector('select');
    if(select)select.onchange=()=>svg.querySelectorAll('.floor').forEach((group,i)=>{
      group.style.display=i===select.selectedIndex?'':'none';
    });
    document.querySelectorAll('input').forEach(b=>b.onchange=()=>{
      svg.querySelectorAll('.'+b.dataset.group).forEach(group=>group.style.display=b.checked?'':'none');
    });
    </script>
    ${script?'<script type="application/json" id="model">'+JSON.stringify(root).replaceAll('<','\\u003c')+'</script><script>'+script.replace(/<\/script/gi,'<\\/script')+'</script>':''}
    </html>`;
}
