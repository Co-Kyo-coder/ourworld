export const TYPES={world:'世界',set:'词集',workshopSkin:'工坊皮肤',art:'展品',held:'举画',name:'昵称',skin:'自定义皮肤',chat:'聊天消息'};
export const REASONS={safety:'人身安全风险',abuse:'骚扰或仇恨言论',adult:'不适宜内容',privacy:'侵犯隐私',copyright:'侵犯版权',spam:'广告或垃圾信息',other:'其他问题'};
export const STATES={pending:'待审核',appealed:'待复核',actioned:'已处理',upheld:'维持原决定',released:'已解除',dismissed:'未发现违规'};
export const ACTIONS={remove:'下架作品',block:'下架并封锁',hide:'隐藏画作',mute:'聊天禁言',rename:'隐藏昵称',skin:'停用自定义皮肤',freeze:'冻结上传',
  dismiss:'驳回举报',release:'解除限制',uphold:'维持原决定',appeal:'提交申诉'};
const PRIMARY={world:'remove',set:'remove',workshopSkin:'remove',art:'hide',held:'hide',name:'rename',skin:'skin',chat:'mute'};
export function decisions(item){
  const primary=PRIMARY[item.kind];
  if(item.state==='pending')return [primary,...(primary==='remove'?['block']:[]),...(!item.guest?['freeze']:[]),'dismiss'];
  if(item.state==='appealed')return ['release','uphold'];
  if(item.state==='actioned'||item.state==='upheld')return ['release'];
  return [];
}
