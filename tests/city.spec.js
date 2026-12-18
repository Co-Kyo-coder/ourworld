import { readFile, writeFile } from 'node:fs/promises';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { packMap, unpackMap } from '../shared/owmap.js';
import { test, expect } from '@playwright/test';
import { createWorldServer } from '../server/world.js';
import { testLogin } from './login.js';

// Software rendering can slow both scene compilation and frame-based walking.
const sceneWait = process.env.OURWORLD_SOFTWARE_GL ? { timeout: 25000 } : {};
const online = page => expect(page.locator('#app[data-online="true"]')).toBeAttached(sceneWait);

test('离线三维预览可检查站房、比赛大屏和通行平面图',async({page},info)=>{
  const html=info.outputPath('station.html');
  const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  await writeFile(html,kit['Station.html']);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(html).href);
  const stats=page.locator('#stats');
  const capture=async name=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await page.screenshot({path:info.outputPath(name+'.png')});
  };
  await expect(stats).toContainText('几何体',sceneWait);
  await capture('station');
  await page.click('#side');
  await page.check('#solid');
  await expect(stats).toContainText('几何体');
  await capture('side');
  await page.uncheck('#solid');
  await page.click('#screen');
  await expect(stats).toContainText('自定义机身');
  await capture('display');
  await page.click('#back');
  await capture('rear');
  await page.click('#reset');
  await page.uncheck('#isolate');
  await expect(stats).toContainText('自定义机身');
  await capture('in-scene');
  await page.click('#paths');
  await expect(page.locator('svg')).toBeVisible();
  await expect(page.locator('canvas')).toBeHidden();
  await page.click('#scene');
  await expect(stats).toContainText('几何体');
  await expect(page.locator('#problem')).toBeHidden();
  const mill=info.outputPath('mill.html');
  execFileSync(process.execPath,['scripts/owmap.mjs','preview','docs/creator-kit/NightMill.owmap',mill]);
  await page.goto(pathToFileURL(mill).href);
  await expect(stats).toContainText('平面 34');
  await page.check('#solid');
  await expect(stats).toContainText('已隐藏平面 34');
  await page.uncheck('#solid');
  await expect(stats).toContainText('　平面 34');
  await page.click('#screen');
  await expect(stats).toContainText('公共机身');
  expect(errors).toEqual([]);
});

function mockClipboard(){
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
}

async function loginPage(login,url,page,phone){
  const user=await login(url,phone);
  const [name,value]=user.cookie.split('=');
  await page.context().addCookies([{name,value,url}]);
  return (await (await page.request.get(url+'/api/auth/session')).json()).account.id;
}

async function editCharacter(page){
  await page.locator('#profile').click();
  await page.getByRole('button',{name:/^(编辑角色|Edit character)$/}).click();
}

async function asMember(page){
  test.skip(!process.env.OURWORLD_ISOLATED,'需要隔离测试服提供的登录会话');
  const result=await page.request.post('/api/auth/google',{data:{},headers:{origin:process.env.OURWORLD_TEST_URL}});
  const {url}=await result.json();
  const callback=await page.request.get(url,{maxRedirects:0});
  expect(callback.headers().location).toBe('/#google-ok');
}

test('未配置 Google 时仅可使用游客模式，自动选择英文并记住语言',async({browser},info)=>{
  const {auth}=testLogin();
  const app=await createWorldServer({persistenceDir:false,auth:{secret:auth.secret}});
  const page=await browser.newPage({locale:'en-US',viewport:{width:375,height:812}});
  try{
    const {port}=await app.listen(0,'127.0.0.1');
    const avatar=JSON.parse(await readFile('public/templates/avatar-actions.json'));
    await page.addInitScript(value=>localStorage.setItem('ow-avatar',JSON.stringify(value)),avatar);
    await enter(page,'http://127.0.0.1:'+port+'/?city=studio&flat=1');
    await expect(page.locator('.mine')).toHaveAttribute('data-skin','builtin');
    await expect(page.locator('#mapName')).toHaveText('Rain Studio');
    await expect(page.locator('html')).toHaveAttribute('lang','en');
    await page.locator('#free').click();
    const colors=page.getByRole('group',{name:'Colors'}).getByRole('button');
    await expect(colors).toHaveCount(40);
    expect(await colors.evaluateAll(buttons=>buttons.every(b=>/^[A-Za-z ]+$/.test(b.title)))).toBe(true);
    await page.locator('#close').click();
    await page.locator('#profile').click();
    await expect(page.getByRole('button',{name:'Sign in with Google'})).toBeDisabled();
    await expect(page.locator('#body')).not.toContainText(/QQ|phone|SMS|[\u4e00-\u9fff]/);
    await page.screenshot({path:info.outputPath('unconfigured.png')});
    await page.getByText('Continue as guest').click();
    await page.locator('#language').selectOption('zh-CN');
    await expect(page.locator('#mapName')).toHaveText('听雨画室',sceneWait);
    await page.reload();
    await online(page);
    await expect(page.locator('#language')).toHaveValue('zh-CN');
    await expect(page.locator('#profile small')).toHaveText('登录');
  }finally{await page.close();await app.close();}
});

test('地图点选角色和昵称可申请好友、接受申请和直接私聊',async({page,browser},info)=>{
  const other=await browser.newPage({locale:'zh-CN',hasTouch:true,viewport:{width:1200,height:900}});
  const label=client=>client.locator('.nameplate:not(.mine)');
  const click=async(client,name)=>client.getByRole('button',{name,exact:true}).click();
  const actor=async(client,offset,touch=false)=>{
    const box=await label(client).boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height+offset;
    if(touch)await client.touchscreen.tap(x,y);
    else await client.mouse.click(x,y);
  };
  const errors=[];
  for(const client of [page,other])client.on('pageerror',e=>errors.push(e.message));
  try{
    await asMember(page);
    await asMember(other);
    await enter(page,'/?city=studio&flat=1');
    await enter(other,page.url().replace('&flat=1',''));
    await expect(label(page)).toBeVisible(sceneWait);
    await expect(label(other)).toBeVisible(sceneWait);
    await expect(page.locator('.mine button')).toHaveCount(0);
    await actor(page,50);
    await expect(page.locator('#title')).toHaveText('添加好友');
    await expect(page.locator('.friend-person')).toContainText(await label(page).innerText());
    await click(page,'取消');
    await label(page).click();
    await click(page,'添加好友');
    await expect(page.locator('#friends')).toHaveClass(/unread/);
    await expect(other.locator('#friends')).toHaveClass(/unread/);
    await label(page).click();
    await expect(page.locator('#notice')).toHaveText('等待对方确认');
    await label(other).tap();
    await click(other,'接受');
    await expect(other.locator('#friends')).not.toHaveClass(/unread/);
    await expect(page.locator('#friends')).not.toHaveClass(/unread/);
    await other.screenshot({path:info.outputPath('map-players.png')});
    await actor(other,55,true);
    await expect(other.getByLabel('输入私聊消息')).toBeFocused();
    await other.getByLabel('输入私聊消息').fill('在这里！');
    await click(other,'发送');
    await expect(page.locator('#friends')).toHaveClass(/unread/);
    await expect(label(page).locator('.chat-bubble[data-private]')).toHaveText('悄悄说：在这里！');
    await expect(label(page).locator('.chat-bubble[data-private]')).toHaveCSS('opacity','1');
    await expect(page.locator('#whisper')).toContainText('在这里！');
    expect((await page.locator('#whisper').boundingBox()).x).toBe((await page.locator('#chat').boundingBox()).x);
    await page.screenshot({path:info.outputPath('private-bubble.png')});
    await label(page).click();
    await expect(page.locator('.friend-log .received')).toContainText('在这里！');
    await expect(page.locator('#messages p[data-private]')).toContainText('在这里！');
    await page.locator('#say').fill('私聊草稿');
    await page.mouse.click(960,650);
    await expect(page.locator('#say')).not.toBeFocused();
    await expect(page.locator('#chatPanel')).toBeVisible();
    await expect(page.locator('#chatTarget option:checked')).toContainText('悄悄说：');
    await page.locator('#chatTarget').selectOption('');
    await expect(page.locator('#say')).toHaveValue('');
    await say(page,'房间里好');
    await expect(other.locator('#messages p:not([data-private])')).toContainText('房间里好');
    await page.locator('#messages p[data-private] button').click();
    await expect(page.locator('#say')).toHaveValue('私聊草稿');
    expect(errors).toEqual([]);
  }finally{await other.close();}
});

