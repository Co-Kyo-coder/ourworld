import { t } from '../i18n.js';
import { el,button,row } from './hud.js';
import { renderArt } from './pixel-editor.js';

export function createGallery({scene,current,open,close,send,reports,album,workshop,harbor}){
  function artworkPreview(p,art=current()?.art[p.id]){
    if(!art&&!p.display)return null;
    const c=el('canvas',null,'artwork');
    if(art)renderArt(c,art.pixels);
    else if(p.display){
      const d=p.source?.rect??p.display,m=p.source??scene.map;
      const img=p.source?.image??scene.assets.get(m.background);
      c.width=d.w;c.height=d.h;
      c.getContext('2d').drawImage(img,d.x*img.width/m.width,d.y*img.height/m.height,d.w*img.width/m.width,d.h*img.height/m.height,0,0,d.w,d.h);
    }
    return c;
  }
  function show(p){
    const session=current(),art=session?.art[p.id];
    const body=open(art?.title||p.label);
    const c=artworkPreview(p,art);
    if(c)body.append(c);
    else body.append(el('p',t('这是一个空展位。')));
    const bar=row(button(t('我的画册'),album));
    if(session?.owner&&art)bar.append(button(t('取下作品'),()=>{send({type:'hang',point:p.id,art:null});close();}));
    if(art&&reports.enabled()&&!session.owner)bar.append(reports.control('举报展品',art.title,{kind:'art',target:p.id,pixels:art.pixels}));
    body.append(bar);
  }
  function hang(art){
    const session=current();
    const body=open(t('选择展位'));
    if(!session?.owner){
      body.append(el('p',t('在自己发布的地图里才能挂画。在工坊导入带画框的地图，发布后即可从画册挑选作品。')),
        row(button(t('前往工坊'),workshop),button(t('我的地图'),()=>harbor('mine'))));
      return;
    }
    const slots=scene.map.points.filter(p=>p.kind==='gallery');
    if(!slots.length)return body.append(el('p',t('这张地图尚未设置画框。请在地图中添加 gallery 展位。')));
    body.append(el('p',t('把《{title}》放在下列展位。所有使用这张地图的房间都会同步更新，原作仍保存在画册。',{title:art.title})));
    for(const p of slots){
      const old=session.art[p.id];
      body.append(button(p.label+'　·　'+(old?t('替换《{title}》',{title:old.title}):t('挂在这里')),()=>{
        if(send({type:'hang',point:p.id,art}))close();
      },'destination'));
    }
  }
  return {show,hang,artworkPreview};
}
