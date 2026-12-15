import { readFile } from 'node:fs/promises';
import { packMap, unpackMap } from '../shared/owmap.js';
import { test, expect } from '@playwright/test';

// Software rendering can slow both scene compilation and frame-based walking.
const sceneWait = process.env.OURWORLD_SOFTWARE_GL ? { timeout: 25000 } : {};
const online = page => expect(page.locator('#app[data-online="true"]')).toBeAttached(sceneWait);

async function roomTab(page){
  await page.locator('#navigate').click();
  await page.getByRole('button',{name:'房间与地图'}).click();
}

async function previewMap(page,file){
  await page.locator('#body input[type=file]').setInputFiles(file);
  await page.getByRole('button',{name:'试走并编辑入口'}).click();
}

async function openHarbor(page){
  await page.locator('#navigate').click();
  await page.locator('.nav-points [data-kind="boat"],.nav-points [data-kind="travel"]').first().click();
  await expect(page.locator('#title')).toContainText('渡口',sceneWait);
  await expect(page.locator('#body .destination').first()).toBeVisible();
}

async function createFromMap(page,name,visibility='public'){
  await page.locator('[data-filter=maps]').click();
  await page.locator('.destination').filter({hasText:name}).first().click();
  await page.getByLabel('房间可见性').selectOption(visibility);
  await page.getByRole('button',{name:'创建并进入'}).click();
  await expect(page.locator('#mapName')).toHaveText(name,sceneWait);
  await online(page);
}

async function publish(page,map='public',room='public'){
  const original=page.url();
  await page.locator('#publish').click();
  await page.getByLabel('地图可见性').selectOption(map);
  await page.getByLabel('房间可见性').selectOption(room);
  await page.getByRole('button',{name:'发布并进入'}).click();
  await expect(page).not.toHaveURL(original,sceneWait);
  await online(page);
}

test('右下角表情面板不抢焦点、不暂停移动、可按 B 或点击场景收起',async({page},info)=>{
  await enter(page);
  const panel=page.locator('#posePanel');
  const player=page.locator('.mine');
  const focused=()=>page.evaluate(()=>document.activeElement.tagName);
  const before=await focused();
  await page.locator('#emote').click();
  await expect(panel).toBeVisible();
  await expect(page.locator('#dialog')).toBeHidden();
  expect(await focused()).toBe(before);
  const box=await panel.boundingBox();
  expect(box.x).toBeGreaterThan(page.viewportSize().width/2);
  expect(box.y).toBeGreaterThan(page.viewportSize().height/2);
  const x=(await player.boundingBox()).x;
  await page.keyboard.down('d');
  try{await expect.poll(async()=>(await player.boundingBox()).x).toBeGreaterThan(x+10);}
  finally{await page.keyboard.up('d');}
  await expect(panel).toBeVisible();
  await page.screenshot({path:info.outputPath('hud-emotes.png')});
  await page.keyboard.press('b');
  await expect(panel).toBeHidden();
  await page.keyboard.press('b');
  await page.locator('#world').click({position:{x:750,y:650}});
  await expect(panel).toBeHidden();
});

test('像素工具栏、头像改名、复制当前房间号与本图导航',async({page},info)=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
  });
  await enter(page);
  await expect(page.locator('#tools button')).toHaveText(['画册','工坊','导航','好友']);
  await expect(page.locator('#tools .pixel-icon')).toHaveCount(4);
  await expect(page.locator('#friends')).toBeDisabled();
  await expect(page.locator('#more,#travel')).toHaveCount(0);
  await expect(page.locator('#copyRoom')).toContainText('点击复制');
  const first=new URL(page.url()).searchParams.get('city');
  expect(first).toMatch(/^\d{9}$/);
  await expect(page.locator('#roomNumber')).toHaveText(first);
  await page.screenshot({path:info.outputPath('hud-desktop.png')});
  await page.locator('#navigate').click();
  await expect(page.locator('#title')).toHaveText('导航');
  await expect(page.locator('.nav-points button')).toHaveText(await page.locator('#pins .pin').evaluateAll(pins=>pins.map(p=>p.getAttribute('aria-label'))));
  await page.screenshot({path:info.outputPath('hud-navigation.png')});
  await page.locator('#close').click();
  await page.locator('#profile').click();
  const name=page.getByRole('textbox',{name:'昵称'});
  await name.fill('纸鸢');
  await page.getByRole('button',{name:'保存角色'}).click();
  await page.locator('#profile').click();
  await expect(name).toHaveValue('纸鸢');
  await page.locator('#close').click();
  for(const width of [390,375,320]){
    await page.setViewportSize({width,height:844});
    for(const [left,right] of [['#plaque','#tools'],['#chat','#actions']]){
      const a=await page.locator(left).boundingBox(),b=await page.locator(right).boundingBox();
      expect(a.x+a.width).toBeLessThanOrEqual(b.x);
      expect(b.x+b.width).toBeLessThanOrEqual(width);
    }
    if(width===390)await page.screenshot({path:info.outputPath('hud-phone.png')});
  }
  await page.locator('#copyRoom').click();
  await expect(page.locator('#notice')).toHaveText('已复制房间号');
  expect(await page.evaluate(()=>window.copied)).toBe(first);
  await page.locator('#navigate').click();
  await page.locator('.nav-points [data-kind="portal"]').first().click();
  await expect(page.locator('#mapName')).toHaveText('听雨画室',sceneWait);
  await online(page);
  const second=new URL(page.url()).searchParams.get('city');
  expect(second).not.toBe(first);
  await page.locator('#copyRoom').click();
  expect(await page.evaluate(()=>window.copied)).toBe(second);
  await page.evaluate(()=>{
    navigator.clipboard.writeText=async()=>{throw Error('denied');};
    document.execCommand=()=>false;
  });
  await page.locator('#copyRoom').click();
  await expect(page.locator('#body input[readonly]')).toHaveValue(second);
});