test('好友面板支持同房申请、跨房私聊、房间邀请、传送与删除',async({page,browser},info)=>{
  const other=await browser.newPage({locale:'zh-CN',viewport:{width:320,height:740}});
  const errors=[];
  for(const client of [page,other])client.on('pageerror',e=>errors.push(e.message));
  const click=(client,name)=>client.getByRole('button',{name,exact:true}).click();
  const width=async()=>expect(await other.locator('#body').evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
  try{
    await asMember(page);
    await asMember(other);
    await enter(page,'/?city=studio&flat=1');
    await enter(other,page.url());
    await page.locator('#friends').click();
    await click(page,'添加好友');
    await expect(page.locator('.friend-code')).toHaveText(/^[A-F0-9]{10}$/);
    const code=await page.locator('.friend-code').textContent();
    await page.locator('.friend-card button').click();
    await expect(other.locator('#friends')).toHaveClass(/unread/);
    await other.locator('#friends').click();
    await other.locator('[data-tab=inbox]').click();
    await width();
    await click(other,'接受');
    await expect(other.locator('.friend-person')).toContainText('同一房间');
    await expect(other.getByRole('button',{name:'传送'})).toBeDisabled();
    await enter(page,'/?city=lantern&flat=1');
    await expect(other.locator('.friend-person')).toContainText('千灯山城');
    await width();
    await other.screenshot({path:info.outputPath('friends-320.png')});
    await click(other,'聊天');
    await other.getByLabel('输入私聊消息').fill('<b>一起玩吗？</b>');
    await click(other,'发送');
    await expect(page.locator('#friends')).toHaveClass(/unread/);
    await expect(page.locator('#whisper b')).toContainText('悄悄说：'+await other.locator('#profileName').innerText());
    await expect(page.locator('#whisper bdi')).toHaveText('<b>一起玩吗？</b>');
    await expect(page.locator('.nameplate .chat-bubble')).toHaveCount(0);
    await page.locator('#whisper').click();
    await expect(page.locator('#say')).toBeFocused();
    await expect(page.locator('#friends')).not.toHaveClass(/unread/);
    await page.locator('#closeChat').click();
    await page.locator('#friends').click();
    await click(page,'聊天');
    await expect(page.locator('.friend-log .received bdi')).toHaveText('<b>一起玩吗？</b>');
    await expect(page.locator('#friends')).not.toHaveClass(/unread/);
    await expect(page.locator('#messages p[data-private]')).toHaveCount(1);
    await page.getByLabel('输入私聊消息').fill('好啊');
    await page.getByLabel('输入私聊消息').press('Enter');
    await expect(other.locator('.friend-log .received')).toContainText('好啊');
    await expect(other.locator('#whisper')).toContainText('好啊');
    const popup=await other.locator('#whisper').boundingBox();
    expect(popup.x).toBe((await other.locator('#chatPanel').boundingBox()).x);
    expect(popup.y+popup.height).toBeLessThan((await other.locator('#chatPanel').boundingBox()).y);
    await other.screenshot({path:info.outputPath('private-chat-320.png')});
    expect(await other.locator('#chatPanel').evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
    await click(page,'返回好友');
    await click(page,'发送邀请函');
    await click(other,'返回好友');
    await other.locator('[data-tab=inbox]').click();
    await click(other,'接受并传送');
    await expect(other.locator('#roomNumber')).toHaveText(await page.locator('#roomNumber').textContent(),sceneWait);
    await expect(other.locator('#messages p[data-private]')).toHaveCount(2);
    await enter(page,'/?city=studio&flat=1');
    await other.locator('#friends').click();
    await click(other,'传送');
    await expect(other.locator('#roomNumber')).toHaveText(await page.locator('#roomNumber').textContent(),sceneWait);
    await other.locator('#friends').click();
    await click(other,'删除好友');
    await click(other,'确认删除');
    await expect(other.locator('.friend-card')).toHaveCount(0);
    await expect(other.locator('#messages p[data-private]')).toHaveCount(0);
    await page.locator('#friends').click();
    await expect(page.getByText('去添加好友')).toBeVisible();
    await click(other,'去添加好友');
    await other.getByLabel('输入好友码').fill(code.toLowerCase());
    await click(other,'发送申请');
    await expect(page.locator('#friends')).toHaveClass(/unread/);
    await page.locator('[data-tab=inbox]').click();
    await click(page,'拒绝');
    await expect(other.locator('.friend-card')).toHaveCount(0);
    expect(errors).toEqual([]);
  }finally{await other.close();}
});

test('英文界面 Google 登录、创作、画桌和导航',async({page},info)=>{
  await asMember(page);
  await page.setViewportSize({width:375,height:812});
  await enter(page,'/?city=lantern&flat=1');
  const nickname=await page.locator('.mine').innerText();
  await page.locator('#language').selectOption('en');
  await expect(page.locator('#mapName')).toHaveText('Lantern City',sceneWait);
  await online(page);
  await expect(page.locator('#tools button')).toHaveText(['Album','Workshop','Community','Map','Friends']);
  await page.screenshot({path:info.outputPath('en-hud.png')});
  for(const width of [375,320]){
    await page.setViewportSize({width,height:812});
    for(const [left,right] of [['#plaque','#tools'],['#chat','#actions']]){
      const a=await page.locator(left).boundingBox(),b=await page.locator(right).boundingBox();
      expect(a.x+a.width).toBeLessThanOrEqual(b.x);
      expect(b.x+b.width).toBeLessThanOrEqual(width);
    }
  }
  for(const id of ['workshop','community','profile','navigate','game','roomDetails','album','free','friends']){
    await page.locator('#'+id).click();
    await expect(page.locator('#dialog')).toBeVisible();
    if(id==='game')await expect(page.getByText('Choose a mode')).toBeVisible();
    if(id==='navigate')await expect(page.getByText('Take the ferry')).toBeVisible();
    if(id==='workshop')await expect(page.getByText('Upload map')).toBeVisible();
    if(id==='profile'){
      await expect(page.locator('.account-hero b')).toHaveText(nickname);
      await expect(page.locator('.usage')).toBeVisible();
      expect((await page.locator('#dialog').textContent()).replace(nickname,'')).not.toMatch(/[\u4e00-\u9fff]/);
    }else if(id==='roomDetails'){
      await expect(page.locator('.match-settings')).toHaveCount(0);
      await expect(page.locator('#body .room-list')).toContainText(nickname);
    }else await expect(page.locator('#dialog')).not.toContainText(/[\u4e00-\u9fff]/);
    await page.screenshot({path:info.outputPath('en-'+id+'.png')});
    await page.locator('#close').click();
  }
});

test('游客不可使用工坊和自定义皮肤，Google 登录后开放，退出后恢复限制',async({page},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'需要隔离的 Google 回调');
  await page.setViewportSize({width:375,height:812});
  await enter(page,'/?city=studio&flat=1');
  await editCharacter(page);
  await expect(page.locator('#body input[type=file],.action-editor')).toHaveCount(0);
  await page.locator('#close').click();
  await page.locator('#workshop').click();
  await expect(page.locator('#title')).toHaveText('登录小镇');
  await expect(page.locator('#body')).not.toContainText(/QQ|手机|短信/);
  await page.screenshot({path:info.outputPath('login.png')});
  await page.getByText('使用 Google 账号登录').click();
  await expect(page.locator('#profile small')).toHaveText('账号',sceneWait);
  await online(page);
  await expect(page.locator('#mapName')).toHaveText('听雨画室');
  await page.locator('#workshop').click();
  await expect(page.locator('#title')).toHaveText('创作工坊');
  await page.locator('#close').click();
  await page.locator('#profile').click();
  await page.getByText('退出登录').click();
  await expect(page.locator('#profile small')).toHaveText('登录',sceneWait);
  await online(page);
  await page.locator('#workshop').click();
  await expect(page.locator('#title')).toHaveText('登录小镇');
});

test('Google 同账号重新登录找回已保存的昵称，同房只保留一个旅人',async({page,context})=>{
  const google={
    authorize:(uri,state)=>uri+'?code=local&state='+state,
    identify:async()=>({subject:'returning-player',label:'Google'})
  };
  const app=await createWorldServer({persistenceDir:false,auth:{secret:'local-test-'.repeat(4),google}});
  const {port}=await app.listen(0,'127.0.0.1');
  try{
    await enter(page,'http://127.0.0.1:'+port+'/?city=studio&flat=1');
    const login=async()=>{
      await page.locator('#profile').click();
      await page.getByText('使用 Google 账号登录').click();
      await expect(page.locator('#profile small')).toHaveText('账号',sceneWait);
      await online(page);
      await expect(page.locator('#playerList li')).toHaveCount(1);
    };
    const guest=await page.locator('.mine').textContent();
    const background=await context.newPage();
    await enter(background,page.url());
    await expect(page.locator('#playerList li')).toHaveCount(2);
    await login();
    await expect(background.locator('#fog')).toContainText('已在其他窗口进入房间');
    await background.close();
    await expect(page.locator('.mine')).toHaveText(guest);
    await editCharacter(page);
    await page.getByLabel('昵称',{exact:true}).fill('归舟');
    await page.getByText('保存角色',{exact:true}).click();
    await expect(page.locator('.mine')).toHaveText('归舟');
    await page.locator('#profile').click();
    await page.getByText('退出登录').click();
    await expect(page.locator('#profile small')).toHaveText('登录',sceneWait);
    await online(page);
    await expect(page.locator('.mine')).toHaveText(guest);
    await page.evaluate(()=>{
      for(const key of Object.keys(localStorage))if(key.startsWith('ow-profile:'))localStorage.removeItem(key);
    });
    await login();
    await expect(page.locator('.mine')).toHaveText('归舟');
    const other=await context.newPage();
    await enter(other,page.url());
    await expect(other.locator('.nameplate')).toHaveText(['归舟']);
    await expect(other.locator('#playerList li')).toHaveCount(1);
    await expect(page.locator('#fog')).toContainText('已在其他窗口进入房间');
    await page.getByText('重新进入',{exact:true}).click();
    await online(page);
    await expect(page.locator('.nameplate')).toHaveText(['归舟']);
    await expect(other.locator('#fog')).toContainText('已在其他窗口进入房间');
    await other.close();
  }finally{await page.close();await app.close();}
});

test('账号中心空状态、重试、编辑角色、跨标签退出与会话失效',async({page,context},info)=>{
  await asMember(page);
  await enter(page,'/?city=studio&flat=1');
  const url='**/api/city/me/creations';
  await page.route(url,route=>route.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
  await page.locator('#profile').click();
  await expect(page.locator('.usage')).toHaveCount(0);
  await page.getByText('读取失败，点击重试').click();
  await expect(page.locator('.usage b')).toHaveText(['0 B','0 B']);
  await page.getByText('我的地图',{exact:true}).click();
  await expect(page.locator('.creation-list')).toContainText('还没有上传地图');
  await page.getByText('返回账号').click();
  await page.getByText('我的词集').click();
  await expect(page.locator('.creation-list')).toContainText('还没有提交词集');
  await page.getByText('前往工坊').click();
  await expect(page.locator('#title')).toHaveText('创作工坊');
  await page.keyboard.press('Escape');
  await page.locator('#profile').click();
  await page.getByText('编辑角色').click();
  await page.getByLabel('昵称',{exact:true}).fill('<b>旅人</b>');
  await page.getByText('保存角色',{exact:true}).click();
  await page.locator('#profile').click();
  await expect(page.locator('.account-hero b')).toHaveText('<b>旅人</b>');
  await expect(page.locator('.account-hero small')).toHaveText('Google · t…@example.test');
  await expect(page.locator('.usage')).toBeVisible();
  await page.screenshot({path:info.outputPath('account-desktop.png')});
  const second=await context.newPage();
  await enter(second,page.url());
  await second.locator('#profile').click();
  await second.getByText('退出登录').click();
  await expect(page.locator('#profile small')).toHaveText('登录',sceneWait);
  await second.close();
  await online(page);
  await editCharacter(page);
  await expect(page.locator('#body input[type=file],.action-editor')).toHaveCount(0);
  await asMember(page);
  await page.reload();
  await online(page);
  await context.clearCookies();
  await page.locator('#profile').click();
  await expect(page.locator('#profile small')).toHaveText('登录',sceneWait);
  await expect(page.locator('#notice')).toContainText('登录已失效');
});

test('我的世界与我的词集双语窄屏、用量、复制和确认开房',async({page},info)=>{
  await asMember(page);
  await page.addInitScript(mockClipboard);
  await enter(page,'/?city=studio&flat=1');
  const headers={origin:process.env.OURWORLD_TEST_URL};
  const courtyard=await readFile('docs/creator-kit/Courtyard.owmap');
  const {map,files}=unpackMap(courtyard);
  map.name='MoonlightGardenExhibitionLongNameAtNight';
  const archive=Buffer.from(packMap(map,files));
  for(const [visibility,data] of [['public',courtyard],['private',archive]]){
    const result=await page.request.post('/api/city/maps',{headers:{...headers,'X-Visibility':visibility},data});
    expect(result.status()).toBe(201);
  }
  const data={name:'<em>Ocean</em>',words:['Sea','Sky','Sand'],translations:['海洋','天空','沙滩'],languages:['en','zh-CN']};
  expect((await page.request.post('/api/city/word-sets',{headers,data})).status()).toBe(201);
  const checkWidth=async()=>{
    expect(await page.locator('#body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  };
  for(const [width,en] of [[375,false],[320,true]]){
    await page.setViewportSize({width,height:720});
    if(en){
      await page.locator('#language').selectOption('en');
      await expect(page.locator('#profile small')).toHaveText('Account',sceneWait);
      await online(page);
    }
    const room=page.url();
    await page.locator('#profile').click();
    await expect(page.locator('.account-overview .workshop-links b')).toHaveText(['2','1','0']);
    await expect(page.locator('.usage')).toContainText(en?'Public 1 · Private 1':'公开 1 · 非公开 1');
    await expect(page.locator('.usage b')).toHaveText([courtyard.length+archive.length,archive.length].map(n=>Number((n/1024).toFixed(2))+' KiB'));
    await checkWidth();
    await page.screenshot({path:info.outputPath('account-'+width+'.png')});
    await page.getByText(en?'My word lists':'我的词集').click();
    await expect(page.locator('.creation-list b')).toHaveText(data.name);
    await expect(page.locator('.creation-list em')).toHaveCount(0);
    await expect(page.locator('.creation-list small').last()).toContainText(en?'ZH + EN · 3 words':'中英双语 · 3 个词');
    await checkWidth();
    await page.screenshot({path:info.outputPath('word-sets-'+width+'.png')});
    await page.getByText(en?'Back to account':'返回账号').click();
    await page.getByText(en?'My maps':'我的地图',{exact:true}).click();
    const card=page.locator('.creation-list article').filter({hasText:map.name});
    await expect(card).toContainText(en?'Private':'非公开');
    await checkWidth();
    await expect(card.locator('map-snapshot img')).toBeVisible(sceneWait);
    await page.screenshot({path:info.outputPath('list-'+width+'.png')});
    await card.locator('.map-edit').click();
    await card.getByText(en?'Copy map ID':'复制地图 ID').click();
    expect(await page.evaluate(()=>window.copied)).toBe(await card.locator('code').innerText());
    await card.getByText(en?'Host ▾':'创建房间 ▾').click();
    await checkWidth();
    await page.screenshot({path:info.outputPath('worlds-'+width+'.png')});
    await expect(page).toHaveURL(room);
    if(!en){await page.keyboard.press('Escape');continue;}
    await card.locator('select').selectOption('private');
    await card.getByText('Create and join').click();
    await expect(page.locator('#mapName')).toHaveText(map.name,sceneWait);
    await expect(page.locator('#roomNumber')).toHaveText(/^\d{18}$/);
    await page.locator('#profile').click();
    await page.getByText('Edit character').click();
    await page.getByLabel('Nickname',{exact:true}).fill('MoonlightGuest');
    await page.getByText('Save character',{exact:true}).click();
    await page.locator('#profile').click();
    await expect(page.locator('.account-hero b')).toHaveText('MoonlightGuest');
    await page.getByText('Open Workshop').click();
    await expect(page.locator('.creation-list')).toContainText(map.name);
    await page.keyboard.press('Escape');
    await page.locator('#profile').click();
    await page.getByText('Sign out').click();
    await expect(page.locator('#profile small')).toHaveText('Sign in',sceneWait);
  }
});

test('账号中心慢请求关闭与切换账号后不显示前一账号作品',async({page,context})=>{
  await asMember(page);
  await enter(page,'/?city=studio&flat=1');
  const headers={origin:process.env.OURWORLD_TEST_URL};
  const data={name:'OnlyAccountA',words:['red','blue','gold']};
  expect((await page.request.post('/api/city/word-sets',{headers,data})).status()).toBe(201);
  const url='**/api/city/me/creations';
  for(const switchAccount of [false,true]){
    await page.locator('#profile').click();
    await expect(page.locator('.account-overview .workshop-links b')).toHaveText(['0','1','0']);
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route(url,async route=>{
      const response=await route.fetch();
      await pending;
      await route.fulfill({response});
    },{times:1});
    await page.getByText('我的词集').click();
    await expect(page.locator('.creation-list')).toHaveText('正在读取…');
    if(!switchAccount){
      await page.keyboard.press('Escape');
      await editCharacter(page);
      const done=page.waitForResponse(url);
      release();
      await done;
      await expect(page.locator('#title')).toHaveText('我的角色');
      await expect(page.locator('#body')).not.toContainText(data.name);
      await page.keyboard.press('Escape');
    }else{
      const other=await context.newPage();
      // Send the login notification from the same origin without a second
      // game connection taking over the seat under test.
      await other.goto('/api/auth/session');
      const reloading=page.waitForEvent('domcontentloaded');
      await asMember(other);
      await other.evaluate(()=>localStorage.setItem('ow-login-change',String(Date.now())));
      await reloading;
      release();
      await online(page);
      await page.locator('#profile').click();
      await expect(page.locator('.account-overview .workshop-links b')).toHaveText(['0','0','0']);
      await page.getByText('我的词集').click();
      await expect(page.locator('.creation-list')).toContainText('还没有提交词集');
      await other.close();
    }
  }
});

for(const en of [false,true])test('世界管理更新预览、撤下、导出及版本恢复 '+(en?'English':'中文'),async({page},info)=>{
  await asMember(page);
  const width=en?320:375;
  if(en)await page.addInitScript(()=>localStorage.setItem('ow-language','en'));
  await page.setViewportSize({width,height:720});
  const headers={origin:process.env.OURWORLD_TEST_URL,'X-Visibility':'private'};
  const data=await readFile('docs/creator-kit/Courtyard.owmap');
  const {id}=await (await page.request.post('/api/city/maps',{headers,data})).json();
  const words={name:en?'OceanPlay':'海边漫步',words:['red','blue','gold'],languages:['en']};
  expect((await page.request.post('/api/city/word-sets',{headers,data:words})).status()).toBe(201);
  await enter(page,'/?city=studio&flat=1');
  const room=page.url();
  const text=(cn,english)=>page.getByText(en?english:cn,{exact:true});
  const card=page.locator('.creation-list article');
  const narrow=async()=>expect(await page.locator('#body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  const open=async version=>{
    await expect(card.locator('code')).toHaveText(id);
    await text('管理世界','Manage world').click();
    await expect(card.locator('.world-options')).toContainText((en?'Version ':'当前版本 ')+version);
    await narrow();
  };
  const download=async button=>{
    const file=page.waitForEvent('download');
    await button.click();
    return readFile(await (await file).path());
  };
  await page.locator('#profile').click();
  await text('我的词集','My word lists').click();
  expect(JSON.parse(await download(text('导出词集','Export list')))).toEqual(words);
  await text('返回账号','Back to account').click();
  await text('我的地图','My maps').click();
  await card.locator('.map-edit').click();
  for(const [label,visibility] of [[en?'Make public':'设为公开','public'],[en?'Make private':'设为非公开','private']]){
    await card.getByRole('button',{name:label,exact:true}).click();
    const changed=page.waitForResponse(r=>r.url().endsWith('/worlds/'+id+'/'+visibility));
    await page.getByRole('alertdialog').getByRole('button',{name:label,exact:true}).click();
    expect((await changed).status()).toBe(200);
    await expect(card.locator('.world-controls')).not.toHaveAttribute('open','');
    await expect(card.locator('small[title]')).toHaveText(new RegExp('^'+(visibility==='public'?(en?'Public':'公开'):(en?'Private':'非公开'))+' ·'));
    await expect(card.locator('.creation-status')).toBeVisible();
    const details=await page.request.get('/api/city/me/worlds/'+id);
    expect((await details.json()).visibility).toBe(visibility);
  }
  await open(1);
  await page.screenshot({path:info.outputPath('manage-'+width+'.png')});
  const {map,files}=unpackMap(data);
  map.name='NewGarden';
  map.points=map.points.filter(p=>p.kind!=='gallery');
  const updated=Buffer.from(packMap(map,files));
  const pick=()=>card.locator('input[type=file]').setInputFiles({name:'update.owmap',mimeType:'application/octet-stream',buffer:updated});
  await pick();
  await expect(page.getByRole('alertdialog')).toContainText(en?'These frames':'以下展位');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await pick();
  await text('确认更新','Update').click();
  await expect(card).toContainText(map.name);
  await open(2);
  await text('撤下并归档','Unpublish and archive').click();
  await text('确认撤下','Unpublish').click();
  await expect(text('已归档','Archived')).toBeVisible();
  await expect(card.locator('button[aria-expanded]')).toHaveCount(0);
  await open(2);
  expect(await download(text('导出地图包','Export map').first())).toEqual(updated);
  expect(JSON.parse(await download(text('导出挂画','Export art').first()))).toEqual({id,version:2,art:{}});
  await text('历史版本（1）','Version history (1)').click();
  expect(await download(text('导出地图包','Export map').last())).toEqual(data);
  await narrow();
  await page.screenshot({path:info.outputPath('archive-'+width+'.png')});
  await card.locator('button.gold').click();
  await page.getByRole('alertdialog').getByRole('button',{name:en?'Republish':'重新发布'}).click();
  await expect(text('已归档','Archived')).toHaveCount(0);
  await open(2);
  await text('历史版本（1）','Version history (1)').click();
  await text('恢复此版本','Restore version').click();
  await text('确认恢复','Restore').click();
  await expect(card.locator('b').first()).toHaveText('明亮小院');
  await open(3);
  await expect(card).toContainText(en?'Private':'非公开');
  await expect(page).toHaveURL(room);
  await page.setViewportSize({width:1280,height:900});
  await text('历史版本（2）','Version history (2)').click();
  await page.screenshot({path:info.outputPath('history-desktop.png')});
});

test('管理后台模拟会员、玩家配额、到期归档与恢复',async({browser},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅使用临时账号');
  const {auth,login}=testLogin(),adminIds=new Set();
  const app=await createWorldServer({persistenceDir:false,auth,simulation:true,adminIds});
  const {port}=await app.listen(0,'127.0.0.1');
  const url='http://127.0.0.1:'+port;
  const admin=await browser.newPage({locale:'zh-CN',viewport:{width:1360,height:960}});
  const player=await browser.newPage({locale:'en',viewport:{width:320,height:750}});
  try{
    await admin.goto(url+'/admin.html');
    await expect(admin.locator('#notice')).toContainText('请先返回游戏');
    adminIds.add(await loginPage(login,url,admin,'13800000001'));
    const id=await loginPage(login,url,player,'13800000002');
    await player.goto(url+'/admin.html');
    await expect(player.locator('#notice')).toContainText('Access restricted');
    await admin.reload();
    await admin.getByRole('searchbox').fill(id);
    await admin.getByText('开通模拟 Plus').click();
    await admin.getByText('确认',{exact:true}).click();
    await expect(admin.locator('.tier')).toHaveText('模拟 Plus · 不扣费');
    await enter(player,url+'/?city=studio&flat=1');
    const data=await readFile('docs/creator-kit/Courtyard.owmap');
    for(let i=0;i<3;i++)expect((await player.request.post(url+'/api/city/maps',{data,headers:{origin:url}})).status()).toBe(201);
    await player.locator('#profile').click();
    await expect(player.locator('.allowance')).toContainText('Worlds 3/8');
    await player.screenshot({path:info.outputPath('trial-320.png')});
    await player.getByText('My maps',{exact:true}).click();
    await player.getByText('Keep first',{exact:true}).last().click();
    await expect(player.getByText('Unpin',{exact:true})).toBeVisible();
    await admin.getByText('刷新',{exact:true}).click();
    await expect(admin.locator('.warn')).toContainText('归档 1 件');
    await admin.getByRole('searchbox').fill('');
    await admin.screenshot({path:info.outputPath('admin-desktop.png')});
    await admin.getByText('立即到期').click();
    await admin.getByText('确认',{exact:true}).click();
    await expect(admin.locator('.tier')).toHaveText('免费账号 · 内测');
    await player.getByText('Back to account').click();
    await expect(player.locator('.allowance')).toContainText('Worlds 2/2');
    await player.getByText('My maps',{exact:true}).click();
    await expect(player.locator('.creation-list')).toContainText('Archived on downgrade');
    await admin.setViewportSize({width:320,height:780});
    await admin.getByText('English',{exact:true}).click();
    await admin.getByRole('searchbox').fill(id);
    await expect(admin.getByText('Grant trial Plus')).toBeVisible();
    expect(await admin.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await admin.screenshot({path:info.outputPath('admin-320.png')});
    await admin.getByText('Grant trial Plus').click();
    await admin.getByText('Confirm',{exact:true}).click();
    await expect(admin.locator('.tier')).toHaveText('Simulated Plus · No charge');
    const card=player.locator('article').filter({hasText:'Archived on downgrade'});
    await card.locator('.map-edit').click();
    await player.locator('.world-controls summary').click();
    const archived=player.locator('.map-editor article');
    await archived.getByText('Republish',{exact:true}).click();
    await player.getByRole('alertdialog').getByText('Republish',{exact:true}).click();
    await expect(player.locator('.allowance')).toContainText('Worlds 3/8');
    await expect(player.locator('.creation-list')).not.toContainText('Archived on downgrade');
  }finally{await player.close();await admin.close();await app.close();}
});

test('举报举画期间画师离房收起画作，仍能提交原画的举报',async({browser})=>{
  const {auth}=testLogin();
  const app=await createWorldServer({persistenceDir:false,auth,adminIds:new Set(['test'])});
  const artist=await browser.newPage(),viewer=await browser.newPage();
  try{
    const {port}=await app.listen(0,'127.0.0.1');
    const url='http://127.0.0.1:'+port+'/?city=studio&flat=1';
    await enter(artist,url);await enter(viewer,url);
    await artist.evaluate(()=>localStorage.setItem('ow-album-v1',JSON.stringify([{title:'晚霞',pixels:'4'.repeat(1024)}])));
    await artist.locator('#album').click();
    await artist.locator('[data-hold]').click();
    await viewer.locator('.held-art').click();
    await viewer.getByText('举报举画',{exact:true}).click();
    await viewer.locator('#body textarea').fill('核对作品内容');
    await artist.close();
    await expect(viewer.locator('.held-art')).toHaveCount(0);
    await viewer.getByText('提交举报',{exact:true}).click();
    await expect(viewer.locator('#title')).toContainText('举报已提交');
    await expect(viewer.locator('.report-id')).toBeVisible();
  }finally{await artist.close();await viewer.close();await app.close();}
});

test('官方地图预览只请求小图，社区、渡口和刷新后复用浏览器缓存',async({browser})=>{
  const app=await createWorldServer({persistenceDir:false,auth:{}});
  const {port}=await app.listen(0,'127.0.0.1');
  const url='http://127.0.0.1:'+port;
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:375,height:812}});
  const previews=[],originals=[],packages=[];
  app.http.on('request',req=>{
    if(req.url.startsWith('/api/city/official-previews/'))previews.push(req.url);
    if(/^\/city\/.+\.png/.test(req.url))originals.push(req.url);
    if(req.url.startsWith('/api/city/maps/'))packages.push(req.url);
  });
  const show=async community=>{
    if(community){
      await page.locator('#community').click();
      await page.locator('[data-section=maps]').click();
    }else{
      await roomTab(page);
      await page.locator('[data-filter=maps]').click();
    }
    const images=page.locator('.map-preview > img');
    await expect(images).toHaveCount(3);
    for(const img of await images.all()){
      await img.scrollIntoViewIfNeeded();
      await expect.poll(()=>img.evaluate(el=>[el.naturalWidth,el.naturalHeight])).toEqual([448,252]);
    }
    await page.locator('#close').click();
  };
  try{
    await enter(page,url+'/?city=studio&flat=1');
    await show(true);
    expect(new Set(previews).size).toBe(3);
    await show(false);
    await show(true);
    expect(previews).toHaveLength(3);
    expect(packages).toEqual(['/api/city/maps/studio']);
    await page.reload();
    await online(page);
    await show(false);
    expect(previews).toHaveLength(3);
    expect(originals).toEqual([]);
  }finally{await page.close();await app.close();}
});

test('地图缓存复用版本，社区跨页搜索与缩略图按需读取',async({browser})=>{
  const {auth,login}=testLogin();
  const app=await createWorldServer({persistenceDir:false,auth});
  const {port}=await app.listen(0,'127.0.0.1');
  const url='http://127.0.0.1:'+port;
  const statuses=[],images=[];
  app.http.on('request',(req,res)=>{
    if(req.url==='/api/city/maps/studio')res.on('finish',()=>statuses.push(res.statusCode));
    if(req.url.startsWith('/api/city/community/skins/'))images.push(req.url);
  });
  const visitor=await browser.newPage({locale:'zh-CN',viewport:{width:375,height:800}});
  try{
    const author=await login(url);
    async function publish(path,data){
      const response=await fetch(url+'/api/city/'+path,{method:'POST',headers:{...author,'Content-Type':'application/json'},body:JSON.stringify(data)});
      expect(response.ok).toBeTruthy();
    }
    const custom=JSON.parse(await readFile('public/templates/avatar-actions.json'));
    await publish('me/appearance',{name:'画师',color:'#fb8436',wearing:true,custom,visibility:'public'});
    for(let i=0;i<25;i++)await publish('word-sets',{name:'词集编号'+i,words:['苹果','香蕉','树莓']});
    await enter(visitor,url+'/?city=studio&flat=1');
    await visitor.reload();
    await online(visitor);
    expect(statuses).toEqual([200,304]);
    await visitor.locator('#community').click();
    const list=visitor.locator('.community-list');
    await expect(list.locator('canvas')).toHaveAttribute('width','64');
    expect(images).toHaveLength(1);
    expect(images[0]).toMatch(/\/thumbnail$/);
    await visitor.locator('[data-section=sets]').click();
    await expect(list.locator('article')).toHaveCount(24);
    await visitor.getByRole('button',{name:'下一页'}).click();
    await expect(list.locator('article')).toHaveCount(1);
    await expect(list).toContainText('词集编号0');
    await visitor.getByPlaceholder('搜索作品名称').fill('编号24');
    await expect(list).toContainText('词集编号24');
    await expect(list.locator('article')).toHaveCount(1);
    await expect(visitor.getByRole('button',{name:'上一页'})).toHaveCount(0);
  }finally{await visitor.close();await app.close();}
});

test('工坊举报可从三类公开作品提交，管理员封锁单件皮肤后作者仍可导出',async({browser},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅使用临时账号');
  const {auth,login}=testLogin(),adminIds=new Set();
  const app=await createWorldServer({persistenceDir:false,auth,adminIds});
  const {port}=await app.listen(0,'127.0.0.1');
  const url='http://127.0.0.1:'+port;
  const visitor=await browser.newPage({locale:'en',viewport:{width:320,height:800}});
  const author=await browser.newPage({locale:'zh-CN',viewport:{width:375,height:812}});
  const admin=await browser.newPage({locale:'zh-CN'});
  try{
    adminIds.add(await loginPage(login,url,admin,'13800000001'));
    await loginPage(login,url,author,'13800000002');
    const custom=JSON.parse(await readFile('public/templates/avatar-actions.json','utf8'));
    const publish=async(path,data)=>{
      const res=await author.request.post(url+'/api/city/'+path,{data,headers:{origin:url}});
      expect(res.ok()).toBeTruthy();
    };
    await publish('me/appearance',{name:'画师',color:'#fb8436',wearing:true,custom,visibility:'public'});
    await publish('maps',await readFile('docs/creator-kit/Courtyard.owmap'));
    await publish('word-sets',{name:'果园',words:['苹果','香蕉','树莓']});
    await enter(author,url+'/?city=studio&flat=1');
    await author.locator('#workshop').click();
    await author.getByText('浏览公开地图',{exact:true}).click();
    await expect(author.locator('.community-list')).toContainText('明亮小院');
    await expect(author.locator('.community-list .report-link')).toHaveCount(0);
    await author.locator('#close').click();
    await enter(visitor,url+'/?city=studio&flat=1');
    for(const [key,name] of [['skins',custom.name],['maps','明亮小院'],['sets','果园']]){
      await visitor.locator('#community').click();
      await visitor.locator('[data-section='+key+']').click();
      const list=visitor.locator('.community-list');
      await expect(list.locator('.report-link')).toHaveCount(1);
      if(key==='maps'){
        await list.locator('.community-map .map-preview').click();
        await expect(list.locator('.create-room')).toBeVisible();
        await visitor.locator('.community-filter input').fill(name);
        await expect(list.locator('.create-room')).toHaveCount(0);
      }
      expect(await visitor.locator('#body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
      await visitor.screenshot({path:info.outputPath('workshop-'+key+'-320.png')});
      await list.getByRole('button',{name:'Report',exact:true}).click();
      await expect(visitor.locator('#body')).toContainText(name);
      await visitor.getByLabel('Report reason').selectOption('copyright');
      await visitor.getByText('Submit report',{exact:true}).click();
      await expect(visitor.locator('.report-id')).toBeVisible();
      await visitor.getByText('Done',{exact:true}).click();
    }
    await visitor.locator('#community').click();
    await expect(visitor.locator('.community-list')).toContainText(custom.name);
    await admin.goto(url+'/admin.html');
    await admin.getByText('内容审核 · 3').click();
    await admin.locator('.queue .list button').filter({hasText:'工坊皮肤'}).click();
    await expect(admin.locator('.proof img')).toBeVisible();
    await expect(admin.locator('.proof')).toContainText(custom.actions[0].name);
    await admin.getByLabel('处理方式').selectOption('block');
    await expect(admin.locator('.evidence .warn')).toContainText('全服相同 PNG');
    await admin.getByLabel('处理理由').fill('请核对皮肤授权');
    await admin.getByRole('button',{name:'确认处理'}).click();
    await admin.getByRole('button',{name:'确认',exact:true}).click();
    await expect(admin.locator('.review-notice')).toContainText('审核结果已保存');
    await author.locator('#workshop').click();
    await author.getByText('我的皮肤',{exact:true}).click();
    const card=author.locator('.skin-card');
    await expect(card).toContainText('作品已下架');
    await expect(card.getByText('穿戴',{exact:true})).toBeDisabled();
    await expect(card.getByText('导出 JSON')).toBeEnabled();
    await author.screenshot({path:info.outputPath('skin-blocked-375.png')});
    await expect(visitor.locator('.community-list')).toContainText('Nothing has been shared here yet.');
  }finally{await visitor.close();await author.close();await admin.close();await app.close();}
});

test('内容举报、管理员下架、作者申诉和复核后重新发布',async({browser},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅使用临时账号');
  const {auth,login}=testLogin(),adminIds=new Set();
  const app=await createWorldServer({persistenceDir:false,auth,adminIds});
  const {port}=await app.listen(0,'127.0.0.1');
  const url='http://127.0.0.1:'+port;
  const page=(locale,width)=>browser.newPage({locale,viewport:{width,height:820}});
  const admin=await page('zh-CN',1280),visitor=await page('en',320),author=await page('zh-CN',375);
  async function review(action,reason){
    await admin.getByLabel('处理方式').selectOption(action);
    await admin.getByLabel('处理理由').fill(reason);
    await admin.getByRole('button',{name:'确认处理'}).click();
    await admin.getByRole('button',{name:'确认',exact:true}).click();
    await expect(admin.locator('.review-notice')).toContainText('审核结果已保存');
  }
  try{
    adminIds.add(await loginPage(login,url,admin,'13800000001'));
    await loginPage(login,url,author,'13800000002');
    const file=await readFile('docs/creator-kit/Courtyard.owmap');
    const {id}=await (await author.request.post(url+'/api/city/maps',{data:file,headers:{origin:url}})).json();
    await enter(visitor,url+'/?city='+id+'&flat=1');
    await visitor.locator('#roomDetails').click();
    await visitor.getByText('Report world',{exact:true}).click();
    await visitor.getByLabel('Report reason').selectOption('copyright');
    await visitor.locator('#body textarea').fill('Please check the background image.');
    await expect(visitor.locator('#body')).toContainText(unpackMap(file).map.name);
    expect(await visitor.locator('#body :is(h3,select,button,small)').allTextContents()).not.toEqual(expect.arrayContaining([expect.stringMatching(/[\u4e00-\u9fff]/)]));
    expect(await visitor.locator('#body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    await visitor.screenshot({path:info.outputPath('report-320.png')});
    await visitor.getByText('Submit report').click();
    await expect(visitor.locator('#title')).toContainText('Report submitted');
    await admin.goto(url+'/admin.html');
    await admin.getByText('内容审核 · 1').click();
    await admin.locator('.queue .list button').first().click();
    await expect(admin.locator('.evidence')).toContainText('Please check the background image.');
    await admin.getByText('查看地图素材').click();
    await expect(admin.locator('.proof img')).toBeVisible();
    await admin.screenshot({path:info.outputPath('review-desktop.png'),fullPage:true});
    await review('remove','请核对素材授权');
    await expect(visitor.locator('#mapName')).not.toHaveText(unpackMap(file).map.name,sceneWait);
    expect((await visitor.request.get(url+'/api/city/maps/'+id)).status()).toBe(404);
    await enter(author,url+'/?city=studio&flat=1');
    await author.locator('#profile').click();
    await author.getByText('举报与申诉 · 1').click();
    await expect(author.locator('.report-card')).toContainText('请核对素材授权');
    await author.getByText('提交申诉').click();
    await author.locator('#body textarea').fill('这是工具包自带的示例。');
    await author.getByText('确认申诉').click();
    await expect(author.locator('.report-card')).toContainText('待复核');
    await admin.setViewportSize({width:320,height:800});
    await admin.getByRole('button',{name:'刷新',exact:true}).click();
    await admin.getByText('待复核 1',{exact:true}).click();
    await admin.locator('.queue .list button').first().click();
    await expect(admin.locator('.evidence')).toContainText('这是工具包自带的示例。');
    expect(await admin.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await admin.screenshot({path:info.outputPath('review-320.png'),fullPage:true});
    await review('release','已核对示例来源');
    expect((await visitor.request.get(url+'/api/city/maps/'+id)).status()).toBe(404);
    await author.getByText('返回账号').click();
    await author.getByText('我的地图',{exact:true}).click();
    await author.locator('.map-edit').click();
    await author.getByText('管理世界',{exact:true}).click();
    await author.getByText('重新发布',{exact:true}).click();
    await author.getByRole('alertdialog').getByText('重新发布',{exact:true}).click();
    await expect(author.locator('.creation-status')).toHaveText('世界已保存');
    expect((await visitor.request.get(url+'/api/city/maps/'+id)).status()).toBe(200);
    await admin.getByText('巡查公开作品').click();
    await admin.getByLabel('搜索名称或作品 ID').fill(id);
    await admin.getByLabel('发起审核的原因').fill('复查公开展览');
    await admin.getByRole('button',{name:'发起审核',exact:true}).click();
    await expect(admin.locator('.evidence')).toContainText('复查公开展览');
    await review('dismiss','核对通过');
    await admin.getByText('English',{exact:true}).click();
    await admin.getByText('Moderation · 0').click();
    await admin.getByText('History 2',{exact:true}).click();
    await expect(admin.locator('.queue .list button')).toHaveCount(2);
    expect(await admin.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  }finally{
    await Promise.all([admin,visitor,author].map(p=>p.close()));
    await app.close();
  }
});

test('管理员添加受邀邮箱，验证码登录、重试、游客退出及英文窄屏',async({browser},info)=>{
  test.skip(!process.env.OURWORLD_ISOLATED,'仅在隔离服务测试');
  const inbox=new Map();
  const email='player@example.test';
  const mailer={allowed:()=>false,send:async(address,code,locale)=>inbox.set(address,{code,locale})};
  const {auth,login}=testLogin(),adminIds=new Set();
  const app=await createWorldServer({persistenceDir:false,auth:{...auth,mailer,google:{}},adminIds});
  const {port}=await app.listen(0,'127.0.0.1');
  const page=await browser.newPage({locale:'en',viewport:{width:320,height:760}});
  const admin=await browser.newPage({locale:'zh-CN',viewport:{width:320,height:760}});
  try{
    const url='http://127.0.0.1:'+port;
    const [name,value]=(await login(url)).cookie.split('=');
    await admin.context().addCookies([{name,value,url}]);
    adminIds.add((await (await admin.request.get(url+'/api/auth/session')).json()).account.id);
    await admin.goto(url+'/admin.html');
    await admin.getByLabel('受邀邮箱地址').fill(email);
    await admin.getByRole('button',{name:'添加受邀邮箱'}).click();
    await expect(admin.locator('.invite-result')).toHaveText('已添加受邀邮箱');
    await admin.getByLabel('受邀邮箱地址').fill(email.toUpperCase());
    await admin.getByLabel('受邀邮箱地址').press('Enter');
    await expect(admin.locator('.invite-result')).toHaveText('该邮箱已在受邀名单中');
    expect(await admin.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    expect(inbox.size).toBe(0);
    await enter(page,'http://127.0.0.1:'+port+'/?city=studio&flat=1');
    const account=page.locator('#profile');
    await account.click();
    await page.getByLabel('Invited email address').fill(email);
    await page.getByRole('button',{name:'Send code'}).click();
    const code=page.getByLabel('6-digit code');
    await expect(code).toBeVisible();
    expect(inbox.get(email).locale).toBe('en');
    await expect(page.locator('.email-login [role=status]')).toContainText('5 minutes');
    expect(await page.locator('#body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('email-320.png')});
    await code.fill(inbox.get(email).code==='123456'?'111111':'123456');
    await page.getByRole('button',{name:'Verify & sign in'}).click();
    await expect(page.locator('.email-login [role=status]')).toContainText('expired');
    await code.fill(inbox.get(email).code);
    await code.press('Enter');
    await expect(account).toContainText('Account',sceneWait);
    await online(page);
    await account.click();
    await expect(page.locator('.account-hero')).toContainText('p…@example.test');
    await page.getByText('Sign out',{exact:true}).click();
    await expect(account).toContainText('Sign in',sceneWait);
    await page.setViewportSize({width:1200,height:800});
    await page.locator('#language').selectOption('zh-CN');
    await expect(account).toContainText('登录',sceneWait);
    await account.click();
    await expect(page.getByText('邮箱验证码登录')).toBeVisible();
    await page.screenshot({path:info.outputPath('email-desktop.png')});
  }finally{await admin.close();await page.close();await app.close();}
});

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
  await page.addInitScript(mockClipboard);
  await enter(page);
  await expect(page.locator('#tools button')).toHaveText(['画册','工坊','社区','导航','好友']);
  await expect(page.locator('#tools .pixel-icon')).toHaveCount(5);
  await expect(page.locator('#friends')).toBeEnabled();
  await expect(page.locator('#more,#travel')).toHaveCount(0);
  await expect(page.locator('#copyRoom')).toContainText('点击复制');
  const first=new URL(page.url()).searchParams.get('city');
  expect(first).toMatch(/^\d{9}$/);
  await expect(page.locator('#roomNumber')).toHaveText(first);
  await expect(page.locator('#profileName')).toHaveText(await page.locator('.mine').innerText());
  await expect(page.locator('#roomInfo #mapName')).toHaveText('千灯山城');
  await expect(page.locator('#roomInfo #roomNumber')).toHaveText(first);
  await expect(page.locator('#roomInfo #matchAction')).toBeVisible();
  await expect(page.locator('#profile')).not.toContainText(first);
  await page.screenshot({path:info.outputPath('hud-desktop.png')});
  await page.locator('#navigate').click();
  await expect(page.locator('#title')).toHaveText('导航');
  await expect(page.locator('.nav-points button')).toHaveText(await page.locator('#pins .pin').evaluateAll(pins=>pins.map(p=>p.getAttribute('aria-label'))));
  await page.screenshot({path:info.outputPath('hud-navigation.png')});
  await page.locator('#close').click();
  await editCharacter(page);
  const name=page.getByRole('textbox',{name:'昵称'});
  await name.fill('纸鸢');
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(page.locator('#profileName')).toHaveText('纸鸢');
  await editCharacter(page);
  await expect(name).toHaveValue('纸鸢');
  await page.locator('#close').click();
  for(const width of [390,375,320]){
    await page.setViewportSize({width,height:844});
    const player=await page.locator('#profile').boundingBox(),roomInfo=await page.locator('#roomInfo').boundingBox();
    expect(player.y+player.height).toBeLessThan(roomInfo.y);
    expect(await page.locator('#roomInfo').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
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
  await asMember(page);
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
  for(const id of ['profile','navigate','album','free','game','roomDetails']){
    await page.locator('#'+id).click();
    if(id==='game')await expect(page.locator('.match-settings')).toBeVisible();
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
  await asMember(page);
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
  await editCharacter(page);
  await page.getByRole('button',{name:'上传角色'}).click();
  await page.locator('.skin-files input').setInputFiles('public/templates/avatar-actions.png');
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

test('聊天窗口展开时仅输入框聚焦会暂停行走，点击和触屏拖动能直接恢复移动',async({browser})=>{
  const page=await browser.newPage({locale:'zh-CN',hasTouch:true,viewport:{width:1440,height:750}});
  try{
    await enter(page,'/?city=studio&flat=1');
    const input=page.locator('#say'),panel=page.locator('#chatPanel');
    const x=async()=>parseFloat(await page.locator('.mine').evaluate(node=>node.style.left));
    await expect.poll(x).toBeGreaterThan(600);
    await page.locator('#chat').click();
    await expect(input).toBeFocused();
    const start=await x();
    await page.keyboard.type('wasd');
    await expect(input).toHaveValue('wasd');
    expect(await x()).toBe(start);
    await page.mouse.click(940,535);
    await expect(input).not.toBeFocused();
    await expect.poll(x).toBeGreaterThan(930);
    await expect(panel).toBeVisible();
    for(const key of ['a','ArrowLeft']){
      const before=await x();
      await page.keyboard.down(key);
      try{await expect.poll(x).toBeLessThan(before-15);}
      finally{await page.keyboard.up(key);}
    }
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    const before=await x();
    const touch=await page.context().newCDPSession(page);
    const drag=(type,x)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:515}]:[]});
    await drag('touchStart',800);
    await drag('touchMove',875);
    try{await expect.poll(x).toBeGreaterThan(before+20);}
    finally{await drag('touchEnd');}
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue('wasd');
    await expect(panel).toBeVisible();
  }finally{await page.close();}
});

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
  await page.screenshot({path:info.outputPath("originalPortrait.png")});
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
  await asMember(page);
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

test('动画入口按当前站位寻路和按 F，离开半径后收起提示',async({page})=>{
  await asMember(page);
  const map={version:1,name:'互动测试',width:1600,height:960,background:'bg.png',
    walk:[[[0,0],[1600,0],[1600,960],[0,960]]],spawn:{x:800,y:620},
    points:[{id:'ride',kind:'travel',label:'水母远航',x:800,y:620,r:80}],
    scene:{
      motions:[{id:'jelly',at:[0,2,0],animations:[{type:'orbit',radius:3.2,speed:1.2}]}],
      objects:[{kind:'cylinder',at:[0,2,0],size:[1.6,.6,1.6],motion:'jelly'}],
      markers:[{point:'ride',motion:'jelly',anchor:[0,2.6,0],box:[[-.8,1.7,-.8],[.8,2.3,.8]]}]
    }};
  const data=Buffer.from(packMap(map,{'bg.png':await readFile('public/examples/courtyard/court.png')}));
  const response=await page.request.post('/api/city/maps',{headers:{origin:process.env.OURWORLD_TEST_URL},data});
  expect(response.status()).toBe(201);
  await page.emulateMedia({reducedMotion:'reduce'});
  await enter(page,'/?city='+(await response.json()).id);
  const nearby=page.locator('#interact');
  await expect(nearby).toBeHidden();
  await page.locator('#pins [data-point=ride]').click();
  await expect(page.locator('#title')).toContainText('渡口',sceneWait);
  await page.locator('#close').click();
  await expect(nearby).toBeVisible();
  await page.keyboard.press('f');
  await expect(page.locator('#title')).toContainText('渡口');
  await page.locator('#close').click();
  await expect(nearby).toBeVisible();
  await page.emulateMedia({reducedMotion:'no-preference'});
  await expect(nearby).toBeHidden(sceneWait);
});

test('移动光源随动画从左向右照亮地面',async({page})=>{
  await asMember(page);
  await page.setViewportSize({width:960,height:600});
  const at=[0,1.2,0],motion='jelly';
  const map={version:1,name:'灯光测试',width:1600,height:960,background:'bg.png',
    walk:[[[0,0],[1600,0],[1600,960],[0,960]]],spawn:{x:800,y:620},points:[],
    scene:{
      camera:{distance:12,pitch:32,fov:42,lift:0,zOffset:0},
      environment:{sky:'#101010',sunPower:0,ambient:.12},
      motions:[{id:motion,at,animations:[{type:'path',mode:'pingpong',duration:4,points:[[-3,0,0],[3,0,0]]}]}],
      objects:[{kind:'box',at:[0,-.2,0],size:[24,.4,16],color:'#888888'},
        {kind:'cylinder',at,size:[.4,.2,.4],motion,glow:true}],
      lights:[{at,power:18,color:'#3399ff',motion}]
    }};
  const data=Buffer.from(packMap(map,{'bg.png':await readFile('public/examples/courtyard/court.png')}));
  const response=await page.request.post('/api/city/maps',{headers:{origin:process.env.OURWORLD_TEST_URL},data});
  expect(response.status()).toBe(201);
  await page.emulateMedia({reducedMotion:'reduce'});
  await enter(page,'/?city='+(await response.json()).id);
  // Sample the floor below the model, excluding the player and the glowing mesh.
  async function blueDifference(){
    const image=await page.screenshot({clip:{x:200,y:306,width:560,height:50}});
    return page.evaluate(async bytes=>{
      const img=new Image();img.src='data:image/png;base64,'+bytes;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=560;canvas.height=50;
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
      function blue(x){
        const pixels=ctx.getImageData(x,0,160,50).data;
        let sum=0;
        for(let i=0;i<pixels.length;i+=4)sum+=pixels[i+2]-pixels[i];
        return sum/(160*50);
      }
      return blue(0)-blue(400);
    },image.toString('base64'));
  }
  await expect.poll(blueDifference,sceneWait).toBeGreaterThan(25);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await expect.poll(blueDifference,sceneWait).toBeLessThan(-25);
});

test('小院自定义画框可挂画、换画、撤展并恢复初始画面',async({page},info)=>{
  await asMember(page);
  await enter(page);
  await page.locator('#workshop').click();
  await previewMap(page,'docs/creator-kit/Courtyard.owmap');
  await publish(page);
  await page.evaluate(()=>localStorage.setItem('ow-album-v1',JSON.stringify([
    {title:'朱红',pixels:'4'.repeat(1024)},{title:'靛蓝',pixels:'c'.repeat(1024)}
  ])));
  const pin=page.locator('#pins [data-point=sail]');
  await pin.click();
  await expect(page.locator('#title')).toHaveText('小帆船',sceneWait);
  await page.locator('#close').click();
  const snapshot=async name=>{
    const box=await pin.boundingBox();
    const clip={x:Math.round(box.x+box.width/2)-158,y:Math.round(box.y+box.height/2)-78,width:232,height:280};
    const png=await page.screenshot({clip,path:info.outputPath(name+'.png')});
    return page.evaluate(async data=>{
      const img=new Image();
      img.src='data:image/png;base64,'+data;
      await img.decode();
      const ctx=document.createElement('canvas').getContext('2d');
      ctx.drawImage(img,0,0);
      const [r,,b]=ctx.getImageData(92,82,1,1).data;
      return r-b;
    },png.toString('base64'));
  };
  const original=await snapshot('original');
  for(const [title,sign] of [['朱红',1],['靛蓝',-1]]){
    await page.locator('#album').click();
    await page.locator('.ink-album article').filter({hasText:title}).locator('[data-hang]').click();
    await page.locator('#body .destination').filter({hasText:'小帆船'}).click();
    await expect(page.locator('#notice')).toContainText(title);
    await expect.poll(async()=>sign*await snapshot(title)).toBeGreaterThan(60);
  }
  await pin.click();
  await expect(page.locator('#title')).toHaveText('靛蓝',sceneWait);
  await page.getByRole('button',{name:'取下作品'}).click();
  await expect(page.locator('#notice')).toContainText('画作已取下');
  await expect.poll(async()=>Math.abs(await snapshot('restored')-original)).toBeLessThan(35);
});

test('社区跨账号浏览三类作品，导入后可以换装和选词，撤回公开不影响副本',async({page,browser},info)=>{
  test.setTimeout(90000);
  const visitor=await browser.newPage({locale:'zh-CN',viewport:{width:375,height:812}});
  const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
  const share=async p=>{
    await click(p,'设为公开');
    await p.getByRole('alertdialog').getByText('设为公开').click();
    await expect(p.getByText('设为非公开',{exact:true})).toBeVisible();
  };
  try{
    await asMember(page);
    await asMember(visitor);
    const data={name:'小帆',color:'#fb8436',wearing:false,custom:JSON.parse(await readFile('public/templates/avatar-actions.json'))};
    const headers={origin:process.env.OURWORLD_TEST_URL};
    expect((await page.request.post('/api/city/me/appearance',{data,headers})).ok()).toBeTruthy();
    await enter(page,'/?city=studio&flat=1');
    await editCharacter(page);
    await click(page,'我的皮肤');
    await expect(page.locator('.skin-card .visibility-state')).toHaveText('非公开');
    await share(page);
    await click(page,'提交词集');
    await page.getByLabel('词集名称').fill('堤岸的动物');
    await page.getByLabel('词条',{exact:true}).fill('鸭子、青蛙、海鸥');
    await page.getByLabel('词集可见性').selectOption('private');
    await click(page,'发布词集');
    await expect(page.locator('.creation-list article')).toContainText('非公开');
    await share(page);
    await page.locator('.workshop-actions input[type=file]').setInputFiles('docs/creator-kit/Courtyard.owmap');
    await click(page,'确认上传');
    await expect(page.locator('.map-card map-snapshot img')).toBeVisible(sceneWait);
    await page.locator('#close').click();
    await enter(visitor,page.url());
    await visitor.locator('#community').click();
    const list=visitor.locator('.community-list');
    const search=visitor.getByPlaceholder('搜索作品名称');
    await search.fill('没有这张皮肤');
    await expect(list).toContainText('没有找到');
    await search.fill('小镇旅人');
    await expect(list.locator('canvas').first()).toHaveAttribute('width','64');
    await expect(list.locator('.report-link')).toHaveCount(0);
    await visitor.screenshot({path:info.outputPath('community-skins.png')});
    await click(visitor,'导入');
    await expect(list.getByText('已导入')).toBeDisabled();
    await click(visitor,'我的皮肤');
    await expect(visitor.locator('.skin-card .visibility-state')).toHaveText('非公开');
    await expect(visitor.locator('.skin-card')).toContainText('原作者 小帆');
    const saved=visitor.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/me/appearance'));
    await click(visitor,'穿戴');
    const body=(await saved).postDataJSON();
    expect(body.skinId).toBeTruthy();
    expect(body.custom).toBeUndefined();
    await expect(visitor.locator('.mine')).toHaveAttribute('data-skin','custom');
    await click(visitor,'设为公开');
    await visitor.getByRole('alertdialog').getByText('设为公开').click();
    await expect(visitor.locator('#body')).toContainText('已有相同动作的作品');
    await expect(list.locator('.community-entry')).toHaveCount(1);
    await expect(list).toContainText('原作者 小帆');
    await click(visitor,'我的皮肤');
    await click(visitor,'编辑动作');
    await visitor.getByLabel('每秒帧数').selectOption('12');
    const edited=visitor.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/me/appearance'));
    await click(visitor,'保存角色');
    const edit=(await edited).postDataJSON();
    expect(edit.custom.actions[0].fps).toBe(12);
    expect(edit.custom.sprite).toBeUndefined();
    await expect(visitor.locator('#dialog')).toBeHidden();
    await visitor.locator('#workshop').click();
    await click(visitor,'我的皮肤');
    await share(visitor);
    await click(visitor,'浏览公开皮肤');
    await expect(list.locator('.community-entry')).toHaveCount(2);
    await expect(list).toContainText('衍生自《小镇旅人》 · 小帆');
    await click(visitor,'我的皮肤');
    await click(visitor,'设为非公开');
    await expect(visitor.getByText('设为公开',{exact:true})).toBeVisible();
    await click(visitor,'浏览公开皮肤');
    await click(visitor,'公开词集');
    await search.fill('堤岸的动物');
    await expect(list).not.toContainText('青蛙');
    await click(visitor,'导入');
    await expect(list.getByText('已导入')).toBeDisabled();
    await click(visitor,'我的词集');
    await expect(visitor.locator('.creation-list article')).toContainText('堤岸的动物');
    await expect(visitor.locator('.creation-list article')).toContainText('非公开');
    await click(visitor,'浏览公开词集');
    await expect(visitor.locator('[data-section=sets]')).toHaveAttribute('aria-pressed','true');
    await visitor.setViewportSize({width:1100,height:900});
    await click(visitor,'公开地图');
    await search.fill('明亮小院');
    const card=list.locator('.map-preview').filter({has:visitor.locator('map-snapshot img')}).first();
    await expect(card).toBeVisible(sceneWait);
    await card.click();
    await expect(visitor.getByLabel('房间可见性')).toBeVisible();
    await visitor.screenshot({path:info.outputPath('community-maps.png')});
    await click(visitor,'创建并进入');
    await expect(visitor.locator('#mapName')).toHaveText('明亮小院',sceneWait);
    await online(visitor);
    await visitor.locator('#game').click();
    const selector=visitor.getByLabel('比赛词集');
    await expect(selector.locator('option').filter({hasText:'堤岸的动物'})).toHaveCount(1);
    await expect(selector.locator('option').filter({hasText:'堤岸的动物'})).toContainText('非公开');
    await page.locator('#workshop').click();
    for(const key of ['我的皮肤','我的词集']){
      await click(page,key);
      await click(page,'设为非公开');
      await expect(page.getByText('设为公开',{exact:true})).toBeVisible();
    }
    await expect(selector.locator('option').filter({hasText:'堤岸的动物'})).toHaveCount(1);
    await selector.selectOption({label:'非公开 · 堤岸的动物 · 中文 · 3 词'});
    await expect(selector).not.toHaveValue('system');
    await visitor.locator('#close').click();
    await visitor.locator('#community').click();
    await search.fill('小镇旅人');
    await expect(list).toContainText(/没有找到|还没有公开作品/);
    await click(visitor,'公开词集');
    await search.fill('堤岸的动物');
    await expect(list).toContainText(/没有找到|还没有公开作品/);
  }finally{await visitor.close();}
});

test('我的皮肤在工坊和账号共享，换装、导出、编辑不会丢失其他皮肤',async({page},info)=>{
  await asMember(page);
  await enter(page,'/?city=studio&flat=1');
  const open=()=>page.locator('#workshop').click();
  const library=()=>page.getByRole('button',{name:'我的皮肤'}).click();
  const upload=()=>page.getByRole('button',{name:'上传角色'}).click();
  const save=async()=>{
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(page.locator('#dialog')).not.toBeVisible();
  };
  await open();
  await library();
  await expect(page.locator('.creation-list')).toContainText('还没有保存自定义皮肤');
  await upload();
  await expect(page.getByLabel('皮肤可见性')).toBeHidden();
  await page.locator('.skin-files input').setInputFiles('public/templates/avatar-actions.json');
  await expect(page.locator('.styles .chosen')).toHaveAccessibleName('小镇旅人');
  await expect(page.getByLabel('皮肤可见性')).toHaveValue('private');
  await save();
  await open();
  await upload();
  await expect(page.locator('.skin-files button')).toBeEnabled();
  await page.locator('.skin-files input').setInputFiles('public/templates/avatar-actions-128.png');
  await expect(page.locator('.styles .chosen canvas')).toHaveAttribute('width','128');
  await page.getByLabel('皮肤可见性').selectOption('public');
  await save();
  await page.locator('#profile').click();
  await expect(page.locator('.account-overview .workshop-links b')).toHaveText(['0','0','2']);
  await library();
  const cards=page.locator('.skin-card');
  const first=cards.filter({hasText:'小镇旅人'});
  await expect(cards).toHaveCount(2);
  await expect(first.locator('canvas')).toHaveAttribute('width','64');
  await expect(cards.first().locator('canvas')).toHaveAttribute('width','128');
  await expect(cards.first().getByText('穿戴中')).toBeDisabled();
  await expect(cards.first().locator('.visibility-state')).toHaveText('公开');
  await expect(first.locator('.visibility-state')).toHaveText('非公开');
  const event=page.waitForEvent('download');
  await first.getByText('导出 JSON').click();
  expect(JSON.parse(await readFile(await (await event).path()))).toEqual(JSON.parse(await readFile('public/templates/avatar-actions.json')));
  await first.getByText('穿戴',{exact:true}).click();
  await expect(first.getByText('穿戴中')).toBeDisabled();
  await expect(page.locator('#profile canvas')).toHaveAttribute('width','64');
  await page.setViewportSize({width:360,height:800});
  await expect(cards.first().locator('canvas')).toHaveAttribute('width','128');
  expect(await page.locator('#body').evaluate(b=>b.scrollWidth<=b.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('skin-account-mobile.png')});
  await first.getByText('编辑动作').click();
  await page.getByLabel('动作名称').fill('打招呼');
  await page.getByLabel('行走帧率').selectOption('10');
  await save();
  await page.setViewportSize({width:1200,height:960});
  await open();
  await library();
  await expect(cards).toHaveCount(2);
  await expect(first.getByText('穿戴中')).toBeDisabled();
  await expect(first.locator('canvas')).toHaveAttribute('width','64');
  await expect(cards.first().locator('canvas')).toHaveAttribute('width','128');
  await page.screenshot({path:info.outputPath('skin-workshop.png')});
  await first.getByText('编辑动作').click();
  await expect(page.getByLabel('动作名称')).toHaveValue('打招呼');
  await expect(page.getByLabel('行走帧率')).toHaveValue('10');
});

test('角色由工坊上传，独立浏览器登录同一账号后恢复造型和动作',async({page,browser},info)=>{
  const google={authorize:(uri,state)=>uri+'?code=test&state='+state,
    identify:async()=>({subject:'shared-character',label:'Google'})};
  const app=await createWorldServer({persistenceDir:false,auth:{secret:'character-test-'.repeat(3),google}});
  const other=await browser.newPage({locale:'zh-CN',viewport:{width:360,height:800}});
  try{
    const {port}=await app.listen(0,'127.0.0.1');
    const url='http://127.0.0.1:'+port;
    const login=async target=>{
      await enter(target,url+'/?city=studio&flat=1');
      await target.locator('#profile').click();
      await target.getByText('使用 Google 账号登录').click();
      await expect(target.locator('#profile small')).toHaveText('账号',sceneWait);
      await online(target);
    };
    await login(page);
    await editCharacter(page);
    await page.getByLabel('昵称',{exact:true}).fill('青岚');
    await page.getByRole('button',{name:'上传角色'}).click();
    await expect(page.locator('#title')).toHaveText('创作工坊');
    await expect(page.getByLabel('昵称',{exact:true})).toHaveValue('青岚');
    await page.locator('.skin-files input').setInputFiles('public/templates/avatar-actions.json');
    await expect(page.locator('.styles .chosen')).toHaveAccessibleName('小镇旅人');
    await page.screenshot({path:info.outputPath('character-workshop.png')});
    await page.locator('.action-editor summary').click();
    await page.getByLabel('动作名称').fill('打招呼');
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
    await login(other);
    await expect(other.locator('.mine')).toHaveAttribute('data-skin','custom');
    await expect(other.locator('.mine')).toHaveText('青岚');
    await expect.poll(()=>image(other.locator('#profile canvas'))).toBe(await image(page.locator('#profile canvas')));
    await other.locator('#workshop').click();
    await other.getByRole('button',{name:'上传角色'}).click();
    await expect(other.locator('.styles .chosen')).toHaveAccessibleName('小镇旅人');
    await other.screenshot({path:info.outputPath('character-mobile.png')});
    expect(await other.locator('#body').evaluate(b=>b.scrollWidth<=b.clientWidth)).toBe(true);
    await other.locator('.action-editor summary').click();
    await expect(other.getByLabel('动作名称')).toHaveValue('打招呼');
    await other.getByRole('button',{name:'旅人 3',exact:true}).click();
    await other.getByRole('button',{name:'保存角色'}).click();
    await expect(other.locator('.mine')).toHaveAttribute('data-skin','builtin');
    await page.reload();await online(page);
    await editCharacter(page);
    await expect(page.locator('.styles .chosen')).toHaveAccessibleName('旅人 3');
    await expect(page.getByRole('button',{name:'小镇旅人'})).toBeVisible();
  }finally{await other.close();await app.close();}
});

test('旧皮肤首次读取自动升级，导入和编辑保留透明格、12 帧与各方向帧率',async({page})=>{
  await asMember(page);
  const {account}=await (await page.request.get('/api/auth/session')).json();
  await enter(page,'/?city=studio&flat=1');
  const key='ow-avatar:'+account.id;
  const old=await page.evaluate(key=>{
    const canvas=document.createElement('canvas');
    canvas.width=448;canvas.height=704;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ff0000';
    for(const [col,row] of [[0,2],[1,2],[3,2],[0,10],[1,10],[2,10]]){
      ctx.fillRect(col*64+12,row*64+12,40,40);
    }
    const value=JSON.stringify({name:'旧旅人',version:3,columns:7,rows:11,frameWidth:64,frameHeight:64,
      actions:[{name:'挥手',frames:2,fps:5,loops:3}],sprite:canvas.toDataURL()});
    localStorage.setItem(key,value);
    return value;
  },key);
  await page.reload();await online(page);
  await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
  const saved=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  expect(saved).toMatchObject({version:4,columns:12,rows:17,name:'旧旅人',actions:JSON.parse(old).actions});
  const alpha=async sprite=>page.evaluate(async sprite=>{
    const img=new Image();img.src=sprite;await img.decode();
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
    return Array.from({length:c.height/64},(_,row)=>Array.from({length:12},(_,col)=>
      ctx.getImageData(col*64+32,row*64+32,1,1).data[3]));
  },sprite);
  const cells=await alpha(saved.sprite);
  expect(cells[0].every(n=>!n)).toBe(true);
  expect(cells[2].slice(0,3)).toEqual([255,0,0]);
  expect(cells[10].slice(0,4)).toEqual([255,255,0,0]);
  expect(cells[16].slice(0,4)).toEqual([255,255,0,0]);
  expect(await page.locator('#profile canvas').evaluate(c=>c.getContext('2d').getImageData(32,32,1,1).data[3])).toBe(255);
  await editCharacter(page);
  await page.getByRole('button',{name:'上传角色'}).click();
  await page.locator('.skin-files input').setInputFiles({name:'old.json',mimeType:'application/json',buffer:Buffer.from(old)});
  await page.locator('.action-editor summary').click();
  await expect(page.getByLabel('动作名称')).toHaveValue('挥手');
  await page.getByLabel('待机帧率').selectOption('6');
  await page.getByLabel('方向',{exact:true}).selectOption('right');
  await page.getByLabel('行走帧率').selectOption('12');
  const strip=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=768;c.height=64;
    c.getContext('2d').fillRect(0,0,768,64);
    return c.toDataURL().split(',')[1];
  });
  await page.locator('.action-editor input[type=file]').setInputFiles({name:'跳跃.png',mimeType:'image/png',buffer:Buffer.from(strip,'base64')});
  await expect(page.getByLabel('帧数',{exact:true})).toHaveValue('12');
  const download=async()=>{
    const event=page.waitForEvent('download');
    await page.getByRole('button',{name:'导出 JSON'}).click();
    return JSON.parse(await readFile(await (await event).path()));
  };
  const full=await download();
  expect(full.fps).toMatchObject({idle:{down:6,up:6},walk:{right:12,left:10}});
  expect(full.actions[1].frames).toBe(12);
  expect((await alpha(full.sprite))[17][11]).toBe(255);
  await page.getByLabel('帧数',{exact:true}).selectOption('3');
  const short=await download();
  expect((await alpha(short.sprite))[17]).toEqual([255,255,255,0,0,0,0,0,0,0,0,0]);
});

test('64 像素模板可导入，删空动作后可导出基础图和角色包',async({page})=>{
  await asMember(page);
  await enter(page,'/?city=studio&flat=1');
  await editCharacter(page);
  await page.getByRole('button',{name:'上传角色'}).click();
  const upload=page.locator('.skin-files input');
  await expect(page.locator('.skin-files a')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'下载创作工具包'})).toHaveCount(1);
  await upload.setInputFiles('public/templates/action-wave.png');
  await expect(page.locator('#notice')).toContainText('64 × 64');
  await upload.setInputFiles('public/templates/avatar-actions.json');
  await expect(page.locator('.styles .chosen')).toHaveAccessibleName('小镇旅人');
  await page.locator('.action-editor summary').click();
  await expect(page.getByLabel('动作名称')).toHaveValue('招手');
  for(let i=0;i<3;i++)await page.getByRole('button',{name:'删除动作'}).click();
  await expect(page.locator('.action-editor summary')).toContainText('0 / 8');
  async function download(format){
    const event=page.waitForEvent('download');
    await page.getByRole('button',{name:'导出 '+format,exact:true}).click();
    return readFile(await (await event).path());
  }
  const png=await download('PNG');
  expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([768,1024]);
  const pack=JSON.parse(await download('JSON'));
  expect(pack).toMatchObject({version:4,frameWidth:64,frameHeight:64,columns:12,rows:16,actions:[]});
  expect(pack.sprite).toBe('data:image/png;base64,'+png.toString('base64'));
});

test('128 像素皮肤开放使用，动作按原尺寸编辑、导出、导入并跨地图保留',async({page})=>{
  await asMember(page);
  await page.setViewportSize({width:360,height:800});
  await enter(page,'/?city=studio&flat=1');
  await editCharacter(page);
  await page.getByRole('button',{name:'上传角色'}).click();
  const upload=page.locator('.skin-files input');
  await expect(page.locator('.character-upload')).toContainText('AVATAR.md');
  await upload.setInputFiles('public/templates/avatar-actions-128.png');
  await expect(page.locator('.styles .chosen canvas')).toHaveAttribute('width','128');
  await page.locator('.action-editor summary').click();
  const add=page.locator('.action-editor input[type=file]');
  await add.setInputFiles('public/templates/action-wave.png');
  await expect(page.locator('#notice')).toContainText('128 × 128');
  const download=async name=>{
    const event=page.waitForEvent('download');
    await page.getByRole('button',{name,exact:true}).click();
    return readFile(await (await event).path());
  };
  const strip=await download('导出单行动作');
  expect([strip.readUInt32BE(16),strip.readUInt32BE(20)]).toEqual([1536,128]);
  await add.setInputFiles({name:'高清招手.png',mimeType:'image/png',buffer:strip});
  await expect(page.getByLabel('动作名称')).toHaveValue('高清招手');
  await expect(page.getByLabel('帧数',{exact:true})).toHaveValue('7');
  const json=await download('导出 JSON');
  const pack=JSON.parse(json);
  expect(pack).toMatchObject({version:4,frameWidth:128,frameHeight:128,columns:12,rows:20});
  const png=Buffer.from(pack.sprite.slice(22),'base64');
  expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([1536,2560]);
  await upload.setInputFiles({name:'高清.json',mimeType:'application/json',buffer:json});
  await expect(page.locator('.action-editor')).not.toHaveAttribute('open');
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
  await enter(page,'/?city=lamplight&flat=1');
  await expect(page.locator('#profile canvas')).toHaveAttribute('width','128');
  await page.locator('#emote').click();
  await page.getByRole('button',{name:'高清招手',exact:true}).click();
  await expect(page.locator('.mine')).toHaveAttribute('data-action','高清招手');
});

test('128 像素皮肤的 Plus 限制实时生效，到期保留本机文件，续期后可重选',async({page})=>{
  const {auth,login}=testLogin(),adminIds=new Set();
  const app=await createWorldServer({persistenceDir:false,auth,simulation:true,adminIds});
  try{
    const {port}=await app.listen(0,'127.0.0.1');
    const url='http://127.0.0.1:'+port;
    const id=await loginPage(login,url,page,'13800000002');
    adminIds.add(id);
    const change=async data=>{
      const res=await page.request.post(url+'/api/city/admin',{headers:{origin:url},data:{id,...data}});
      expect(res.status()).toBe(200);
    };
    const grant=()=>change({action:'grant',until:null,days:1});
    await enter(page,url+'/?city=studio&flat=1');
    await editCharacter(page);
    await page.getByRole('button',{name:'上传角色'}).click();
    const upload=page.locator('.skin-files input');
    const hint=page.locator('#body').getByText('128 × 128 角色需要 Plus 会员');
    await upload.setInputFiles('public/templates/avatar-actions-128.png');
    await expect(page.locator('#notice')).toContainText('Plus');
    await expect(page.locator('.styles canvas[width="128"]')).toHaveCount(0);
    await grant();
    await expect(hint).toBeHidden();
    await upload.setInputFiles('public/templates/avatar-actions-128.png');
    await expect(page.locator('.styles .chosen canvas')).toHaveAttribute('width','128');
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
    const {plan}=await (await page.request.get(url+'/api/city/me/creations')).json();
    await change({action:'expire',until:plan.until,expected:[]});
    await expect(page.locator('.mine')).toHaveAttribute('data-skin','builtin');
    await expect(page.locator('#profile canvas')).toHaveAttribute('width','64');
    await page.reload();
    await online(page);
    await editCharacter(page);
    const saved=page.getByRole('button',{name:'自定义旅人'});
    await expect(saved).toBeDisabled();
    await grant();
    await saved.click();
    await expect(page.locator('.styles .chosen canvas')).toHaveAttribute('width','128');
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
  }finally{await app.close();}
});

test('同房皮肤按需下载一次，头像与场景复用，改名、刷新和换房不重复下载',async({page,browser})=>{
  const {auth,login}=testLogin();
  const app=await createWorldServer({persistenceDir:false,auth});
  const requests=[];
  app.http.on('request',req=>{
    if(req.url.startsWith('/api/city/skins/'))requests.push(req.url);
  });
  const guest=await browser.newPage();
  try{
    const {port}=await app.listen(0,'127.0.0.1');
    const url='http://127.0.0.1:'+port;
    const id=await loginPage(login,url,page);
    const avatar=JSON.parse(await readFile('public/templates/avatar-actions.json'));
    await page.addInitScript(({id,avatar})=>localStorage.setItem('ow-avatar:'+id,JSON.stringify(avatar)),{id,avatar});
    await enter(page,url+'/?city=studio&flat=1');
    await expect(page.locator('.mine')).toHaveAttribute('data-skin','custom');
    expect(requests).toHaveLength(0);
    await enter(guest,page.url());
    const portrait=guest.locator('#playerList li canvas').first();
    const expected=await image(page.locator('#profile canvas'));
    await expect.poll(()=>image(portrait)).toBe(expected);
    expect(requests).toHaveLength(1);
    await editCharacter(page);
    await page.getByLabel('昵称',{exact:true}).fill('小青');
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(guest.locator('#playerList')).toContainText('小青');
    await expect.poll(()=>image(portrait)).toBe(expected);
    await guest.reload();
    await online(guest);
    await expect.poll(()=>image(portrait)).toBe(expected);
    expect(requests).toHaveLength(1);
    await enter(page,url+'/?city=lantern&flat=1');
    await enter(guest,page.url());
    await expect.poll(()=>image(portrait)).toBe(expected);
    expect(requests).toHaveLength(1);
    await editCharacter(page);
    await page.getByRole('button',{name:'上传角色'}).click();
    await page.locator('.skin-files input').setInputFiles('public/templates/avatar-actions-128.png');
    await expect(page.locator('.styles .chosen canvas')).toHaveAttribute('width','128');
    await page.getByRole('button',{name:'保存角色'}).click();
    await expect(portrait).toHaveAttribute('width','128');
    expect(new Set(requests).size).toBe(2);
    expect(requests).toHaveLength(2);
  }finally{await guest.close();await app.close();}
});

test('同一玩家在两个房间之间实时同步换装与动作设置',async({page,context})=>{
  await asMember(page);
  test.setTimeout(85000);
  await enter(page,'/?city=studio&flat=1');
  const other=await context.newPage();
  await enter(other,'/?city=lamplight&flat=1');
  const mine=other.locator('.mine');
  await expect(mine).toHaveText(await page.locator('.mine').textContent());
  await editCharacter(page);
  await expect(page.locator('.styles canvas[width="64"][height="64"]')).toHaveCount(6);
  await page.getByRole('button',{name:'旅人 2',exact:true}).click();
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(page.locator('#body .styles')).not.toBeVisible();
  await expect(mine).toHaveAttribute('data-skin','builtin');
  await expect.poll(()=>image(other.locator('#profile canvas'))).toBe(await image(page.locator('#profile canvas')));
  for(const name of ['你好','大家好']){
    await other.locator('#emote').click();
    await expect(other.locator('#posePanel')).toBeVisible();
    await editCharacter(page);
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
  await editCharacter(page);
  await page.getByRole('button',{name:'旅人 1',exact:true}).click();
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect.poll(()=>image(other.locator('#profile canvas'))).toBe(await image(page.locator('#profile canvas')));
});

test('皮肤跨地图一致，自定义动作随皮肤保存、同房播放并在移动时中断',async({page,browser})=>{
  await asMember(page);
  test.setTimeout(95000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await enter(page);
  const portrait=()=>image(page.locator('#profile canvas'));
  const originalPortrait=await portrait();
  await openHarbor(page);
  await createFromMap(page,'雾灯镇');
  await expect(page.locator('#mapName')).toHaveText('雾灯镇');
  await expect.poll(portrait).toBe(originalPortrait);
  await editCharacter(page);
  await expect(page.locator('.styles canvas[width="64"][height="64"]')).toHaveCount(6);
  const selection=page.getByRole('button',{name:'旅人 3',exact:true});
  const selectedPortrait=await image(selection.locator('canvas'));
  await selection.click();
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(page.locator('.mine')).toHaveAttribute('data-skin','builtin');
  await expect.poll(portrait).toBe(selectedPortrait);
  expect(selectedPortrait).not.toBe(originalPortrait);
  await enter(page,'/?city=studio');
  await expect.poll(portrait).toBe(selectedPortrait);
  await page.keyboard.press('b');
  await page.getByRole('button',{name:'编辑我的动作'}).click();
  const strip=await page.evaluate(async()=>{
    const img=new Image();img.src='/templates/avatar-actions.png';await img.decode();
    const c=document.createElement('canvas');c.width=192;c.height=64;
    c.getContext('2d').drawImage(img,0,-18*64);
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
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('ow-avatar:')))).actions[3]))
    .toEqual({name:'送你一颗心',frames:3,fps:2,loops:4});
  await enter(page,'/?city=lamplight');
  await expect.poll(portrait).toBe(selectedPortrait);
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

async function registerPlayers(...pages){
  for(const p of pages){
    if(!await p.locator('.match-settings').isVisible())await p.locator('#game').click();
    const settings=p.locator('.match-settings');
    await settings.getByRole('button',{name:/^(参加比赛|Join game)$/}).click();
    await expect(settings.getByRole('button',{name:/^(取消参赛|Leave game)$/})).toBeVisible();
  }
}

test('地图比赛大屏仅开赛时显示，中途进房可互动，结束时移除',async({page,browser},info)=>{
  test.setTimeout(120000);
  await asMember(page);
  const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  const {map,files}=unpackMap(kit['Station.owmap']);
  const screen=map.scene.objects.find(o=>o.kind==='gameFrame');
  screen.at[1]+=.45;
  screen.float={rise:.2,speed:1.2};
  const response=await page.request.post('/api/city/maps',{
    headers:{origin:process.env.OURWORLD_TEST_URL},data:Buffer.from(packMap(map,files))
  });
  expect(response.status()).toBe(201);
  const errors=[];
  const guest=await browser.newPage(),late=await browser.newPage();
  for(const p of [page,guest,late])p.on('pageerror',error=>errors.push(error.message));
  const nearby=p=>p.locator('#interact[title*="秒"]');
  async function checkNavigation(count){
    await page.locator('#navigate').click();
    await expect(page.locator('.nav-points [data-kind=travel]')).toBeVisible();
    await expect(page.locator('.nav-points [data-kind=board]')).toHaveCount(count);
    await page.locator('#close').click();
  }
  try{
    await enter(page,'/?city='+(await response.json()).id);
    await enter(guest,page.url());
    await checkNavigation(0);
    await registerPlayers(page,guest);
    await expect(nearby(page)).toHaveCount(0);
    await page.locator('[data-match]').click();
    for(const p of [page,guest])await expect(nearby(p)).toBeVisible(sceneWait);
    await checkNavigation(1);
    await enter(late,page.url());
    await expect(nearby(late)).toBeVisible(sceneWait);
    await late.screenshot({path:info.outputPath('station-match.png')});
    await late.keyboard.press('f');
    await expect(late.locator('.ink-studio')).toBeVisible();
    await page.locator('#game').click();
    await page.locator('[data-match]').click();
    for(const p of [page,guest,late]){
      await expect(p.locator('#roomStatus')).toContainText('等待中');
      await expect(nearby(p)).toHaveCount(0);
      await expect(p.locator('.ink-studio')).toHaveCount(0);
    }
    await checkNavigation(0);
    await page.screenshot({path:info.outputPath('station-idle.png')});
    expect(errors).toEqual([]);
  }finally{await guest.close();await late.close();}
});

test('未报名的房主可开赛旁观，比赛全程只读，结束后恢复发言',async({page,browser},info)=>{
  await page.setViewportSize({width:375,height:812});
  await enter(page,'/?city=studio&flat=1');
  const a=await browser.newPage(),b=await browser.newPage();
  try{
    for(const p of [a,b])await enter(p,page.url());
    await expect(page.locator('#roomStatus')).toContainText('等待中');
    await page.locator('#game').click();
    await expect(page.locator('[data-match]')).toBeDisabled();
    await registerPlayers(a,b);
    await page.locator('[data-match]').click();
    await expect(page.locator('#roomStatus')).toContainText('比赛中 · 旁观者');
    await expect(page.locator('#matchCounts span')).toHaveText(['参赛 2','旁观 1']);
    await expect(page.locator('#matchAction')).toHaveText('观看比赛');
    await expect(a.locator('#matchAction')).toHaveText('打开画桌');
    await page.screenshot({path:info.outputPath('spectator.png')});
    await page.locator('#chat').click();
    await expect(page.locator('#say')).toBeDisabled();
    await page.locator('#closeChat').click();
    await page.locator('#matchAction').click();
    await expect(page.locator('.ink-options button')).toHaveCount(0);
    for(const p of [a,b])await p.locator('#interact[title*="秒"]').click();
    const choice=a.locator('.ink-options button').first();
    const word=await choice.innerText();
    await choice.click();
    await canvas(a).click();
    await expect.poll(()=>image(canvas(page))).toBe(await image(canvas(a)));
    await expect(page.locator('.ink-studio #say')).toBeDisabled();
    await expect(page.locator('.ink-seats span')).toHaveCount(2);
    await b.locator('#say').fill(word);
    await b.locator('#say').press('Enter');
    await expect(page.locator('.ink-caption')).toContainText('猜中了');
    await expect(page.locator('.ink-studio #say')).toBeDisabled();
    await page.locator('#close').click();
    await page.locator('#game').click();
    await page.locator('[data-match]').click();
    await expect(page.locator('#roomStatus')).toContainText('等待中');
    await expect(page.locator('#matchAction')).toHaveText('参加比赛');
    await expect(a.locator('#matchAction')).toHaveText('取消参赛');
    await page.locator('#chat').click();
    await expect(page.locator('#say')).toBeEnabled();
  }finally{await a.close();await b.close();}
});

test('画师手动保存猜词中和揭晓后的画作，猜中不会自动写画册', async ({page, browser},info) => {
  test.setTimeout(120000);
  await enter(page);
  // Separate browser storage so that the artist's album stays private.
  const guest = await browser.newPage({viewport:{width:1280,height:720}});
  try {
    await enter(guest, page.url());
    await expect(guest.locator('#actions #game')).toBeVisible();
    await expect(page.locator('#actions #game')).toHaveText('你画我猜');
    await expect(page.locator('#roomInfo')).not.toContainText('你画我猜');
    await page.locator('#roomDetails').click();
    await page.getByLabel('房间人数上限').selectOption('2');
    await expect(guest.locator('#presence')).toContainText('2 / 2');
    await page.locator('#close').click();
    await registerPlayers(page,guest);
    await page.locator('[data-match]').click();
    for(const p of [page,guest]){
      await expect(p.locator('#interact')).toHaveAttribute('title',/选词/);
      await expect(p.locator('#interact')).toContainText('你画我猜');
    }
    await expect(page.locator('#interact')).toHaveAttribute('title',/轮到你选词/);
    await expect(guest.locator('#interact')).not.toHaveAttribute('title',/轮到你|点击/);
    await expect(guest.locator('#dialog')).not.toBeVisible();
    await guest.screenshot({path:info.outputPath('monitor.png')});
    await page.locator('#interact').click();
    const choice = page.locator('.ink-options button').first();
    await expect(choice).toBeVisible();
    const word = await choice.innerText();
    await choice.click();
    await expect(guest.locator('#interact')).toHaveAttribute('title',new RegExp(word.length+' 个字'));
    await guest.mouse.click(600,245);
    const answer = guest.locator('#say');
    await expect(answer).toBeVisible();
    await expect(guest.locator('.ink-caption')).toContainText(word.length + ' 个字');
    await expect(guest.locator('.ink-options')).toHaveCount(0);
    await expect(page.locator('.ink-studio #say')).toBeDisabled();
    await expect(page.locator('#chatPanel form button')).toBeDisabled();
    await answer.fill('看起来像小船');
    await answer.press('Enter');
    const log=page.locator('.ink-studio #messages');
    await expect(log).toContainText('看起来像小船');
    await expect(log.locator('p').last()).toBeInViewport();

    const blank = await image(canvas(guest));
    await page.getByRole('button',{name:'夜蓝',exact:true}).click();
    const grid = page.getByRole('button',{name:'网格',exact:true});
    await grid.click();
    await expect(grid).toHaveAttribute('aria-pressed','true');
    await expect(guest.locator('.ink-paper.gridded')).toHaveCount(0);
    await page.screenshot({path:info.outputPath('palette-desktop.png')});
    await canvas(page).click();
    const painted = await image(canvas(page));
    expect(painted).not.toBe(blank);
    await expect.poll(() => image(canvas(guest))).toBe(painted);
    await expect(guest.locator('[data-save]')).toHaveCount(0);
    expect(await page.evaluate(()=>localStorage.getItem('ow-album-v1'))).toBeNull();
    await page.locator('[data-save]').click();
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ow-album-v1')).length)).toBe(1);
    await page.keyboard.press('Control+z');
    expect(await image(canvas(page))).toBe(blank);
    await expect.poll(() => image(canvas(guest))).toBe(blank);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(() => image(canvas(guest))).toBe(painted);
    await grid.click();
    await expect(grid).toHaveAttribute('aria-pressed','false');
    expect(await image(canvas(page))).toBe(painted);
    // A sailboat drawn via the normal tools makes the live display and the
    // perspective change visible in screenshots from the second browser.
    const box=await canvas(page).boundingBox();
    const move=(x,y)=>page.mouse.move(box.x+(x+.5)*box.width/32,box.y+(y+.5)*box.height/32);
    async function stroke(points){
      await move(...points[0]);
      await page.mouse.down();
      for(const point of points.slice(1))await move(...point);
      await page.mouse.up();
    }
    await stroke([[4,21],[28,21],[23,26],[9,26],[4,21]]);
    await stroke([[16,21],[16,4],[6,17],[16,17]]);
    await stroke([[18,7],[25,17],[18,17],[18,7]]);
    await page.locator('[data-tool=fill]').click();
    for(const [color,x,y] of [['珊瑚红',12,14],['金黄',20,14],['湖蓝',15,23]]){
      await page.getByRole('button',{name:color,exact:true}).click();
      await move(x,y);
      await page.mouse.down();await page.mouse.up();
    }
    const finalImage=await image(canvas(page));
    expect(finalImage).not.toBe(painted);
    await guest.locator('#close').click();
    await page.locator('#close').click();
    await expect(guest.locator('#interact')).toBeVisible();
    await page.locator('#chat').click();
    await expect(page.locator('#say')).toBeDisabled();
    await page.locator('#closeChat').click();
    await expect(page.locator('#interact')).not.toHaveAttribute('title',/轮到你|点击/);
    await expect(guest.locator('#interact')).toHaveAttribute('title',/画师/);
    await guest.screenshot({path:info.outputPath('scene-match.png')});
    await guest.keyboard.press('e');
    await guest.keyboard.press('e');
    await guest.waitForTimeout(900);
    await guest.screenshot({path:info.outputPath('side-match.png')});
    await guest.keyboard.press('r');
    await guest.setViewportSize({width:390,height:844});
    await guest.waitForTimeout(1000);
    await guest.screenshot({path:info.outputPath('phone-match.png')});
    await page.locator('#interact').click();
    expect(await image(canvas(page))).toBe(finalImage);
    await expect(log).toContainText('看起来像小船');
    await guest.locator('#chat').click();
    await answer.fill(word);
    await answer.press('Enter');
    await expect(page.locator('.ink-caption')).toContainText('猜中了');
    await expect(log.locator('p').last().locator('span')).toHaveText(word);
    await expect(page.locator('.ink-studio #say')).toBeEnabled();
    await expect(page.locator('#chatPanel form button')).toBeEnabled();
    await guest.locator('#closeChat').click();
    await guest.locator('#interact').click();
    await expect(guest.locator('.ink-caption')).toContainText(word);
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ow-album-v1')).length)).toBe(1);
    await page.locator('[data-save]').click();
    await page.locator('[data-save]').click();
    for (const p of [page, guest]) await p.locator('#close').click();
    await guest.locator('#album').click();
    await expect(guest.locator('.ink-empty')).toContainText('还没有作品');

    await page.reload();
    await online(page);
    await page.locator('#album').click();
    await expect(page.locator('.ink-album article b')).toHaveText([word,word]);
    expect(await image(page.locator('.ink-album canvas').first())).toBe(finalImage);
    expect(await image(page.locator('.ink-album canvas').last())).toBe(painted);
  } finally {
    await guest.close();
  }
});

test.describe('手机画室', () => {
  test.use({viewport:{width:390,height:844}, hasTouch:true});

  test('画册单删和批量删除需确认，保留未选作品、其他窗口新增作品与草稿',async({page})=>{
    await enter(page,'/?city=studio&flat=1');
    await page.evaluate(()=>{
      const items=['甲','乙','丙','丁'].map((title,i)=>({title,pixels:String(i+1).repeat(1024)}));
      localStorage.setItem('ow-album-v1',JSON.stringify(items));
      localStorage.setItem('ow-draft-v1',JSON.stringify(items[0]));
    });
    await page.locator('#album').tap();
    const cards=page.locator('.ink-album article');
    const titles=cards.locator('b');
    await cards.first().locator('[data-delete]').tap();
    const prompt=page.getByRole('alertdialog');
    await expect(prompt).toContainText('甲');
    await prompt.getByText('取消').tap();
    await expect(cards).toHaveCount(4);
    await cards.first().locator('[data-delete]').tap();
    await prompt.getByText('确认删除').tap();
    await expect(titles).toHaveText(['乙','丙','丁']);
    await page.getByText('全选',{exact:true}).tap();
    await cards.nth(1).locator('canvas').tap();
    const remove=page.locator('[data-delete-selected]');
    await expect(remove).toContainText('2');
    await remove.tap();
    await expect(prompt).toContainText('2 幅');
    await page.evaluate(()=>{
      const items=JSON.parse(localStorage.getItem('ow-album-v1'));
      items.unshift({title:'戊',pixels:'5'.repeat(1024)});
      localStorage.setItem('ow-album-v1',JSON.stringify(items));
    });
    await prompt.getByText('确认删除').tap();
    await expect(titles).toHaveText(['戊','丙']);
    await page.reload();await online(page);
    await page.locator('#album').tap();
    await expect(titles).toHaveText(['戊','丙']);
    await page.getByText('全选',{exact:true}).tap();
    await remove.tap();await prompt.getByText('确认删除').tap();
    await expect(page.locator('.ink-empty')).toContainText('还没有作品');
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ow-draft-v1')).title)).toBe('甲');
  });

  test('触控涂鸦、撤销和重做、草稿恢复、画册续画与导出', async ({page},info) => {
    await enter(page);
    await page.screenshot({path:info.outputPath('doodle-mobile.png')});
    await page.getByRole('button',{name:'涂鸦',exact:true}).tap();
    await expect(page.locator('#title')).toHaveText('涂鸦');
    const paper = canvas(page);
    await expect(paper).toBeVisible();
    const swatches = page.locator('.ink-palette button');
    await expect(swatches).toHaveCount(40);
    expect(await swatches.evaluateAll(items=>new Set(items.map(b=>getComputedStyle(b).backgroundColor)).size)).toBe(40);
    await swatches.last().tap();
    await expect(swatches.last()).toHaveAccessibleName('深紫');
    await expect(swatches.last()).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('[data-save]')).toBeInViewport({ratio:0.95});
    await page.screenshot({path:info.outputPath('palette-mobile.png')});
    const blank = await image(paper);
    const grid = page.getByRole('button',{name:'网格',exact:true});
    const overlay = () => paper.evaluate(c=>getComputedStyle(c.parentElement,'::after').backgroundImage);
    await expect(grid).toHaveAttribute('aria-pressed','false');
    await grid.tap();
    await expect(grid).toHaveAttribute('aria-pressed','true');
    expect(await overlay()).toContain('linear-gradient');
    await page.screenshot({path:info.outputPath('grid-mobile.png')});
    await paper.tap();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ow-draft-v1'))?.pixels)).toContain('D');
    const dot = await image(paper);
    expect(dot).not.toBe(blank);
    await grid.tap();
    expect(await overlay()).toBe('none');
    expect(await image(paper)).toBe(dot);
    await page.locator('[data-op="undo"]').tap();
    expect(await image(paper)).toBe(blank);
    await page.locator('[data-op="redo"]').tap();
    expect(await image(paper)).toBe(dot);
    const name = page.getByRole('textbox', {name:'作品名称'});
    await name.pressSequentially('ink');
    await name.press('Control+z');
    await expect(name).toHaveValue('');
    expect(await image(paper)).toBe(dot);
    await paper.tap({position:{x:10,y:10}});
    await page.keyboard.press('Control+z');
    expect(await image(paper)).toBe(dot);
    await page.keyboard.press('Meta+z');
    expect(await image(paper)).toBe(blank);
    await page.keyboard.press('Control+y');
    expect(await image(paper)).toBe(dot);
    await name.fill('一粒墨');
    await page.reload();
    await online(page);
    await page.locator('#free').tap();
    await expect(name).toHaveValue('一粒墨');
    expect(await image(paper)).toBe(dot);
    await grid.tap();
    await page.locator('[data-save]').tap();
    await page.locator('#close').tap();
    await page.locator('#album').tap();
    await expect(page.locator('.ink-album article b')).toHaveText('一粒墨');
    const downloaded = page.waitForEvent('download');
    await page.locator('[data-png]').tap();
    const png = await downloaded;
    expect(png.suggestedFilename()).toBe('一粒墨.png');
    expect((await readFile(await png.path())).toString('base64')).toBe(dot.split(',')[1]);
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
  const viewer=await browser.newPage();
  const errors = [];
  try {
    for (const p of pages) {
      p.on('pageerror',e=>errors.push(e.message));
      await enter(p,'/?city=studio&flat=1');
    }
    await page.locator('#game').click();
    await expect(page.locator('[name=mode] option')).toHaveCount(2);
    await page.locator('[name=mode]').selectOption('relay');
    await expect(page.locator('.match-roster')).toContainText('0 / 8');
    await expect(page.locator('#presence')).toContainText('3 / 20');
    await registerPlayers(...pages);
    await page.locator('[data-match]').click();
    await expect(page.locator('#roomStatus')).toContainText('比赛中');
    await enter(viewer,page.url());
    await viewer.locator('#interact[title*="秒"]').click();
    await expect(viewer.locator('.ink-cover')).toContainText('接龙进行中');
    const blank=await image(canvas(viewer));
    await Promise.all(pages.map(p=>p.locator('#interact[title*="秒"]').click()));
    await Promise.all(pages.map(p=>p.locator('.ink-options button').first().click()));
    const paintings=[];
    for (const [i,p] of pages.entries()) {
      await expect(p.locator('.ink-caption')).toContainText('第 1 / 3 棒');
      await canvas(p).click({position:{x:30+i*40,y:45}});
      paintings.push(await image(canvas(p)));
      expect(await image(canvas(viewer))).toBe(blank);
      await expect(viewer.locator('.ink-tools,[data-save]')).toHaveCount(0);
      await p.getByRole('button',{name:'交画传给下一位'}).click();
    }
    await expect(viewer.locator('.ink-caption')).toContainText('猜词');
    expect(await image(canvas(viewer))).toBe(blank);
    await expect(viewer.locator('.ink-studio #say')).toBeDisabled();
    for (const [i,p] of pages.entries()) {
      const guess = p.locator('#say');
      await expect(guess).toBeVisible();
      expect(await image(canvas(p))).toBe(paintings[(i+2)%3]);
      expect(await p.evaluate(()=>localStorage.getItem('ow-album-v1'))).toBeNull();
      if(i===0)await p.getByText('保存我上一棒的画').click();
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
    await expect(viewer.locator('.ink-chain canvas')).toHaveCount(2);
    await expect(viewer.locator('.ink-votes button').first()).toBeDisabled();
    expect(await phone.evaluate(()=>localStorage.getItem('ow-album-v1'))).toBeNull();
    await expect(phone.locator('.ink-chain')).toContainText('彩色小船1');
    await phone.getByRole('button',{name:'跑偏了 · 0'}).click();
    await expect(page.locator('.ink-votes')).toContainText('跑偏了 · 1');
    await phone.locator('[data-next]').click();
    await expect(phone.locator('.ink-chain')).toContainText('彩色小船2');
    await phone.locator('.ink-chain').getByText('保存到画册').click();
    expect(await phone.evaluate(()=>JSON.parse(localStorage.getItem('ow-album-v1')).length)).toBe(1);
    await expect.poll(()=>phone.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.locator('#close').click();
    await page.locator('#game').click();
    await page.locator('[data-match]').click();
    await expect(phone.locator('#interact')).not.toHaveAttribute('title',/秒/);
    await page.locator('#game').click();
    await page.locator('[name=mode]').selectOption('group');
    await expect(page.locator('.match-roster')).toContainText('3 / 20');
    await page.locator('[data-match]').click();
    await page.locator('#interact[title*="秒"]').click();
    await expect(page.locator('.ink-seats span')).toHaveCount(3);
    await page.locator('.ink-options button').first().click();
    for (const p of pages.slice(1)) await expect(p.locator('#interact')).toHaveAttribute('title',/个字/);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([...pages.slice(1),viewer].map(p=>p.close()));
  }
});

test('工坊的工具包下载入口始终位于三个上传入口上方',async({page},info)=>{
  await asMember(page);
  await enter(page,'/?city=studio&flat=1');
  await page.locator('#workshop').click();
  const kit=page.getByRole('button',{name:'下载创作工具包'});
  const actions=page.locator('.workshop-actions');
  async function check(){
    await expect(kit).toHaveCount(1);
    await expect(kit).toBeVisible();
    await expect(actions.getByRole('button')).toHaveCount(3);
    const box=await kit.boundingBox();
    expect(box.y+box.height).toBeLessThanOrEqual((await actions.boundingBox()).y);
  }
  await check();
  await page.screenshot({path:info.outputPath('workshop.png')});
  await actions.getByText('提交词集').click();
  await check();
  await page.setViewportSize({width:360,height:800});
  await actions.getByText('上传角色').click();
  await expect(page.locator('.character-upload')).toBeVisible();
  await check();
  await page.screenshot({path:info.outputPath('workshop-mobile.png')});
  await actions.locator('input[type=file]').setInputFiles('docs/creator-kit/Courtyard.owmap');
  await expect(page.getByText('确认上传',{exact:true})).toBeVisible();
  await check();
});

test('导航创建和加入非公开房间，工坊可下载工具包',async({page,browser},info)=>{
  test.setTimeout(90000);
  await asMember(page);
  await enter(page,'/');
  const map=await page.locator('#mapName').textContent();
  const first=await page.locator('#roomNumber').textContent();
  await page.locator('#workshop').click();
  const download=page.waitForEvent('download');
  await expect(page.getByText(/解压后双击 Station\.html/)).toBeVisible();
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
  await asMember(page);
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
    await expect(page.locator('.map-card').filter({hasText:'非公开'})).toContainText('明亮小院');
    await page.locator('#close').click();
    await page.locator('#workshop').click();
    await page.locator('.map-card').filter({hasText:'明亮小院'}).locator('.map-edit').click();
    const card=page.locator('.creation-list article').filter({hasText:privateId});
    await card.getByText('设为公开',{exact:true}).click();
    await page.getByRole('alertdialog').getByText('设为公开',{exact:true}).click();
    await expect(card.locator('small[title]')).toContainText(/^公开 ·/);
    await expect(guest.locator('.nav-location small')).toHaveText('公开地图 · 地图 ID '+privateId);
    for(const viewer of [page,guest]){
      await viewer.locator('#close').click();
      await viewer.locator('#navigate').click();
      await expect(viewer.locator('.nav-location small')).toHaveText('公开地图 · 地图 ID '+privateId);
    }
  }finally{await guest.close();}
});

test('官方音乐与地图音乐优先级，切歌、上下楼、发布、移除及版本保存',async({page})=>{
  await asMember(page);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await enter(page,'/?city=studio&flat=1');
  const audio=page.locator('#bgm');
  const playing=()=>expect.poll(()=>audio.evaluate(a=>a.currentTime>0&&!a.paused&&a.duration>75)).toBe(true);
  const music=page.locator('#music');
  await music.click();
  await expect(page.locator('#musicSource')).toContainText('官方音乐');
  await playing();
  await page.locator('#musicPause').click();
  await expect(audio).toHaveJSProperty('paused',true);
  await page.locator('#musicPause').click();
  await page.locator('#close').click();
  await page.locator('#workshop').click();
  await page.locator('#body input[type=file]').setInputFiles('docs/creator-kit/Stitched.owmap');
  await page.getByText('地图音乐',{exact:true}).click();
  const tracks=await Promise.all(['rain','lanterns'].map(async (name,i)=>({
    name:'旅行 '+i+'.mp3',mimeType:'audio/mpeg',buffer:await readFile('src/city/music/'+name+'.mp3')
  })));
  await page.locator('.music-editor input').setInputFiles(tracks);
  await expect(page.locator('.track-list .row')).toHaveCount(2);
  await page.getByRole('button',{name:'试走并编辑入口'}).click();
  await expect(page.locator('#app')).toHaveAttribute('data-floor','main');
  await music.click();
  await expect(page.locator('#musicSource')).toContainText('地图音乐');
  const song=page.locator('#song');
  await expect(song).toHaveText(/旅行 [01].mp3/);
  await playing();
  const first=await song.textContent();
  await page.getByRole('button',{name:'下一首'}).click();
  await expect(song).not.toHaveText(first);
  await playing();
  await audio.evaluate(a=>a.currentTime=a.duration-.1);
  await expect(song).toHaveText(first);
  await playing();
  await page.locator('#close').click();
  const url=await audio.getAttribute('src');
  await page.locator('.pin.stairs').click();
  await expect(page.locator('#app')).toHaveAttribute('data-floor','up',sceneWait);
  await expect(audio).toHaveAttribute('src',url);
  await publish(page,'private','private');
  await music.click();
  await expect(page.locator('#musicSource')).toContainText('地图音乐');
  await playing();
  await page.locator('#close').click();
  await page.locator('#workshop').click();
  const card=page.locator('.creation-list article').filter({hasText:'晴廊书屋'}).first();
  await card.locator('.map-edit').click();
  await card.getByRole('button',{name:'地图音乐'}).click();
  await expect(card.locator('.track-list .row')).toHaveCount(2);
  await card.locator('.track-list button').first().click();
  await card.locator('.track-list button').click();
  await card.getByRole('button',{name:'保存音乐'}).click();
  await page.getByRole('button',{name:'确认更新'}).click();
  await expect(card.locator('.creation-status')).toBeVisible();
  await card.locator('.world-controls summary').first().click();
  const download=page.waitForEvent('download');
  await card.getByRole('button',{name:'导出地图包'}).first().click();
  const path=await (await download).path();
  const saved=unpackMap(await readFile(path));
  expect(Object.keys(saved.files).filter(k=>k.startsWith('bgm/'))).toEqual([]);
  expect(saved.map.stitches).toHaveLength(2);
  await page.getByText('返回我的地图').click();
  await page.locator('.workshop-links input[type=file]').setInputFiles(path);
  await page.getByRole('button',{name:'试走并编辑入口'}).click();
  await expect(page.locator('#preview')).toBeVisible();
  await music.click();
  await expect(page.locator('#musicSource')).toContainText('官方音乐');
  await playing();
  expect(errors).toEqual([]);
});

test('同图拼接可穿过接缝和楼梯，保留房间和邀请，直达入口仍跨地图',async({page,browser})=>{
  await asMember(page);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await enter(page,'/?city=studio&flat=1');
  await page.locator('#workshop').click();
  await previewMap(page,'docs/creator-kit/Stitched.owmap');
  const floor=(p,id)=>expect(p.locator('#app')).toHaveAttribute('data-floor',id,sceneWait);
  await floor(page,'main');
  await publish(page,'private','private');
  const room=page.url();
  const guest=await browser.newPage({locale:'zh-CN'});
  try{
    await enter(guest,room);
    await floor(guest,'main');
    await expect(page.locator('.nameplate')).toHaveCount(2);
    await page.keyboard.down('d');
    try{await floor(page,'up');}finally{await page.keyboard.up('d');}
    await expect(page).toHaveURL(room);
    await expect(page.locator('#pins [data-point=desk]')).toHaveCount(0);
    await expect(guest.locator('.nameplate')).toHaveCount(1);
    await expect(guest.locator('#playerList li')).toHaveCount(2);
    await guest.locator('#navigate').click();
    await guest.locator('.nav-points [data-kind=stairs]').click({timeout:10000});
    await floor(guest,'up');
    await expect(page.locator('.nameplate')).toHaveCount(2);
    await guest.locator('.pin.stairs').click();
    await floor(guest,'main');
    await expect(guest.locator('#pins [data-point=desk]')).toBeAttached();
    await page.locator('#pins [data-point="up:studio"]').click();
    await expect(page.locator('#mapName')).toHaveText('听雨画室',sceneWait);
    await expect(page).not.toHaveURL(room);
    expect(errors).toEqual([]);
  }finally{await guest.close();}
});

test('立体拼接沿阶梯往返，仅当前楼层显示入口',async({page},info)=>{
  await asMember(page);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await enter(page,'/?city=studio');
  await page.locator('#workshop').click();
  await previewMap(page,'docs/creator-kit/Stitched.owmap');
  await expect(page.locator('#app')).toHaveAttribute('data-floor','main',sceneWait);
  await page.screenshot({path:info.outputPath('main.png')});
  await page.keyboard.down('d');
  try{await expect(page.locator('#app')).toHaveAttribute('data-floor','up',sceneWait);}
  finally{await page.keyboard.up('d');}
  await expect(page.locator('#pins [data-point="up:studio"]')).toBeAttached();
  await expect(page.locator('#pins [data-point=desk]')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('up.png')});
  await page.locator('.pin.stairs').click({timeout:10000});
  await expect(page.locator('#app')).toHaveAttribute('data-floor','main',sceneWait);
  await expect(page.locator('#pins [data-point=desk]')).toBeAttached();
  expect(errors).toEqual([]);
});

test('工坊在脚下拼接立体楼层，试走后导出完整地图',async({page})=>{
  await asMember(page);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await enter(page);
  await page.locator('#workshop').click();
  const file='docs/creator-kit/Courtyard.owmap';
  await previewMap(page,file);
  await page.locator('#entries').click();
  await page.getByRole('button',{name:'拼接场景'}).click();
  await page.locator('#body input[type=file]').setInputFiles(file);
  await page.getByLabel('拼接方式').selectOption('stairs');
  await page.getByRole('button',{name:'拼接并试走'}).click();
  await expect(page.locator('.pin.stairs')).toBeVisible(sceneWait);
  await page.locator('.pin.stairs').click();
  await expect(page.locator('#app')).toHaveAttribute('data-floor','part1',sceneWait);
  const download=page.waitForEvent('download');
  await page.locator('#exportMap').click();
  const {map}=unpackMap(await readFile(await (await download).path()));
  expect(map.stitches[0].map.name).toBe(map.name);
  expect(map.stitches[0]).not.toHaveProperty('visibility');
  await page.locator('#entries').click();
  await page.getByRole('button',{name:'拼接场景'}).click();
  await page.locator('#body input[type=file]').setInputFiles(file);
  await page.getByRole('button',{name:'拼接并试走'}).click();
  await expect(page.locator('#dialog')).not.toBeVisible(sceneWait);
  const second=page.waitForEvent('download');
  await page.locator('#exportMap').click();
  const merged=unpackMap(await readFile(await (await second).path())).map;
  expect(merged.stitches[1]).toMatchObject({from:'part1',x:1084,y:0});
  expect(errors).toEqual([]);
});

test('本地放置可交互物件、导出再发布，点击闪光开画、选世界或传送',async({page},info)=>{
  await asMember(page);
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
  await expect(page.locator('#title')).toHaveText('比赛设置');
  await expect(page.locator('.match-settings [data-match]')).toBeVisible();
  await expect(page.locator('#interact[title*="秒"]')).toHaveCount(0);
  await page.locator('#close').click();
  await hit('entry3');
  await expect(page.locator('#mapName')).toHaveText('听雨画室',sceneWait);
  expect(errors).toEqual([]);
});

test('平面地图的船渡和传送门可操作，移除入口后重新导出',async({page},info)=>{
  await asMember(page);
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
  await asMember(page);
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
    const snapshot=page.waitForResponse(r=>r.url().endsWith('/preview')&&r.request().method()==='POST');
    await page.getByRole('button',{name:'确认上传'}).click();
    const stored=await snapshot;
    expect(stored.status()).toBe(200);
    const preview=await page.request.get(stored.url());
    expect(preview.headers()['content-type']).toBe('image/png');
    expect((await preview.body()).readUInt32BE(16)).toBe(448);
    await expect(page.locator('.map-card map-snapshot img')).toBeVisible(sceneWait);
    await page.screenshot({path:info.outputPath('map-cards.png')});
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
    await page.locator('#profile').click();
    await expect(page.locator('.account-overview .workshop-links b')).toHaveText(['1','1','0']);
    await page.getByText('我的词集').click();
    await expect(page.locator('.creation-list')).toContainText('海底漫游');
    await page.locator('#close').click();
    await expect(page).toHaveURL(room);

    await expect(picker.locator('option').filter({hasText:'海底漫游'})).toHaveCount(1);
    await picker.selectOption({label:'海底漫游 · 中文 · 3 词'});
    for(const mode of ['relay','group']){
      await host.locator('[name=mode]').selectOption(mode);
      await expect(picker).toHaveValue(/^ws-/);
    }
    await host.screenshot({path:info.outputPath('sets-match.png')});
    await page.locator('#game').click();
    await expect(page.locator('.setting-word')).toContainText('海底漫游');
    await expect(page.getByLabel('比赛词集')).toHaveCount(0);
    await host.getByLabel('比赛词集').selectOption('system');
    await expect(page.locator('.setting-word')).toContainText('系统默认词集');
    await host.getByLabel('比赛词集').selectOption({label:'海底漫游 · 中文 · 3 词'});
    await expect(page.locator('.setting-word')).toContainText('海底漫游');
    await registerPlayers(host,page);
    await host.locator('[data-match]').click();
    for(const p of [host,page])await p.locator('#interact[title*="秒"]').click();
    await expect(host.locator('.ink-options button')).toHaveCount(3);
    expect((await host.locator('.ink-options button').allTextContents()).sort()).toEqual(['海豹','鲸鱼','海马'].sort());
    await expect(page.locator('.ink-options button')).toHaveCount(0);
    await expect(page.locator('.ink-set-name')).toContainText('海底漫游');
    expect(errors).toEqual([]);
  }finally{await host.close();}
});

test('英文工坊可离线补译中文并手动完成浏览器无法翻译的词',async({page})=>{
  await asMember(page);
  await page.addInitScript(()=>{
    localStorage.setItem('ow-language','en');
    Object.defineProperty(window,'Translator',{value:undefined});
  });
  await page.setViewportSize({width:360,height:800});
  await enter(page,'/?city=studio&flat=1');
  await page.locator('#workshop').click();
  await page.getByRole('button',{name:'Add word list'}).click();
  await page.getByLabel('List name').fill('Tiny worlds');
  const languages=page.getByLabel('Supported languages');
  await expect(languages).toHaveValue('en');
  await languages.selectOption('en,zh-CN');
  await page.getByLabel('Words',{exact:true}).fill('Starfish,Whale,Lighthouse');
  await page.getByRole('button',{name:'Auto-translate'}).click();
  await expect(page.locator('.word-pairs [role=status]')).toContainText('Fill in the blanks');
  await expect(page.getByLabel('Whale',{exact:true})).toHaveValue('鲸鱼');
  await page.getByLabel('Lighthouse',{exact:true}).fill('灯塔');
  await page.getByRole('button',{name:'Publish list'}).click();
  await expect(page.locator('.creation-list')).toContainText('ZH + EN');
});

test('双语词集粘贴、补译和校对后发布，中英文玩家同房猜词',async({page,browser},info)=>{
  await asMember(page);
  await page.setViewportSize({width:360,height:800});
  await enter(page,'/?city=studio&flat=1');
  const guest=await browser.newPage({locale:'en-US'});
  try{
    await enter(guest,page.url());
    await page.locator('#workshop').click();
    await page.getByRole('button',{name:'提交词集'}).click();
    await page.getByLabel('词集名称').fill('深海探险');
    const words=page.getByLabel('词条',{exact:true});
    await words.evaluate(node=>{
      const clipboardData=new DataTransfer();
      clipboardData.setData('text/plain','海星\tSea star\n鲸鱼\t\n水母\t');
      node.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
    });
    await expect(page.getByLabel('支持语言')).toHaveValue('zh-CN,en');
    const publish=page.getByRole('button',{name:'发布词集'});
    await publish.click();
    await expect(page.getByRole('alert')).toContainText('译文');
    await page.getByRole('button',{name:'自动翻译'}).click();
    await expect(page.getByLabel('海星',{exact:true})).toHaveValue('Sea star');
    await expect(page.getByLabel('鲸鱼',{exact:true})).toHaveValue('Whale');
    await page.getByLabel('水母',{exact:true}).fill('Jelly');
    await words.fill('鲸鱼、海星、水母');
    await expect(page.getByLabel('水母',{exact:true})).toHaveValue('Jelly');
    await page.locator('.word-pairs').scrollIntoViewIfNeeded();
    expect(await page.locator('#body').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('translation.png')});
    await publish.click();
    await expect(page.locator('.creation-list')).toContainText('中英双语');
    await page.locator('#close').click();
    for(const p of [page,guest])await p.locator('#game').click();
    await page.getByLabel('比赛词集').selectOption({label:'深海探险 · 中英双语 · 3 词'});
    await expect(guest.locator('.setting-word')).toContainText('深海探险 · ZH + EN');
    await registerPlayers(page,guest);
    await page.locator('[data-match]').click();
    for(const p of [page,guest])await p.locator('#interact[title*="·"]').click();
    const choices=page.locator('.ink-options button');
    await expect(choices).toHaveCount(3);
    expect((await choices.allTextContents()).sort()).toEqual(['水母','海星','鲸鱼']);
    await choices.filter({hasText:'鲸鱼'}).click();
    await expect(guest.locator('.ink-caption')).toContainText('5');
    await expect(guest.locator('.ink-studio')).not.toContainText(/鲸鱼|Whale/);
    const answer=guest.locator('#say');
    await answer.fill('鲸鱼');
    await answer.press('Enter');
    await expect(page.locator('.ink-caption')).toContainText('猜中了 · 鲸鱼');
    await expect(guest.locator('.ink-caption')).toContainText('Whale');
  }finally{await guest.close();}
});

test('房间顶部直接参赛和取消，同步参赛与旁观人数且不打开设置',async({page,browser},info)=>{
  const guest=await browser.newPage({locale:'zh-CN',viewport:{width:375,height:812}});
  try{
    await enter(page,'/?city=studio&flat=1');
    await enter(guest,page.url());
    async function counts(players,watchers){
      for(const p of [page,guest]){
        await expect(p.locator('#roomStatus #matchCounts span')).toHaveText(['参赛 '+players,'旁观 '+watchers]);
        await expect(p.locator('#dialog')).toBeHidden();
      }
    }
    await counts(0,2);
    await expect(guest.locator('#playerList')).toBeHidden();
    await guest.locator('#toggleMembers').click();
    await expect(guest.locator('#playerList')).toBeVisible();
    await guest.locator('#toggleMembers').click();
    await guest.getByRole('button',{name:'参加比赛'}).click();
    await counts(1,1);
    await expect(guest.locator('#playerList')).toBeHidden();
    await expect(guest.locator('#roomPhase')).toContainText('参赛者');
    await expect(page.locator('#roomPhase')).toContainText('旁观者');
    await guest.screenshot({path:info.outputPath('joined-phone.png')});
    await page.locator('#matchAction').click();
    await counts(2,0);
    await guest.getByRole('button',{name:'取消参赛'}).click();
    await counts(1,1);
    await expect(guest.locator('#matchAction')).toHaveText('参加比赛');
    await page.screenshot({path:info.outputPath('room-counts.png')});
    await page.locator('#game').click();
    await expect(page.locator('.match-roster')).toContainText('参赛 1 / 20');
    await expect(page.locator('[data-match]')).toBeDisabled();
    await guest.locator('#matchAction').click();
    await expect(page.locator('[data-match]')).toBeEnabled();
    await page.locator('.match-settings').getByRole('button',{name:'取消参赛'}).click();
    await page.locator('#close').click();
    await counts(1,1);
    await expect(page.locator('#matchAction')).toHaveText('参加比赛');
  }finally{await guest.close();}
});

test('全房共享右下角比赛入口，房主交接时原地切换设置权限',async({page,browser},info)=>{
  const guest=await browser.newPage({locale:'zh-CN',viewport:{width:375,height:812}});
  try{
    await enter(page,'/?city=studio&flat=1');
    await enter(guest,page.url());
    await expect(page.locator('#playerList li')).toHaveCount(2);
    await page.screenshot({path:info.outputPath('host-hud.png')});
    for(const p of [page,guest]){
      await expect(p.locator('#actions #game')).toHaveText('你画我猜');
      await expect(p.locator('#roomInfo')).not.toContainText('你画我猜');
      await p.locator('#roomDetails').click();
      await expect(p.locator('#body .room-list li')).toHaveCount(2);
      await expect(p.locator('.match-settings')).toHaveCount(0);
    }
    await page.getByLabel('房间人数上限').selectOption('4');
    await expect(guest.locator('.setting-value').filter({hasText:'房间人数上限'})).toContainText('4 人');
    for(const p of [page,guest]){
      await p.locator('#close').click();
      await p.locator('#game').click();
      await expect(p.locator('#body .room-list')).toHaveCount(0);
      await expect(p.locator('#body [name=capacity]')).toHaveCount(0);
    }
    await expect(guest.locator('#body :is(select,input)')).toHaveCount(0);
    await registerPlayers(page,guest);
    await expect(page.locator('[data-match]')).toBeEnabled();
    await page.screenshot({path:info.outputPath('host-settings.png')});
    await page.locator('#close').click();
    await roomTab(page);
    await createFromMap(page,'听雨画室');
    await expect(guest.locator('#playerList li')).toHaveCount(1);
    await expect(guest.locator('[data-match]')).toBeDisabled();
    await guest.locator('#close').click();
    await guest.locator('#roomDetails').click();
    await expect(guest.getByLabel('房间人数上限')).toHaveValue('4');
    await guest.getByLabel('房间人数上限').selectOption('3');
    await expect(guest.locator('#presence')).toContainText('1 / 3');
    await guest.screenshot({path:info.outputPath('host-mobile.png')});
  }finally{await guest.close();}
});

test('房间成员默认收起、房主重连保留画师身份，修改时长不重置当前轮',async({page,browser},info)=>{
  await enter(page,'/?city=studio&flat=1');
  const host=page.locator('#playerList');
  await expect(host).toBeHidden();
  await page.locator('#toggleMembers').click();
  await expect(host).toBeVisible();
  await expect(host.locator('li')).toHaveCount(1);
  await expect(host.locator('li').first()).toContainText('我房主');
  await editCharacter(page);
  await page.getByRole('textbox',{name:'昵称'}).fill('小舟');
  await page.getByRole('button',{name:'保存角色'}).click();
  await expect(host).toContainText('小舟');
  const guest=await browser.newPage({viewport:{width:375,height:812}});
  try{
    await enter(guest,page.url());
    await expect(host.locator('li')).toHaveCount(2);
    const other=guest.locator('#roomInfo #playerList');
    await guest.locator('#toggleMembers').click();
    await expect(other).toBeVisible();
    await expect(other.locator('li').first()).toContainText('小舟房主');
    await expect(other.locator('li').last()).toContainText('我');
    await guest.screenshot({path:info.outputPath('sets-roster-phone.png')});
    await page.screenshot({path:info.outputPath('sets-roster.png')});
    await guest.locator('#toggleMembers').click();
    await expect(other).toBeHidden();
    await guest.locator('#toggleMembers').click();
    await expect(guest.locator('#actions #game')).toHaveText('你画我猜');
    await guest.locator('#game').click();
    await expect(guest.locator('#body select,#body input')).toHaveCount(0);
    await expect(guest.locator('.setting-value').filter({hasText:'房主'}).locator('span')).toHaveText('小舟');
    await expect(guest.locator('.match-settings')).toContainText('系统默认词集');
    await page.locator('#game').click();
    await expect(page.getByLabel('每轮绘画时长')).toHaveValue('90');
    await page.getByLabel('每轮绘画时长').selectOption('60');
    await expect(guest.locator('.match-settings')).toContainText('60 秒');
    await registerPlayers(page,guest);
    await guest.screenshot({path:info.outputPath('read-only-game.png')});
    await page.screenshot({path:info.outputPath('sets-room.png')});
    await page.locator('[data-match]').click();
    await page.locator('#interact[title*="秒"]').click();
    await page.locator('.ink-options button').first().click();
    await page.locator('#close').click();
    await expect(page.locator('#interact')).toHaveAttribute('title',/(60|5\d) 秒/);
    await page.screenshot({path:info.outputPath('flat-display.png')});
    await guest.locator('#game').click();
    await page.locator('#game').click();
    await page.getByLabel('每轮绘画时长').selectOption('120');
    await expect(guest.locator('.match-settings')).toContainText('120 秒');
    await expect(page.locator('#interact')).toHaveAttribute('title',/(60|5\d) 秒/);
    await page.reload();
    await online(page);
    await expect(page.locator('#interact')).toHaveAttribute('title',/(60|[45]\d) 秒/);
    await expect(page.locator('#interact')).toHaveAttribute('title',/轮到你画了/);
    await page.screenshot({path:info.outputPath('artist-reminder.png')});
    await page.locator('#interact[title*="秒"]').click();
    await expect(page.locator('.ink-tools')).toBeVisible();
    await page.locator('#close').click();
    await expect(page.locator('#interact')).toHaveAttribute('title',/画师/);
    await page.locator('#game').click();
    await page.locator('[data-match]').click();
    await expect(guest.locator('#interact')).not.toHaveAttribute('title',/秒/);
    await expect(other.locator('li')).toHaveCount(2);
  }finally{await guest.close();}
});
