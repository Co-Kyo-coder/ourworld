// Check only the configured SMTP connection and authentication. Sends no mail.
import { emailConfig } from '../../server/email.js';
try{
  const config=emailConfig(process.env);
  if(!config){
    console.error('请核对邮箱登录开关、发件人、授权码和内测收件人配置。');
    process.exitCode=1;
  }else{
    await config.verify();
    console.log('SMTP 连接与身份验证通过，未发送邮件。');
  }
}catch(error){
  console.error('SMTP 验证未通过。请核对服务器、端口、访问策略及授权码。',error.code||'CONFIG');
  process.exitCode=1;
}