test('窄屏像素页面可读，房间号输入与加入按钮并排，窗口内部滚动',async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await enter(page,'/?city=lantern&flat=1');
  const dialog=page.locator('#dialog');
  const checkPanel=async()=>{
    await expect(dialog).toBeVisible();
    const overflow=await dialog.evaluate(async root=>{
      await document.fonts.ready;
      const nodes=[root,...root.querySelectorAll('#body,button,.ink-row')];
      return nodes.filter(node=>node.clientWidth&&node.scrollWidth>node.clientWidth+2).map(node=>node.textContent);
    });
    expect(overflow).toEqual([]);
    await expect(page.locator('#close')).toBeInViewport();
  };
  await page.locator('#workshop').click();
  await checkPanel();
  await page.getByRole('button',{name:'提交词集'}).click();
  await checkPanel();
  await page.locator('#close').click();
  await roomTab(page);
  await expect(page.locator('.destination').first()).toBeVisible();
  await page.getByLabel('房间号',{exact:true}).fill('123456789012345678');
  await checkPanel();
  await page.locator('#close').click();
  for(const id of ['profile','navigate','album','free','game']){
    await page.locator('#'+id).click();
    if(id==='game')await expect(page.locator('.ink-modes')).toBeVisible();
    await checkPanel();
    await page.locator('#close').click();
  }
});

test('立体镜头旋转产生视差，回正后可点选门内空间，平面视图仍可用', async ({page},info)=>{
  await enter(page);
  const gate=page.locator('#pins .portal');
  const x=async locator=>(await locator.boundingBox()).x;
  const start=await x(gate);
  const player=await x(page.locator('.mine'));
  await page.keyboard.press('q');
  await expect.poll(()=>x(gate)).toBeLessThan(start-50);
  expect(Math.abs(await x(page.locator('.mine'))-player)).toBeLessThan(36);
  await page.keyboard.press('r');
  await expect.poll(async()=>Math.abs(await x(gate)-start)).toBeLessThan(3);
  const b=await gate.boundingBox();
  await expect(gate).toHaveText('');
  await expect(gate).toHaveAccessibleName('听雨画室');
  await page.mouse.click(b.x+b.width/2,b.y+b.height+14);
  await expect(page.locator('#mapName')).toHaveText('听雨画室');
  await page.screenshot({path:info.outputPath('studio.png')});
  await enter(page,'/?city=lantern&flat=1');
  await page.screenshot({path:info.outputPath('board-flat.png')});
  await expect(page.locator('#walkHint')).not.toContainText('转镜头');
  await expect(page).toHaveURL(/flat=1/);
});

test('行走、月洞门、渡口、地图发布与访客赏画', async ({page,browser}) => {
  test.skip(!process.env.OURWORLD_ISOLATED, '仅在不持久化的测试服务器发布样板');
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  await enter(page);
  await expect(page.locator('#mapName')).toHaveText('千灯山城');
  const person=page.locator('.mine');
  const start=(await person.boundingBox()).x;
  await page.keyboard.down('d');
  await expect.poll(async()=>(await person.boundingBox()).x).toBeGreaterThan(start+16);
  await page.keyboard.up('d');
  await page.locator('#pins .portal').click();
  await expect(page.locator('#mapName')).toHaveText('听雨画室');
  await page.keyboard.press('f');
  await expect(page.locator('#mapName')).toHaveText('千灯山城');
  await page.locator('#place').click();
  await page.getByRole('button',{name:'乘船远行',exact:true}).last().click();
  await expect(page.locator('#title')).toContainText('渡口',sceneWait);
  await expect(page.locator('#body .destination').first()).toBeVisible();
  await page.locator('#close').click();
  await page.locator('#profile').click();
  await page.locator('#body input[type=file]').setInputFiles('public/templates/avatar-sprite.png');
  await expect(page.locator('.styles button')).toHaveCount(7);
  await page.getByRole('button',{name:'保存角色'}).click();
  await page.locator('#workshop').click();
  const map=JSON.parse(await readFile('public/city/studio/map.json','utf8'));
  map.name='旅人展厅';
  const path={name:'gallery.owmap',mimeType:'application/octet-stream',
    buffer:Buffer.from(packMap(map,{[map.background]:await readFile('public/city/studio/'+map.background)}))};
  await previewMap(page,path);
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('#copyRoom')).toBeHidden();
  await page.locator('#exit').click();
  await online(page);
  await expect(page.locator('#mapName')).toHaveText('千灯山城');
  await page.locator('#workshop').click();
  await previewMap(page,path);
  await publish(page);
  await expect(page.locator('#presence')).toContainText('我的地图');
  await page.locator('#free').click();
  await canvas(page).click();
  await page.getByRole('textbox',{name:'作品名称'}).fill('雨后');
  await page.locator('[data-save]').click();
  await page.locator('[data-album]').click();
  await page.locator('[data-hang]').click();
  await page.locator('#body .destination').first().click();
  await expect(page.locator('#notice')).toContainText('已展出');
  const guest=await browser.newPage();
  try{
    await enter(guest);
    await openHarbor(guest);
    await guest.locator('.destination').filter({hasText:'旅人展厅'}).first().click();
    await expect(guest).toHaveURL(page.url());
    await online(guest);
    await guest.locator('#place').click();
    await guest.locator('.grid button').filter({hasText:'猫在窗边'}).click();
    await expect(guest.locator('#title')).toHaveText('雨后',sceneWait);
    await expect(guest.getByText('取下作品')).toHaveCount(0);
    await guest.locator('#close').click();
    await guest.locator('#chat').click();
    await guest.locator('#say').fill('你好山城');
    await guest.locator('#say').press('Enter');
    await expect(page.locator('#messages')).toContainText('你好山城');
    await page.reload();
    await online(page);
    await expect(page.locator('#presence')).toContainText('我的地图');
  } finally { await guest.close(); }
  expect(errors).toEqual([]);
});
const canvas = page => page.locator('.ink-paper canvas');
const image = locator => locator.evaluate(c => c.toDataURL());

