# OurWorld · Amazon Linux 2023 部署

更新程序时请使用本次生成的 `outputs/ow`。创作工具包会在登录玩家首次下载时由已部署的地图、模板、指南和 `scripts/owmap.mjs` 组装，进程重启后缓存重建。

目标站点为 https://ourworld.atapcb.com 。这是独立的 Nginx 虚拟主机。已有的 atapcb.com、www.atapcb.com、admin.atapcb.com 和 8080 后端保持原配置，不要把下面的文件粘贴到现有的 server 块中。后台路径为 `/admin.html`。游戏仅运行单个 Node 24 进程，Nginx 转发根路径、API 和 WebSocket。

| 内容 | 位置 |
| --- | --- |
| 发布目录 | `/var/www/html/ourworld` |
| 应用配置 | `/etc/ourworld/ourworld.env`（root 所有，0600） |
| 账号、审核、地图和词集 | `/var/lib/ourworld/maps/`（ourworld 用户独占） |
| 服务与本机监听 | `ourworld.service`，`127.0.0.1:3001` |
| Nginx 站点 | `/etc/nginx/conf.d/ourworld.conf` |
| 独立证书 | `/etc/letsencrypt/live/ourworld.atapcb.com/` |

已配置好独立 Node、环境文件和 HTTPS 的服务器，可直接看[快捷命令和日常更新](#7-快捷命令和日常更新)。首次部署遇到已有数据时先核对存档路径。

## 1. 域名和网络

- 在 atapcb.com 的 DNS 控制台增加主机名 `ourworld` 的 A 记录，值为现有 EC2 的固定公网 IPv4，建议 TTL 300 秒。不要改根域、www、admin、MX 或邮件验证记录。模板使用 IPv4，暂不添加 AAAA。若已有同名记录或通配解析，请先确认归属。
- EC2 安全组允许入口 TCP 80 和 443，SSH 仅限管理来源。3001 不对外开放。出站需能解析 DNS、访问 HTTPS 和网易发信服务器 TCP 465。若已有其他代理或 CDN，本方案按 DNS 直连 EC2 编写，先核实真实客户端地址来源。
- 主站启用了包含子域的 HSTS。浏览器可能强制使用 HTTPS，先用 HTTP 完成 ACME 验证，拿到证书再发邀请。
- 检查旧项目是否有覆盖 `.atapcb.com` 的敏感 Cookie。新站只向 Node 转发三个 OurWorld 的主机专用 Cookie。若主站向所有子域下发可被脚本读取的敏感 Cookie，先解决隔离问题再开放访问。

在本地 PowerShell 执行，替换密钥文件路径与 EC2 地址。发布包已含前端构建产物，未含依赖、密钥、测试存档或本地 .env。

```powershell
scp -i "C:\keys\your-key.pem" .\outputs\ourworld-ec2.tar.gz ec2-user@EC2公网地址:~/
ssh -i "C:\keys\your-key.pem" ec2-user@EC2公网地址
```

## 2. 预检与首次安装

在 EC2 使用 ec2-user 执行下列 Bash 命令，逐段检查结果。沿用已有的 Nginx、Certbot 和系统软件源。确认没有其他服务使用 3001，Nginx 的 http 块包含 `/etc/nginx/conf.d/*.conf`，无同名站点。已有同名服务、目录、数据或环境文件时请先看最后一节。

```bash
cat /etc/os-release
getent ahostsv4 ourworld.atapcb.com
sudo ss -ltnp 'sport = :3001'
sudo nginx -t
sudo nginx -T 2>&1 | grep -E 'include .*/conf.d/|server_name .*ourworld'
uname -m
command -v certbot || sudo dnf install certbot
```

AL2023 的旧仓库快照可能缺少 Node.js 24。本包使用 [Node.js 官方 Linux 发行版](https://nodejs.org/dist/v24.24.0/)，安装脚本按 x86_64 或 aarch64 选择对应压缩包并校验 SHA-256。独立路径为 `/opt/ourworld-node24`，无需升级共享服务器、切换 alternatives 或更改全局 PATH。仅当前终端临时调整 PATH。固定版本需要后续单独维护安全更新。沿用原有 Certbot 和续期任务。

```bash
STAGE=$(mktemp -d) &&
tar -xzf "$HOME/ourworld-ec2.tar.gz" -C "$STAGE" &&
cd "$STAGE" &&
bash deploy/ec2/install-node24.sh &&
export PATH="/opt/ourworld-node24/bin:$PATH" &&
npm ci --omit=dev --ignore-scripts --no-audit --no-fund &&
node --check server/index.js &&
echo "准备完成，暂存目录为 $STAGE"
```

仅首次安装，在上一步成功后执行。允许已经建好且完全为空的目录，遇到符号链接、非目录或含有任何文件（含隐藏文件）的目录会停止。压缩包和暂存目录请放在部署目录之外。专用服务账号无交互登录权限，代码只读。

```bash
(
  set -eu
  APP=/var/www/html/ourworld
  test -f deploy/ec2/ourworld.service
  if sudo test -L "$APP"; then echo "部署路径是符号链接，请核对"; exit 1; fi
  if sudo test -e "$APP"; then
    sudo test -d "$APP" || { echo "部署路径不是目录"; exit 1; }
    occupied=$(sudo find "$APP" -mindepth 1 -maxdepth 1 -printf x -quit)
    test -z "$occupied" || { echo "已有文件，请按更新步骤操作"; exit 1; }
  fi
  sudo test ! -e /etc/ourworld/ourworld.env
  sudo test ! -e /etc/systemd/system/ourworld.service
  sudo test ! -e /var/lib/ourworld/maps
  sudo useradd --system --user-group --no-create-home --home-dir /var/lib/ourworld --shell /sbin/nologin ourworld
  sudo install -d -o root -g ourworld -m 0750 "$APP"
  sudo cp -R dist server shared scripts docs deploy node_modules package.json package-lock.json "$APP/"
  sudo chown -R root:ourworld "$APP"
  sudo chmod -R u=rwX,g=rX,o= "$APP"
  sudo install -d -m 0700 /etc/ourworld
  sudo install -m 0600 deploy/ec2/ourworld.env.example /etc/ourworld/ourworld.env
  sudo install -m 0644 deploy/ec2/ourworld.service /etc/systemd/system/ourworld.service
)
```

## 3. Google 和网易邮箱

在 [Google Auth Platform 的客户端页](https://console.cloud.google.com/auth/clients)选择下面的 **Web 应用**，保留现有的其他回调。在测试状态下添加相应测试用户。此项目使用服务端授权码、PKCE 及 OpenID Connect。

| 字段 | 值 |
| --- | --- |
| 客户端 ID | `577228969113-petls9dvi6l2ajngruv5hlke21eh9e1g.apps.googleusercontent.com` |
| 已获授权的重定向 URI | `https://ourworld.atapcb.com/api/auth/google/callback` |
| JavaScript 来源（如需配置） | `https://ourworld.atapcb.com` |
| AUTH_ORIGIN | `https://ourworld.atapcb.com` |

回调末尾无斜杠。必须使用同一客户端的 Client Secret。若 ID 属于非 Web 类型，需要单独创建 Web 客户端并同时替换 ID 和密钥。

全新环境可运行这条命令，在空的 AUTH_SECRET 行写入随机密钥，不打印密钥。迁移旧账号时跳过生成，使用原 OurWorld 密钥。不要复用主站密钥。

```bash
sudo /opt/ourworld-node24/bin/node --input-type=module -e 'import fs from "node:fs"; import crypto from "node:crypto"; const p="/etc/ourworld/ourworld.env",s=fs.readFileSync(p,"utf8"); if(!/^AUTH_SECRET=$/m.test(s))throw Error("AUTH_SECRET is not empty"); fs.writeFileSync(p,s.replace(/^AUTH_SECRET=$/m,"AUTH_SECRET="+crypto.randomBytes(32).toString("hex")))'
sudoedit /etc/ourworld/ourworld.env
```

填写以下三个空项。请勿把密钥放在命令行、前端环境变量或聊天中。

- `GOOGLE_CLIENT_SECRET` 填入上述 Web 客户端密钥。
- `SMTP_AUTH_CODE` 填入 noreply@atapcb.com 的网易企业邮箱客户端授权码。该邮箱须允许 SMTP。模板使用 `smtp.qiye.163.com:465` 和直接 TLS。若企业邮箱后台给出的专属节点不同，按其客户端设置调整主机名。海外节点可能为 `hwsmtp.qiye.163.com`，请先核对。仅支持隐式 TLS 465 或 994，禁止关闭证书校验。
- `EMAIL_TEST_RECIPIENTS` 可选，多个地址用英文逗号分隔，不支持通配符。管理员也可在 `/admin.html` 的「玩家与权益 → 邮箱邀请」中添加受邀地址，无需重启。后台邀请保存在账号库中，与环境变量名单合并生效。添加时不会发信。发件人不自动成为收件人。暂不测试邮箱可设 `OURWORLD_EMAIL_LOGIN=0`。
- 如密钥包含特殊字符，按 systemd EnvironmentFile 语法引用。默认关闭模拟会员，管理员名单留空。管理员首次登录后可从 `/api/auth/session` 取本人 `account.id` 填入 `OURWORLD_ADMIN_IDS` 并重启。邮箱与 Google 是独立身份，同地址不自动合并。

## 4. 启动和本机验证

```bash
sudo systemctl daemon-reload
sudo systemd-analyze verify /etc/systemd/system/ourworld.service
sudo systemctl enable --now ourworld
sudo systemctl status ourworld --no-pager
curl -fsS http://127.0.0.1:3001/api/health
curl -fsS -H 'Host: ourworld.atapcb.com' http://127.0.0.1:3001/api/auth/session
```

会话应为未登录，已正确配置的 Google 和邮箱入口各自返回 true。若出现 502，先检查 `sudo journalctl -u ourworld -n 60 --no-pager`、监听端口、目录权限与 SELinux 拒绝记录，不要关闭安全策略。配置填写后执行 `sudo systemctl restart ourworld`。下列命令以独立账号检查 SMTP 握手和认证，不发送邮件。

```bash
sudo systemd-run --wait --pipe --collect --uid=ourworld \
  -p EnvironmentFile=/etc/ourworld/ourworld.env \
  /opt/ourworld-node24/bin/node /var/www/html/ourworld/deploy/ec2/check-mail.mjs
```

## 5. 首次签发独立证书

仅在 DNS 已指向本机且未配置同名站点时执行。HTTP 引导文件只开放 ACME 校验，使用 webroot 模式不会自动改写已有站点。若已提前签发 ourworld.atapcb.com 的独立证书，跳过本段，待本地服务检查通过后直接安装下方正式文件。不要假设 www.atapcb.com 的证书已包含新子域。

```bash
sudo install -d -m 0755 /var/www/ourworld-acme/.well-known/acme-challenge
sudo test ! -e /etc/nginx/conf.d/ourworld.conf && \
  sudo install -m 0644 /var/www/html/ourworld/deploy/ec2/ourworld-http.conf /etc/nginx/conf.d/ourworld.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/ourworld-acme \
  --cert-name ourworld.atapcb.com -d ourworld.atapcb.com
sudo certbot certificates
```

确认已成功签发后，再用同一文件名替换刚才的引导配置。两个配置不能同时启用。

```bash
sudo install -m 0644 /var/www/html/ourworld/deploy/ec2/ourworld.conf /etc/nginx/conf.d/ourworld.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --cert-name ourworld.atapcb.com --dry-run
systemctl list-timers --all | grep -i certbot
```

如已有 Certbot 定时任务和 Nginx 续期重载钩子，请复用。若未启用，先用 `systemctl list-unit-files | grep -i certbot` 确认本机计时器名称，再启用对应 timer。没有现成重载钩子时，可安装包内的专用钩子。它只在本域名证书续期成功时重载。

```bash
sudo install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
sudo install -m 0755 /var/www/html/ourworld/deploy/ec2/reload-ourworld.sh /etc/letsencrypt/renewal-hooks/deploy/ourworld
```

## 6. 验收和回退

```bash
curl -I http://ourworld.atapcb.com/
curl -fsS https://ourworld.atapcb.com/api/health
sudo -u ourworld /opt/ourworld-node24/bin/node /var/www/html/ourworld/deploy/ec2/check-site.mjs
```

公网检查会临时以游客进入一个私有画室并退出，不发信。检查游戏大厅、Google 回调、受邀收件人收码及登录、退出与重登、双浏览器同房、管理页授权。核对原主站和原管理站仍可用。Google 的 redirect_uri_mismatch 应核对上方完整回调。SMTP 认证失败时核对授权码、发件人、企业邮箱客户端开关和海外访问策略。就绪标记只说明参数存在，真正送达仍需收件人确认。

**更新与迁移** 先停服并备份 `/var/lib/ourworld/maps/`、`/etc/ourworld/ourworld.env`、应用目录和站点文件，保护备份权限。已有旧部署时确认数据来源，旧目录通常为 `server/data/maps/`，包括 `accounts.sqlite`、`plans.sqlite`、`city/` 和所有版本。把授权迁移的数据完整复制到新的空数据目录并赋给 ourworld，沿用原 AUTH_SECRET。不要覆盖两套不同的存档。后续更新在新暂存目录安装依赖，保留上一版程序，切换应用目录后重启并验收。切换时只能有一个写入进程。恢复旧版时核对数据库兼容性，避免覆盖新存档。

**本次新增站点回退** 如果只需暂停，对本项目执行 `sudo systemctl stop ourworld`。如需撤掉新站点，恢复本次操作前的独立站点文件，或将新建的 ourworld.conf 移出 conf.d，执行 `sudo nginx -t && sudo systemctl reload nginx`，再撤销本次新增的 DNS 记录。不要动主站、admin、共享证书或已有数据。若只需停发验证码，将邮箱开关改为 0 并重启 OurWorld。

## 7. 快捷命令和日常更新

适用于上面的单实例布局。Node 24、独立 HTTPS、配置文件和空的应用目录都已准备好时，可用 `ow install` 代替首次复制程序和注册服务的步骤。已有服务时直接使用日常命令。始终以 ec2-user 运行，脚本只在需要时调用 sudo。

### 本地打包和上传

在 Windows 的项目根目录执行，替换 SSH 密钥路径。也可用现有 SFTP 工具将三个文件上传到 `/home/ec2-user/`。请从同一次构建取包和校验文件，并在上传完成后才运行命令。

```powershell
npm.cmd test
if ($LASTEXITCODE -ne 0) { throw "测试失败" }
npm.cmd run package:ec2
if ($LASTEXITCODE -ne 0) { throw "打包失败" }
scp -i "C:\keys\your-key.pem" .\outputs\ow .\outputs\ourworld-ec2.tar.gz .\outputs\ourworld-ec2.tar.gz.sha256 ec2-user@ourworld.atapcb.com:~/
```

首次安装快捷命令前先用 `command -v ow` 检查重名。如果已有其他同名工具，请直接用 `bash ~/ow status` 等命令。快捷脚本随打包单独生成，以后脚本有变更时重新安装该脚本即可。普通更新只需要上传压缩包和对应的 .sha256 文件。

```bash
sudo install -m 0755 ~/ow /usr/local/bin/ow
ow status
```

仅当提示找不到服务，且部署目录为空、没有历史存档时，运行 `ow install`。它会校验上传的文件，准备生产依赖，安装本项目的 systemd 单元并启用开机启动。如果之前安装中断，先诊断已有文件，勿删除旧目录。

| 操作 | EC2 命令 |
| --- | --- |
| 启动、停止、重启游戏 | `ow start`、`ow stop`、`ow restart` |
| 服务状态、实时日志 | `ow status`、`ow logs`，按 Ctrl+C 停止看日志 |
| 本机健康、HTTPS、登录开关、WebSocket 验收 | `ow check` |
| 查看开机启动状态 | `systemctl is-enabled ourworld` |
| 修改环境参数后生效 | `sudoedit /etc/ourworld/ourworld.env` 后执行 `ow restart` |

### 发布新版本

先查看 `df -h /var/www /home`，为暂存、旧程序和完整存档备份预留空间。通知在线玩家保存并退出。SSH 断开可能中断发布，操作完成前保持连接。

```bash
ow update && ow check
```

更新先核对 SHA-256，在临时目录执行 npm ci 和入口检查。通过后短暂停服，备份存档、环境文件、服务和站点配置，保留旧程序并切换目录，再启动和检查健康接口。不会覆盖现有环境文件、存档、Nginx 或 systemd 配置。若新版本需要调整系统配置、Node 版本或迁移数据库，先按该版本的迁移说明操作。检查成功后再用浏览器验证登录、存档和多人联机。

### 故障与回退

校验或安装依赖失败时旧服务继续运行。备份失败时会尝试恢复之前的运行状态。若新版已启动但检查失败，执行 `ow status` 和 `ow logs` 排查，避免因数据库结构变化自动回退。仅在确认旧程序兼容当前数据后运行以下命令，使用发布时输出的完整编号。

```bash
ow list
ow rollback 这里替换成备份编号
ow check
```

回退也会先备份当前版本。只切换程序，保留新产生的账号和存档。每次操作的目录位于 `/var/www/.ourworld-releases/编号/`，其中 `previous/` 为旧程序，`backup.tar` 含存档和敏感配置。限制为 root 访问，勿放入网站目录或发给他人。不要直接用旧存档覆盖当前数据。备份保留在同一服务器且不会自动清理，定期检查 `sudo du -sh /var/www/.ourworld-releases` 并另做受保护的异机备份。

维护脚本可在项目根目录运行 `bash scripts/test-ec2-ow.sh` 做隔离演练，使用模拟的 systemd、网络和依赖安装。

参考 [AL2023 版本化仓库](https://docs.aws.amazon.com/linux/al2023/ug/deterministic-upgrades-usage.html)、[EC2 安全组](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-rules-reference.html)、[Nginx WebSocket](https://nginx.org/en/docs/http/websocket.html)、[Certbot webroot](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot)、[Google Web 登录回调](https://developers.google.com/identity/protocols/oauth2/web-server)和[SMTP TLS 配置](https://nodemailer.com/smtp)。
