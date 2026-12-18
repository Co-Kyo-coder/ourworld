import { randomBytes } from 'node:crypto';
import { describeImage,digest,imageDecoder } from './skin-image.js';

const token=()=>randomBytes(32).toString('hex');
const url=png=>'data:image/png;base64,'+Buffer.from(png).toString('base64');
const conflict=()=>Object.assign(Error('皮肤已更新，请刷新后重试'),{status:409});

export function skinLibrary(db){
  if(!db)return {sharedSkins:()=>[],sharedSkin:()=>undefined};
  db.exec(`
    CREATE TABLE IF NOT EXISTS skin_images(
      id TEXT PRIMARY KEY, png BLOB NOT NULL, thumbnail BLOB, base TEXT NOT NULL, motion TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS skin_versions(
      variant TEXT PRIMARY KEY, base TEXT NOT NULL, owner TEXT NOT NULL, id TEXT NOT NULL,
      author TEXT NOT NULL, title TEXT NOT NULL, source TEXT);
    CREATE INDEX IF NOT EXISTS skin_roots ON skin_versions(base);
    CREATE INDEX IF NOT EXISTS session_owner ON sessions(owner,expires DESC);
  `);
  const image=db.prepare('SELECT base,motion FROM skin_images WHERE id=?');
  const putImage=db.prepare('INSERT INTO skin_images VALUES(?,?,?,?,?)');
  const version=db.prepare('SELECT * FROM skin_versions WHERE variant=?');
  const root=db.prepare('SELECT * FROM skin_versions WHERE base=? ORDER BY rowid LIMIT 1');
  const publish=db.prepare('INSERT INTO skin_versions VALUES(?,?,?,?,?,?,?)');
  const unshare=db.prepare('DELETE FROM shared_skins WHERE owner=? AND id=?');
  const nickname=db.prepare('SELECT name FROM nicknames WHERE owner=?');

  const decoder=imageDecoder();
  function describe(custom,legacy=false,prepared){
    const {sprite,...meta}=custom;
    const id=digest(sprite);
    let info=image.get(id);
    if(!info){
      const png=Buffer.from(sprite.slice(22),'base64');
      try{info=prepared??describeImage(png,meta);}
      catch{
        if(!legacy)throw Object.assign(Error('已保存的角色图无法解码'),{status:400});
        // An old, unreadable upload must remain exportable.
        info={base:id,motion:id,thumbnail:null};
      }
      putImage.run(id,png,info.thumbnail,info.base,info.motion);
    }
    const {base,motion}=info;
    const actions=meta.actions.map(({frames,fps,loops})=>[frames,fps,loops]);
    const variant=digest(JSON.stringify([base,motion,meta.fps,actions]));
    return {image:id,base,variant,data:JSON.stringify(meta)};
  }
  function claim(owner,id,row){
    const prior=version.get(row.variant);
    if(prior)return prior.owner===owner&&prior.id===id;
    const author=nickname.get(owner)?.name??'旅人';
    publish.run(row.variant,row.base,owner,id,author,row.name,row.source);
    return true;
  }

  // Preserve original private IDs, public tokens and appearance selections.
  // The first surviving listing of a version wins, in publication order.
  if(!db.prepare('PRAGMA table_info(skins)').all().some(c=>c.name==='image')){
    db.exec('BEGIN IMMEDIATE');
    try{
      db.exec(`ALTER TABLE skins ADD COLUMN image TEXT REFERENCES skin_images(id);
        ALTER TABLE skins ADD COLUMN base TEXT;
        ALTER TABLE skins ADD COLUMN variant TEXT;
        ALTER TABLE skins ADD COLUMN source TEXT;`);
      const update=db.prepare('UPDATE skins SET image=?,base=?,variant=?,data=? WHERE rowid=?');
      const next=db.prepare('SELECT rowid,data FROM skins WHERE rowid>? ORDER BY rowid LIMIT 1');
      for(let row=next.get(0);row;row=next.get(row.rowid)){
        const {image,base,variant,data}=describe(JSON.parse(row.data),true);
        update.run(image,base,variant,data,row.rowid);
      }
      const listed=db.prepare('SELECT s.owner,s.id,name,base,variant FROM shared_skins p JOIN skins s USING(owner,id) ORDER BY p.rowid').all();
      for(const row of listed){
        row.source=root.get(row.base)?.variant??null;
        if(!claim(row.owner,row.id,row))unshare.run(row.owner,row.id);
      }
      db.exec(`UPDATE skins SET source=(SELECT v.variant FROM skin_versions v WHERE v.base=skins.base ORDER BY v.rowid LIMIT 1)
        WHERE EXISTS(SELECT 1 FROM skin_versions v WHERE v.base=skins.base AND (v.owner<>skins.owner OR v.id<>skins.id) AND v.source IS NULL);`);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  db.exec(`CREATE INDEX IF NOT EXISTS owned_variant ON skins(owner,variant);
    CREATE INDEX IF NOT EXISTS owned_image ON skins(owner,image);`);
  const get=db.prepare('SELECT * FROM skins WHERE owner=? AND id=?');
  const png=db.prepare('SELECT png FROM skin_images WHERE id=?');
  const preview=db.prepare('SELECT thumbnail FROM skin_images WHERE id=?');
  const match=db.prepare('SELECT id FROM skins WHERE owner=? AND variant=? LIMIT 1');
  const sameVersion=db.prepare('SELECT id FROM skins WHERE owner=? AND image=? AND variant=? LIMIT 1');
  const sameImage=db.prepare('SELECT id FROM skins WHERE owner=? AND image=? ORDER BY rowid LIMIT 1');
  const put=db.prepare(`INSERT INTO skins(owner,id,name,frameWidth,actions,data,image,base,variant,source)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,id) DO UPDATE SET name=excluded.name,actions=excluded.actions,
    data=excluded.data,variant=excluded.variant,source=excluded.source`);
  const shared=db.prepare('SELECT token FROM shared_skins WHERE owner=? AND id=?');
  const share=db.prepare('INSERT INTO shared_skins(owner,id,token) VALUES(?,?,?)');
  const lookup=db.prepare('SELECT owner,id,image FROM shared_skins JOIN skins USING(owner,id) WHERE token=?');
  const original=db.prepare('SELECT token FROM shared_skins JOIN skins USING(owner,id) WHERE owner=? AND id=? AND variant=?');
  function setVisibility(owner,id,on,refresh=false){
    const row=get.get(owner,id);
    if(!row)return false;
    if(!on){unshare.run(owner,id);return true;}
    if(!claim(owner,id,row)){
      const v=version.get(row.variant);
      const target=original.get(v.owner,v.id,row.variant)?.token;
      throw Object.assign(Error('已有相同动作的作品，请修改动作后再公开'),{status:409,original:target});
    }
    if(refresh)unshare.run(owner,id);
    if(!shared.get(owner,id))share.run(owner,id,token());
    return true;
  }
  function saveSkin(owner,custom,ref,visibility,legacy=false,prepared){
    const row=describe(custom,legacy,prepared);
    const id=(ref?.image===row.image?ref.id:sameVersion.get(owner,row.image,row.variant)?.id)
      ??sameImage.get(owner,row.image)?.id??row.image;
    const old=get.get(owner,id);
    const changed=old?.data!==row.data;
    if(changed){
      const first=root.get(row.base);
      const parent=ref?.base===row.base?version.get(ref.variant):null;
      const source=old?.source??(parent&&(parent.owner!==owner||parent.id!==id)?parent.variant:null)??
        (first&&(first.owner!==owner||first.id!==id)?first.variant:null);
      put.run(owner,id,custom.name,custom.frameWidth,custom.actions.length,row.data,row.image,row.base,row.variant,source);
    }
    if(visibility||changed&&shared.get(owner,id))setVisibility(owner,id,visibility!=='private',changed);
    return get.get(owner,id);
  }
  function importSkin(owner,key){
    const from=lookup.get(key);
    if(!from||from.owner===owner)return false;
    const s=get.get(from.owner,from.id);
    if(match.get(owner,s.variant))return false;
    const id=get.get(owner,s.image)?token():s.image;
    put.run(owner,id,s.name,s.frameWidth,s.actions,s.data,s.image,s.base,s.variant,s.variant);
    return true;
  }
  function skin(owner,id){
    const row=id&&get.get(owner,id);
    return row?{...JSON.parse(row.data),sprite:url(png.get(row.image).png)}:null;
  }
  // Resolve names in the listing query without selecting either image blob
  // or exposing the account IDs used by the provenance records.
  const fields=`s.image,s.name,s.frameWidth,s.actions,v.author,first.author originalAuthor,
    parent.author parentAuthor,parent.title parentTitle,parent.variant<>s.variant derived`;
  const credits=`LEFT JOIN skin_versions v ON v.variant=s.variant
    LEFT JOIN skin_versions first ON first.rowid=(
      SELECT rowid FROM skin_versions WHERE base=s.base ORDER BY rowid LIMIT 1)
    LEFT JOIN skin_versions parent ON parent.variant=coalesce(s.source,
      CASE WHEN first.owner<>s.owner OR first.id<>s.id THEN first.variant END)`;
  function credit({originalAuthor,author,parentAuthor,parentTitle,derived,...card}){
    if(originalAuthor)card.originalAuthor=originalAuthor;
    if(author)card.author=author;
    if(parentAuthor){
      card.source={author:parentAuthor,name:parentTitle};
      card.derived=!!derived;
    }
    return card;
  }
  const mine=db.prepare(`SELECT s.id,${fields},
    CASE WHEN p.token IS NULL THEN 'private' ELSE 'public' END visibility
    FROM skins s LEFT JOIN shared_skins p USING(owner,id) ${credits} WHERE s.owner=? ORDER BY s.rowid DESC`);
  const catalog=`SELECT p.token id,p.owner,s.id skinId,${fields},
    EXISTS(SELECT 1 FROM skins mine WHERE mine.owner=? AND mine.variant=s.variant) imported
    FROM shared_skins p JOIN skins s USING(owner,id) ${credits}`;
  db.function('matches_name',(name,q)=>Number(name.toLowerCase().includes(q)));
  const all=db.prepare(catalog+' ORDER BY p.rowid DESC');
  const search=db.prepare(catalog+' WHERE matches_name(s.name,?) ORDER BY p.rowid DESC');
  const target=db.prepare(catalog+' WHERE p.token=? AND matches_name(s.name,?)');
  function sharedSkins(viewer,visible,query){
    const rows=query?.target?target.iterate(viewer??null,query.target,query.q):
      query?.q?search.iterate(viewer??null,query.q):all.iterate(viewer??null);
    const items=[];
    let skip=query?.offset??0;
    for(const row of rows){
      if(!visible(row.owner,row.skinId,row.image))continue;
      if(skip){skip--;continue;}
      items.push(credit(row));
      if(query&&items.length>query.limit)break;
    }
    return items;
  }
  return {skin,saveSkin,importSkin,
    prepareImage:(id,png,layout)=>image.get(id)?null:decoder.decode(id,png,layout),
    closeDecoder:decoder.close,
    imageUrl:id=>{const bytes=png.get(id)?.png;return bytes&&url(bytes);},
    shareSkin:setVisibility,sharedSkins,
    sharedSkin:key=>lookup.get(key),skinInfo:(owner,id)=>id?get.get(owner,id):null,
    thumbnail:id=>preview.get(id)?.thumbnail,
    skinRef(owner,id,revision){
      const row=get.get(owner,id);
      if(!row||digest(row.data)!==revision)throw conflict();
      return row;
    },
    skins:owner=>mine.all(owner).map(credit)};
}