async function enter(page, url = '/?city=lantern') {
  await page.goto(url);
  await online(page);
}

async function say(page,text){
  if(!await page.locator('#chatPanel').isVisible())await page.locator('#chat').click();
  await page.locator('#say').fill(text);
  await page.locator('#say').press('Enter');
  await expect(page.locator('#messages p').last().locator('span')).toHaveText(text);
  await expect(page.locator('.mine .chat-bubble')).toHaveText(text);
}

test('聊天气泡跟随发言人，支持多人对话、替换、超时和离开房间',async({page,browser},info)=>{
  await enter(page);
  const guest=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  try{
    await enter(guest,'/?city=lantern&flat=1');
    const other=page.locator('.nameplate:not(.mine) .chat-bubble');
    const mine=page.locator('.mine .chat-bubble');
    await expect(page.locator('.nameplate')).toHaveCount(2);
    await say(guest,'一起去看雪吗？');
    await expect(other).toBeVisible();
    await expect(other).toHaveText('一起去看雪吗？');
    await expect(page.locator('#chat')).toHaveClass(/unread/);
    const phone=guest.locator('.mine .chat-bubble');
    await expect(phone).toHaveCSS('opacity','1');
    const first=await phone.boundingBox();
    expect(first.y+first.height+6).toBeLessThan((await guest.locator('#chatPanel').boundingBox()).y);
    await guest.screenshot({path:info.outputPath('chat-input.png')});
    await guest.locator('#closeChat').click();
    await say(page,'好呀，我们在渡口见！');
    await expect(guest.locator('.chat-bubble')).toHaveCount(2);
    await expect(page.locator('#messages p')).toHaveCount(2);
    await expect.poll(async()=>{
      const a=await other.boundingBox(),b=await mine.boundingBox();
      return a&&b&&(a.y+a.height<=b.y||b.y+b.height<=a.y||a.x+a.width<=b.x||b.x+b.width<=a.x);
    }).toBe(true);
    await expect(mine).toHaveCSS('opacity','1');
    await page.screenshot({path:info.outputPath('chat.png')});
    await guest.screenshot({path:info.outputPath('chat-mobile.png')});
    await page.locator('#closeChat').click();
    await say(guest,'出发啦！');
    await expect(other).toHaveText('出发啦！');
    await guest.locator('#closeChat').click();
    const x=(await other.boundingBox()).x;
    await guest.keyboard.down('d');
    try{await expect.poll(async()=>(await other.boundingBox())?.x).toBeGreaterThan(x+15);}
    finally{await guest.keyboard.up('d');}
    await expect(page.locator('.chat-bubble')).toHaveCount(0,{timeout:12000});
    await expect(page.locator('#messages p')).toHaveCount(3);
    const long='<b>你好</b>'+'晴'.repeat(186);
    await say(guest,long);
    await expect(other).toHaveText(long);
    await expect(other.locator('b')).toHaveCount(0);
    const rect=await guest.locator('.mine .chat-bubble').boundingBox();
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x+rect.width).toBeLessThanOrEqual(390);
    expect(rect.height).toBeLessThan(120);
    await guest.close();
    await expect(other).toHaveCount(0);
    await expect(page.locator('#messages p').last()).toContainText(long);
  }finally{if(!guest.isClosed())await guest.close();}
});

test('雾灯镇沿街锁定方向，按键和横拖不偏转，仍可调整和重置俯角', async ({page},info)=>{
  await enter(page,'/?city=lamplight');
  await expect(page.locator('#pins .seat, #pins .paint')).toHaveCount(0);
  await expect(page.locator('#walkHint')).not.toContainText('Q / E');
  const pin=page.locator('#pins .board');
  await expect(pin).toHaveAccessibleName('你画我猜');
  await expect(pin).toBeVisible();
  await page.screenshot({path:info.outputPath("winter.png")});
  const start=await pin.boundingBox();
  const unchanged=async()=>{
    // Wait for the camera and pin projection to update before checking a no-op.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    expect(await pin.boundingBox()).toEqual(start);
  };
  for(const key of ['q','e']){
    await page.keyboard.press(key);
    await unchanged();
  }
  await page.mouse.move(700,500);
  await page.mouse.down({button:'right'});
  await page.mouse.move(800,500);
  await unchanged();
  await page.mouse.move(800,540);
  await page.mouse.up({button:'right'});
  await expect.poll(async()=>(await pin.boundingBox()).y).toBeLessThan(start.y-15);
  await page.keyboard.press('r');
  await expect.poll(()=>pin.boundingBox()).toEqual(start);
  await page.locator('#place').click();
  await expect(page.locator('#body')).not.toContainText(/左转|右转/);
  await expect(page.locator('#body .grid')).not.toContainText(/写生|猜画/);
  await expect(page.locator('#body .grid').getByRole('button',{name:'你画我猜',exact:true})).toHaveCount(1);
});

test('原创小院和官方地图使用同一场景包入口，支持预览、发布和访客乘船',async({page,browser})=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅在不持久化的测试服务器发布样板');
  const packages=[],errors=[];
  page.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(path.startsWith('/api/city/maps/'))packages.push(path);
  });
  page.on('pageerror',e=>errors.push(e.message));
  await enter(page);
  await page.locator('#workshop').click();
  await previewMap(page,'docs/creator-kit/Courtyard.owmap');
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('#mapName')).toHaveText('明亮小院');
  await expect(page.locator('#pins .paint')).toHaveCount(0);
  await expect(page.locator('#pins .board')).toHaveAccessibleName('你画我猜');
  await page.getByRole('button',{name:'涂鸦',exact:true}).click();
  await expect(canvas(page)).toBeVisible();
  await page.locator('#close').click();
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('#walkHint')).not.toContainText('Q / E');
  await publish(page);
  const id=new URL(page.url()).searchParams.get('city');
  await expect(page.locator('#roomNumber')).toHaveText(id);
  expect(packages).toEqual(['/api/city/maps/lantern',expect.stringMatching(/^\/api\/city\/maps\/ow-/)]);
  const guest=await browser.newPage();
  try{
    guest.on('pageerror',e=>errors.push(e.message));
    await enter(guest,'/?city=lamplight');
    await openHarbor(guest);
    await guest.locator('.destination').filter({hasText:'明亮小院'}).first().click();
    await expect(guest).toHaveURL(page.url());
    await online(guest);
    await expect(guest.locator('#interact')).toContainText('去渡口');
    await expect(guest.locator('#mapName')).toHaveText('明亮小院');
    await expect(page.locator('#presence')).toContainText('2 / 20');
    await guest.locator('#place').click();
    await guest.getByRole('button',{name:'小帆船',exact:true}).last().click();
    await expect(guest.locator('#title')).toContainText('小帆船');
  }finally{await guest.close();}
  expect(errors).toEqual([]);
});

test('同一玩家在两个房间之间实时同步换装与动作设置',async({page,context})=>{
  test.setTimeout(85000);
  await enter(page,'/?city=studio&flat=1');
  const other=await context.newPage();
  await enter(other,'/?city=lamplight&flat=1');
  const mine=other.locator('.mine');
  await expect(mine).toHaveText(await page.locator('.mine').textContent());
  await page.locator('#profile').click();
  await page.getByRole('button',{name:'经典',exact:true}).click();
  await page.getByRole('button',{name:'经典旅人 2',exact:true}).click();
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(mine).toHaveAttribute('data-skin','classic');
  await expect.poll(()=>image(other.locator('#profile canvas'))).toBe(await image(page.locator('#profile canvas')));
  for(const name of ['你好','大家好']){
    await other.locator('#emote').click();
    await expect(other.locator('#posePanel')).toBeVisible();
    await page.locator('#profile').click();
    await page.locator('.action-editor summary').click();
    await page.getByLabel('动作名称').fill(name);
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(mine).toHaveAttribute('data-skin','custom');
    await expect(other.locator('[data-pose="0"]')).toHaveAccessibleName(name);
    await other.keyboard.press('1');
    await expect(other.locator('#posePanel')).toBeHidden();
    await expect(mine).toHaveAttribute('data-action',name);
    await expect(mine).not.toHaveAttribute('data-action',name);
  }
  await page.locator('#profile').click();
  await page.getByRole('button',{name:'冬装',exact:true}).click();
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect.poll(()=>image(other.locator('#profile canvas'))).toBe(await image(page.locator('#profile canvas')));
});

test('皮肤跨地图一致，自定义动作随皮肤保存、同房播放并在移动时中断',async({page,browser})=>{
  test.setTimeout(95000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await enter(page);
  const portrait=()=>image(page.locator('#profile canvas'));
  const winter=await portrait();
  await openHarbor(page);
  await createFromMap(page,'雾灯镇');
  await expect(page.locator('#mapName')).toHaveText('雾灯镇');
  await expect.poll(portrait).toBe(winter);
  await page.locator('#profile').click();
  await page.getByRole('button',{name:'经典',exact:true}).click();
  await page.getByRole('button',{name:'经典旅人 3',exact:true}).click();
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(page.locator('.mine')).toHaveAttribute('data-skin','classic');
  const classic=await portrait();
  expect(classic).not.toBe(winter);
  await enter(page,'/?city=studio');
  await expect.poll(portrait).toBe(classic);
  await page.keyboard.press('b');
  await page.getByRole('button',{name:'编辑我的动作'}).click();
  const strip=await page.evaluate(async()=>{
    const img=new Image();img.src='/templates/avatar-actions.png';await img.decode();
    const c=document.createElement('canvas');c.width=96;c.height=32;
    c.getContext('2d').drawImage(img,0,-12*32);
    return c.toDataURL().split(',')[1];
  });
  const add=page.locator('.action-editor input[type=file]');
  await add.setInputFiles({name:'心意.png',mimeType:'image/png',buffer:Buffer.from(strip,'base64')});
  const caption=page.getByLabel('动作名称');
  await expect(caption).toHaveValue('心意');
  await caption.fill('送你一颗心');
  await page.getByLabel('每秒帧数').selectOption('2');
  await page.getByLabel('重复次数').selectOption('4');
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ow-avatar')).actions[3]))
    .toEqual({name:'送你一颗心',frames:3,fps:2,loops:4});
  await enter(page,'/?city=lamplight');
  await expect.poll(portrait).toBe(classic);
  const guest=await browser.newPage({viewport:{width:900,height:640}});
  try{
    guest.on('pageerror',e=>errors.push(e.message));
    await enter(guest,'/?city=lamplight&flat=1');
    const remote=guest.locator('.nameplate:not(.mine)');
    await expect(remote).toHaveAttribute('data-skin','custom');
    await page.locator('#emote').click();
    await page.getByRole('button',{name:'送你一颗心',exact:true}).click();
    await expect(remote).toHaveAttribute('data-action','送你一颗心');
    await expect(page.locator('.mine')).toHaveAttribute('data-action','送你一颗心');
    await page.keyboard.down('d');
    await expect(remote).not.toHaveAttribute('data-action','送你一颗心');
    await page.keyboard.up('d');
    await page.locator('#emote').click();
    await page.getByRole('button',{name:'编辑我的动作'}).click();
    await expect(add).toBeAttached();
  }finally{await guest.close();}
  expect(errors).toEqual([]);
});

test('乘船去雾灯镇，画册举画可由同房玩家点开，返航后清除',async({page,browser},info)=>{
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await enter(page);
  await openHarbor(page);
  await createFromMap(page,'雾灯镇');
  await expect(page).toHaveURL(/city=\d{9}/);
  await online(page);
  await expect(page.locator('#mapName')).toHaveText('雾灯镇');
  await expect(page.locator('#interact')).toContainText('蒸汽渡口');
  await page.screenshot({path:info.outputPath('ferry.png')});
  await page.locator('#free').click();
  await canvas(page).click();
  await page.getByRole('textbox',{name:'作品名称'}).fill('雪落');
  await page.locator('[data-save]').click();
  await page.locator('[data-album]').click();
  const guest=await browser.newPage({viewport:{width:1024,height:720}});
  try{
    await enter(guest);
    await openHarbor(guest);
    await guest.locator('.destination').filter({hasText:'雾灯镇'}).click();
    await expect(guest).toHaveURL(page.url());
    await online(guest);
    await page.locator('[data-hold]').click();
    await expect(page.locator('.mine .held-art')).toBeVisible();
    await say(page,'这张画送给你！');
    await page.locator('#closeChat').click();
    const speech=guest.locator('.chat-bubble');
    await expect(speech).toBeVisible();
    const bubble=await speech.boundingBox();
    expect(bubble.y+bubble.height).toBeLessThan((await guest.locator('.held-art').boundingBox()).y);
    await guest.screenshot({path:info.outputPath('chat-art.png')});
    await guest.locator('.held-art').click();
    await expect(guest.locator('#title')).toHaveText('雪落');
    await guest.locator('#close').click();
    await page.keyboard.press('f');
    await createFromMap(page,'千灯山城');
    await online(page);
    await expect(guest.locator('.held-art')).toHaveCount(0);
    await expect(page.locator('.held-art')).toHaveCount(0);
    expect(errors).toEqual([]);
  }finally{await guest.close();}
});

test('画师和猜词者实时共享本轮画布，画师刷新后可找回作品', async ({page, browser}) => {
  await enter(page);
  // Separate browser storage so that the artist's album stays private.
  const guest = await browser.newPage({viewport:{width:1280,height:720}});
  try {
    await enter(guest, page.url());
    for (const p of [page, guest]) await p.locator('#game').click();
    await page.locator('[data-seat]').click();
    await expect(page.locator('.ink-caption')).toContainText('已入座');
    await guest.locator('[data-seat]').click();
    const choice = page.locator('.ink-options button').first();
    await expect(choice).toBeVisible();
    const word = await choice.innerText();
    await choice.click();
    const answer = guest.getByRole('textbox', {name:'猜词'});
    await expect(answer).toBeVisible();
    await expect(guest.locator('.ink-caption')).toContainText(word.length + ' 个字');
    await expect(guest.locator('.ink-options')).toHaveCount(0);

    const blank = await image(canvas(guest));
    await canvas(page).click();
    const painted = await image(canvas(page));
    expect(painted).not.toBe(blank);
    await expect.poll(() => image(canvas(guest))).toBe(painted);
    await answer.fill(word);
    await answer.press('Enter');
    await expect(page.locator('.ink-caption')).toContainText('猜中了');
    await expect(guest.locator('.ink-caption')).toContainText(word);
    for (const p of [page, guest]) await p.locator('#close').click();
    await guest.locator('#album').click();
    await expect(guest.locator('.ink-empty')).toContainText('还没有作品');

    await page.reload();
    await online(page);
    await page.locator('#album').click();
    await expect(page.locator('.ink-album article b')).toHaveText(word);
    expect(await image(page.locator('.ink-album canvas'))).toBe(painted);
  } finally {
    await guest.close();
  }
});

test.describe('手机画室', () => {
  test.use({viewport:{width:390,height:844}, hasTouch:true});

  test('触控涂鸦、撤销和重做、草稿恢复、画册续画与导出', async ({page},info) => {
    await enter(page);
    await page.screenshot({path:info.outputPath('doodle-mobile.png')});
    await page.getByRole('button',{name:'涂鸦',exact:true}).tap();
    await expect(page.locator('#title')).toHaveText('涂鸦');
    const paper = canvas(page);
    await expect(paper).toBeVisible();
    const blank = await image(paper);
    await paper.tap();
    const dot = await image(paper);
    expect(dot).not.toBe(blank);
    await page.locator('[data-op="undo"]').tap();
    expect(await image(paper)).toBe(blank);
    await page.locator('[data-op="redo"]').tap();
    expect(await image(paper)).toBe(dot);
    const name = page.getByRole('textbox', {name:'作品名称'});
    await name.fill('一粒墨');
    await page.reload();
    await online(page);
    await page.locator('#free').tap();
    await expect(name).toHaveValue('一粒墨');
    expect(await image(paper)).toBe(dot);
    await page.locator('[data-save]').tap();
    await page.locator('#close').tap();
    await page.locator('#album').tap();
    await expect(page.locator('.ink-album article b')).toHaveText('一粒墨');
    const downloaded = page.waitForEvent('download');
    await page.locator('[data-png]').tap();
    expect((await downloaded).suggestedFilename()).toBe('一粒墨.png');
    await page.locator('[data-edit]').tap();
    expect(await image(paper)).toBe(dot);
    await page.locator('[data-tool="fill"]').tap();
    await paper.tap({position:{x:12,y:12}});
    expect(await image(paper)).not.toBe(dot);
    expect(await page.locator('.ink-studio').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
});

test('三人私密接龙、手机回放与投票，清桌后可切换一画众猜',async({page,browser})=>{
  test.setTimeout(150000);
  const pages = [page,await browser.newPage({viewport:{width:390,height:844}}),await browser.newPage()];
  const errors = [];
  try {
    for (const p of pages) {
      p.on('pageerror',e=>errors.push(e.message));
      await enter(p,'/?city=studio&flat=1');
      await p.locator('#game').click();
      await expect(p.locator('[data-mode]')).toHaveCount(3);
    }
    const join = async p => {
      await p.locator('[data-seat]').click();
      await expect(p.locator('[data-seat]')).toHaveText('退出到围观');
    };
    await page.locator('[data-mode=relay]').click();
    for (const p of pages) await join(p);
    await page.getByRole('button',{name:'开始接龙'}).click();
    await Promise.all(pages.map(p=>p.locator('.ink-options button').first().click()));
    for (const p of pages) {
      await expect(p.locator('.ink-caption')).toContainText('第 1 / 3 棒');
      await canvas(p).click();
      await p.getByRole('button',{name:'交画传给下一位'}).click();
    }
    for (const [i,p] of pages.entries()) {
      const guess = p.getByLabel('猜词',{exact:true});
      await guess.fill('彩色小船'+i);
      await guess.press('Enter');
    }
    for (const [i,p] of pages.entries()) {
      await expect(p.locator('.ink-caption')).toContainText('彩色小船'+((i+2)%3));
      await canvas(p).click();
      await p.getByRole('button',{name:'交画传给下一位'}).click();
    }
    const phone = pages[1];
    await expect(phone.locator('.ink-chain canvas')).toHaveCount(2);
    await expect(phone.locator('.ink-chain')).toContainText('彩色小船1');
    await phone.getByRole('button',{name:'跑偏了 · 0'}).click();
    await expect(page.locator('.ink-votes')).toContainText('跑偏了 · 1');
    await phone.locator('[data-next]').click();
    await expect(phone.locator('.ink-chain')).toContainText('彩色小船2');
    await expect.poll(()=>phone.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.getByRole('button',{name:'回到候场'}).click();
    for (const p of pages) await p.locator('[data-seat]').click();
    await page.locator('[data-mode=group]').click();
    for (const p of pages) await join(p);
    await expect(page.locator('.ink-seats span')).toHaveCount(3);
    await page.locator('.ink-options button').first().click();
    for (const p of pages.slice(1)) await expect(p.getByLabel('猜词',{exact:true})).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(pages.slice(1).map(p=>p.close()));
  }
});

test('导航创建和加入非公开房间，工坊可下载工具包',async({page,browser},info)=>{
  await enter(page,'/');
  const map=await page.locator('#mapName').textContent();
  const first=await page.locator('#roomNumber').textContent();
  await page.locator('#workshop').click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'下载创作工具包'}).click();
  expect((await download).suggestedFilename()).toBe('OurWorld-Creator-Kit-v1.zip');
  expect(await (await download).failure()).toBeNull();
  await page.locator('#close').click();
  await roomTab(page);
  await createFromMap(page,map,'private');
  const number=await page.locator('#roomNumber').textContent();
  expect(number).toMatch(/^\d{18}$/);
  expect(first).not.toBe(number);
  await page.setViewportSize({width:375,height:812});
  const code=await page.locator('#roomNumber').boundingBox();
  const hint=await page.locator('.copy-label').boundingBox();
  expect(code.y).toBeGreaterThanOrEqual(hint.y+hint.height);
  expect(code.height).toBeLessThanOrEqual(22);
  await page.screenshot({path:info.outputPath('hud-private.png')});
  const guest=await browser.newPage({viewport:{width:390,height:844}});
  try{
    await enter(guest,'/');
    await expect(guest.locator('#roomNumber')).not.toHaveText(number);
    await roomTab(guest);
    await expect(guest.locator('.destination')).toHaveCount(1);
    await expect(guest.locator('.destinations')).not.toContainText(number);
    await guest.getByLabel('房间号',{exact:true}).fill(number);
    await guest.screenshot({path:info.outputPath('hud-rooms.png')});
    await guest.getByRole('button',{name:'加入房间'}).click();
    await expect(guest.locator('#roomNumber')).toHaveText(number,sceneWait);
    await expect(page.locator('#presence')).toContainText('2 / 20');
  }finally{await guest.close();}
});

test('非公开地图上传后只有作者能开房，访客能在公开房间加载地图',async({page,browser},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅在测试服务器上传');
  await enter(page);
  await page.locator('#workshop').click();
  await previewMap(page,'docs/creator-kit/Courtyard.owmap');
  await publish(page,'private','public');
  await page.locator('#navigate').click();
  const privateId=(await page.locator('.nav-location small').textContent()).split(' ').at(-1);
  expect(privateId).toMatch(/^ow-/);
  await page.locator('#close').click();
  const guest=await browser.newPage();
  try{
    await enter(guest,'/');
    await expect(guest).toHaveURL(page.url());
    await expect(guest.locator('#mapName')).toHaveText('明亮小院');
    await roomTab(guest);
    await guest.locator('[data-filter=maps]').click();
    await expect(guest.locator('.destination').first()).toBeVisible();
    await expect(guest.locator('.destinations')).not.toContainText(privateId);
    await roomTab(page);
    await page.locator('[data-filter=mine]').click();
    await expect(page.locator('.destination').filter({hasText:'非公开'})).toContainText('明亮小院');
  }finally{await guest.close();}
});

test('本地放置可交互物件、导出再发布，点击闪光开画、选世界或传送',async({page},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'需要隔离地图');
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(msg.type()==='error'&&msg.text().includes('Shader Error'))errors.push(msg.text());});
  await enter(page);
  await expect(page.locator('#pins')).toHaveText('');
  await expect(page.locator('#pins .seat')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('lantern.png')});
  await page.locator('#place').click();
  await expect(page.locator('.grid')).not.toContainText(/桥上听水|石阶小憩/);
  await page.locator('#close').click();
  await page.locator('#workshop').click();
  const upload=path=>previewMap(page,path);
  await upload('docs/creator-kit/Courtyard.owmap');
  const place=async(kind,fixture,x)=>{
    await page.locator('#entries').click();
    await expect(page.locator('[name=label]')).toHaveValue('你画我猜');
    await expect(page.locator('[name=label]')).not.toBeEditable();
    await page.locator('[name=kind]').selectOption(kind);
    if(kind!=='board')await expect(page.locator('[name=label]')).toBeEditable();
    await page.locator('[name=fixture]').selectOption(fixture);
    await page.locator('[name=x]').fill(String(x));
    if(kind==='portal')await page.locator('[name=target]').fill('studio');
    await page.getByRole('button',{name:'放置入口'}).click();
    await expect(page.locator('#dialog')).not.toBeVisible();
  };
  await place('board','easel',620);
  await place('travel','helipad',800);
  await place('portal','station',980);
  await expect(page.locator('#pins [data-point=entry2]')).toBeVisible();
  await page.screenshot({path:info.outputPath('entries.png')});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:info.outputPath('portrait.png')});
  await page.locator('#entries').click();
  await page.getByLabel('选择入口').selectOption('entry3');
  await expect(page.locator('[name=target]')).toHaveValue('studio');
  await expect.poll(()=>page.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('editor.png')});
  await page.locator('#close').click();
  await page.setViewportSize({width:1440,height:1000});
  const file=page.waitForEvent('download');
  await page.locator('#exportMap').click();
  const path=await (await file).path();
  const {map}=unpackMap(await readFile(path));
  expect(map.points.slice(-3).map(p=>p.fixture)).toEqual(['easel','helipad','station']);
  await page.locator('#exit').click();
  await online(page);
  await page.locator('#workshop').click();
  await upload(path);
  await publish(page);
  const hit=id=>page.locator('#pins [data-point='+id+']').click();
  await hit('entry2');
  await expect(page.locator('#title')).toContainText('渡口');
  await page.locator('#close').click();
  await hit('entry1');
  await expect(page.locator('#title')).toContainText('你画我猜');
  await page.locator('#close').click();
  await hit('entry3');
  await expect(page.locator('#mapName')).toHaveText('听雨画室',sceneWait);
  expect(errors).toEqual([]);
});

test('平面地图的船渡和传送门可操作，移除入口后重新导出',async({page},info)=>{
  await enter(page,'/?city=studio&flat=1');
  await page.locator('#workshop').click();
  const bytes=await readFile('docs/creator-kit/Courtyard.owmap');
  const {map,files}=unpackMap(bytes);
  delete map.scene;
  map.points=[
    {id:'pier',label:'去别处',kind:'travel',fixture:'ferry',x:680,y:638,r:96},
    {id:'door',label:'前往车站',kind:'portal',fixture:'gate',target:'studio',x:960,y:638,r:96}
  ];
  map.arrival='pier';
  await previewMap(page,{name:'flat.owmap',mimeType:'application/octet-stream',buffer:Buffer.from(packMap(map,files))});
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('#pins button')).toHaveCount(2);
  await expect(page.locator('#pins')).toHaveText('');
  await page.screenshot({path:info.outputPath('flat.png')});
  await page.locator('#pins .travel').click();
  await expect(page.locator('#interact')).toContainText('去别处');
  await page.locator('#entries').click();
  await page.getByLabel('选择入口').selectOption('pier');
  await page.getByRole('button',{name:'移除入口'}).click();
  await page.getByRole('button',{name:'取消'}).click();
  await expect(page.locator('#pins button')).toHaveCount(2);
  await page.getByRole('button',{name:'移除入口'}).click();
  await page.getByRole('button',{name:'确认移除'}).click();
  await expect(page.locator('#pins button')).toHaveCount(1);
  const file=page.waitForEvent('download');
  await page.locator('#exportMap').click();
  const saved=unpackMap(await readFile(await (await file).path())).map;
  expect(saved.points.map(p=>p.id)).toEqual(['door']);
  expect(saved.arrival).toBeUndefined();
});

test('工坊直接上传地图并提交词集，原房间不变，其他玩家即时选用',async({page,browser},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅向测试服上传创作');
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const host=await browser.newPage({viewport:{width:390,height:844}});
  try{
    await enter(host);
    const room=host.url();
    await enter(page,room);
    await host.locator('#game').click();
    const picker=host.getByLabel('比赛词集');
    await expect(picker).toHaveValue('system');
    await page.locator('#workshop').click();
    await expect(page.locator('#body')).not.toContainText(/创建房间|加入房间|编辑角色|返回/);
    await expect(page.locator('.creation-list')).toContainText('还没有上传');
    await page.screenshot({path:info.outputPath('sets-workshop.png')});
    const upload=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'上传地图',exact:true}).click();
    await (await upload).setFiles('docs/creator-kit/Courtyard.owmap');
    await page.getByLabel('地图可见性').selectOption('private');
    await expect(page.locator('#preview')).toBeHidden();
    await page.screenshot({path:info.outputPath('sets-map.png')});
    await page.getByRole('button',{name:'确认上传'}).click();
    await expect(page.locator('.creation-list')).toContainText('明亮小院');
    await expect(page.locator('.creation-list')).toContainText('非公开');
    await expect(page.locator('#title')).toContainText('创作工坊');
    await expect(page).toHaveURL(room);
    await page.getByRole('button',{name:'提交词集'}).click();
    await page.getByLabel('词集名称').fill('海底漫游');
    const words=page.getByLabel('词条',{exact:true});
    await words.fill(' 海豹、鲸鱼，海豹');
    await page.getByRole('button',{name:'发布词集'}).click();
    await expect(page.getByRole('alert')).toContainText('不同的词条');
    await words.fill(' 海豹、鲸鱼，海豹\n海马 ');
    await expect(page.locator('form.creation-form')).toContainText('去重后 3 /');
    await page.screenshot({path:info.outputPath('sets-form.png')});
    await page.setViewportSize({width:360,height:800});
    await page.screenshot({path:info.outputPath('sets-phone.png')});
    await page.getByRole('button',{name:'发布词集'}).click();
    await expect(page.locator('.creation-list')).toContainText('海底漫游');
    await expect(page.locator('#title')).toContainText('创作工坊');
    await expect(page).toHaveURL(room);
    await page.getByRole('button',{name:'我的地图'}).click();
    await expect(page.locator('.creation-list')).toContainText('明亮小院');
    await page.locator('#close').click();

    await expect(picker.locator('option').filter({hasText:'海底漫游'})).toHaveCount(1);
    await picker.selectOption({label:'海底漫游 · 3 词'});
    for(const mode of ['group','relay','duo']){
      await host.locator('[data-mode='+mode+']').click();
      await expect(picker).toHaveValue(/^ws-/);
    }
    await host.screenshot({path:info.outputPath('sets-match.png')});
    await host.locator('[data-seat]').click();
    await expect(host.locator('.ink-caption')).toContainText('已入座');
    await page.locator('#game').click();
    await expect(page.locator('.setting-word')).toContainText('海底漫游');
    await expect(page.getByLabel('比赛词集')).toHaveCount(0);
    await host.getByLabel('比赛词集').selectOption('system');
    await expect(page.locator('.setting-word')).toContainText('系统默认词集');
    await host.getByLabel('比赛词集').selectOption({label:'海底漫游 · 3 词'});
    await expect(page.locator('.setting-word')).toContainText('海底漫游');
    await page.locator('[data-seat]').click();
    await expect(host.locator('.ink-options button')).toHaveCount(3);
    expect((await host.locator('.ink-options button').allTextContents()).sort()).toEqual(['海豹','鲸鱼','海马'].sort());
    await expect(page.locator('.ink-options button')).toHaveCount(0);
    await expect(page.locator('.ink-set-name')).toContainText('海底漫游');
    expect(errors).toEqual([]);
  }finally{await host.close();}
});

test('房间成员自动展示、房主设置与转移，修改时长不重置当前轮',async({page,browser},info)=>{
  await enter(page,'/?city=studio&flat=1');
  const host=page.locator('#playerList');
  await expect(host).toBeVisible();
  await expect(host.locator('li')).toHaveCount(1);
  await expect(host.locator('li').first()).toContainText('我房主');
  await page.locator('#profile').click();
  await page.getByRole('textbox',{name:'昵称'}).fill('小舟');
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(host).toContainText('小舟');
  const guest=await browser.newPage({viewport:{width:375,height:812}});
  try{
    await enter(guest,page.url());
    await expect(host.locator('li')).toHaveCount(2);
    const other=guest.locator('#playerList');
    await expect(other.locator('li').first()).toContainText('小舟房主');
    await expect(other.locator('li').last()).toContainText('我');
    await guest.screenshot({path:info.outputPath('sets-roster-phone.png')});
    await page.screenshot({path:info.outputPath('sets-roster.png')});
    await guest.locator('#toggleMembers').click();
    await expect(other).toBeHidden();
    await guest.locator('#toggleMembers').click();
    await guest.locator('#roomRules').click();
    await expect(guest.locator('#body select')).toHaveCount(0);
    await page.getByRole('button',{name:'房间设置'}).click();
    await expect(page.getByLabel('每轮绘画时长')).toHaveValue('90');
    await page.getByLabel('每轮绘画时长').selectOption('60');
    await expect(guest.locator('.match-settings')).toContainText('60 秒');
    await page.screenshot({path:info.outputPath('sets-room.png')});
    for(const p of [guest,page]){
      await p.locator('#close').click();
      await p.locator('#game').click();
      await p.locator('[data-seat]').click();
      await expect(p.locator('[data-seat]')).toHaveText('退出到围观');
    }
    await guest.locator('.ink-options button').first().click();
    await expect(page.locator('time')).toHaveText(/^(60|5\d) 秒$/);
    await page.locator('.round-settings summary').click();
    await page.getByLabel('每轮绘画时长').selectOption('120');
    await expect(guest.locator('.match-settings')).toContainText('120 秒');
    await expect(page.locator('time')).toHaveText(/^(60|5\d) 秒$/);
    await guest.locator('#close').click();
    await guest.locator('#roomRules').click();
    await page.close();
    await expect(other.locator('li')).toHaveCount(1);
    await expect(other.locator('li').first()).toContainText('我房主');
    await expect(guest.getByLabel('每轮绘画时长')).toHaveValue('120');
    await guest.getByLabel('每轮绘画时长').selectOption('45');
    await guest.locator('#close').click();
    await guest.locator('#game').click();
    await expect(guest.getByLabel('每轮绘画时长')).toHaveValue('45');
  }finally{await guest.close();}
});
