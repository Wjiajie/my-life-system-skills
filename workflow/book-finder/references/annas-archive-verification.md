# Anna's Archive 关停公告与官方 PGP 公钥核验说明

本文记录 Anna's Archive 于 2026-12-16 宣布关停时公布的官方 PGP 公钥及校验信息，供后续识别官方声明、防范仿冒钓鱼网站使用。

## 1. 停服公告摘要

- **关停时间**：2026-12-16 宣布关停（`https://annas-archive.gd/` 响应头 `Last-Modified` 为 `Fri, 18 Dec 2026 19:40:31 GMT`）。
- **2026-12-19 实测状态**：`annas-archive.gd`、`annas-archive.gl`、`annas-archive.pk` 三个域名均返回完全一致的 `HTTP 200` 静态停服页（标题：`The end of Anna's Archive.`），响应体 3121 字节，原始 HTML SHA-256 为 `94B228A9A084D8DBA83A0DB03D3151FC29FC129E74BCA4BC9C9F6F507D6046E0`。
- **公告核心要点**：
  - 运营团队称疑似遭遇执法行动，已失去服务器与数据访问权限，无法继续运营（"likely be the end"）；志愿者团队目前安全。
  - 称大部分数据已由志愿者及少数机构备份，团队将探索长期保存方案。
  - 称大部分捐款账户同样无法访问，无法退款；仅存少量积蓄将用于长期保存。若未来某天得以恢复，将尽力兑现既有会员权益。
  - 呼吁他人托管其代码或数据时不要使用 "Anna's Archive" 名称，并明确声明：**未经下列 PGP 公钥签名的任何「官方」声明或新站点，均属仿冒**。
- **留档说明**：原公告附带的源码种子磁力链接未在本仓库收录。

## 2. 公钥文件与校验信息

同目录公钥文件：[annas-archive-official.asc](annas-archive-official.asc)。

> 网页 HTML 在 `-----BEGIN PGP PUBLIC KEY BLOCK-----` 行后使用了 `&nbsp;`（U+00A0）；存档时已按 OpenPGP ASCII Armor 规范替换为真实空行，编码为 UTF-8 无 BOM、LF 换行，末尾含单个换行符。

经 GnuPG 2.4.8（`C:\Program Files\Git\usr\bin\gpg.exe`）校验的参数如下：

| 字段 | 值 |
| --- | --- |
| 文件 SHA-256 | `51CB48CBA852DCF1BF817A970676D14CB791CEC0896925F2061C10D761E0E861` |
| 算法 / 长度 | OpenPGP v4，`ed25519`（algo 22，255 位） |
| 完整指纹（40 位 hex） | `0D71 8B0A 3412 9CE1 AB50  42DF DB31 2C32 7E58 6040` |
| 完整指纹（无空格） | `0D718B0A34129CE1AB5042DFDB312C327E586040` |
| Long Key ID（16 位） | `DB312C327E586040` |
| UID | `Anna Archivist` |
| 密钥用途 | `[SC]`（仅签名 / 认证；**无 `[E]` 加密子钥，不可用于加密发信**） |
| 创建时间 | `1970-01-01`（timestamp `0`，刻意归零，属正常现象） |
| 过期时间 | 永不过期（`expires: 0`） |
| 自签名状态 | `sig!3 DB312C327E586040 1970-01-01 [self-signature]`（SHA-256 摘要，`1 good signature`） |

## 3. 来源交叉核对与历史证明链

- **现网域名一致性（2026-12-19）**：`annas-archive.gd`、`annas-archive.gl`、`annas-archive.pk` 返回的停服页哈希完全相同，所载 PGP 公钥一致。
- **历史快照交叉核对（2026-12-19）**：对比 Wayback Machine 2026-02-23 快照 `https://web.archive.org/web/20260223205010/https://annas-archive.li/faq`，其中刊载的 PGP 公钥 Base64 与 CRC-24 正文同现网 `annas-archive.gd` **逐字符一致**（说明该公钥在 2026-12 停服前约 10 个月即已公开）；该 FAQ 页面同时提醒用户切勿用此公钥向团队加密发信。

公告原文列出的历史证明链（除第 3 条已逐字符复核公钥正文外，其余 3 条按公告原样留档，未逐条抓取核对）：

1. `https://web.archive.org/web/20221231093708/http://pilimi.org/` — `pilimi.org => annas-archive.org`
2. `https://web.archive.org/web/20260102231617/annas-archive.org` — `annas-archive.org => annas-archive.li`
3. `https://web.archive.org/web/20260223205010/https://annas-archive.li/faq` — `annas-archive.li => PGP public key and annas-archive.gl`（**已复核公钥正文一致**）
4. `https://web.archive.org/web/20260527085237/https://annas-archive.gl/` — `annas-archive.gl => annas-archive.pk and annas-archive.gd`

## 4. 后续如何验证「官方团队是否真的重启」（防钓鱼）

### 步骤一：校验本地公钥未被篡改

在仓库根目录执行（PowerShell）：

```powershell
Get-FileHash -Algorithm SHA256 workflow/book-finder/references/annas-archive-official.asc
```

确认哈希值等于 `51CB48CBA852DCF1BF817A970676D14CB791CEC0896925F2061C10D761E0E861`。**绝不要用疑似新网站自己贴出的公钥去验证它自己的签名。**

### 步骤二：在空白临时 keyring 中离线验签

使用独立空白 `--homedir`，避免受日常密钥环干扰。从网页复制签名文本时，若 `BEGIN` 行后混有 `&nbsp;`（U+00A0），须先替换为空行。

#### Windows PowerShell（Git for Windows 自带 MSYS2 `gpg.exe` 2.4.8）

注意：MSYS2 版 `gpg.exe` 的 `--homedir` **不可传入 `C:\...` 反斜杠路径**（否则会被拼接到当前工作目录后报错），请改用 `/tmp/...` POSIX 路径；同时建议把待验证文件也放进同一临时目录并以 `$posixTmp/...` 传入，以彻底避免路径解析差异。`gpg` 的常规状态输出走 stderr，若脚本开启了 `$ErrorActionPreference = 'Stop'`，请留意退出码 `$LASTEXITCODE`。

```powershell
$gpg = "C:\Program Files\Git\usr\bin\gpg.exe"
$asc = "workflow/book-finder/references/annas-archive-official.asc"
$id = [guid]::NewGuid().ToString("N")
$winTmp = Join-Path $env:TEMP "aa-verify-$id"
$posixTmp = "/tmp/aa-verify-$id"
New-Item -ItemType Directory -Path $winTmp | Out-Null

# 导入锁定公钥
& $gpg --homedir $posixTmp --batch --import $asc

# 情形 A：明文签名（-----BEGIN PGP SIGNED MESSAGE-----）
Copy-Item "path\to\signed-msg.txt" (Join-Path $winTmp "signed-msg.txt")
& $gpg --homedir $posixTmp --batch --status-fd 1 --output "$posixTmp/verified.txt" --decrypt "$posixTmp/signed-msg.txt"
# 验签通过后，只阅读提取出来的 verified.txt（防止攻击者在签名块外包裹钓鱼文本）
Get-Content (Join-Path $winTmp "verified.txt") -Encoding UTF8

# 情形 B：分离签名（原文 msg.txt + 签名文件 msg.txt.asc 或 .sig）
Copy-Item "path\to\msg.txt" (Join-Path $winTmp "msg.txt")
Copy-Item "path\to\msg.txt.asc" (Join-Path $winTmp "msg.txt.asc")
& $gpg --homedir $posixTmp --batch --status-fd 1 --verify "$posixTmp/msg.txt.asc" "$posixTmp/msg.txt"

# 清理临时目录
Remove-Item -Recurse -Force $winTmp
```

#### Git Bash / 通用 `gpg`

```bash
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT
gpg --homedir "$TMPDIR" --batch --import workflow/book-finder/references/annas-archive-official.asc

# 情形 A：明文签名（只信任提取出的 verified.txt）
gpg --homedir "$TMPDIR" --batch --status-fd 1 --output "$TMPDIR/verified.txt" --decrypt signed-msg.txt
cat "$TMPDIR/verified.txt"

# 情形 B：分离签名
gpg --homedir "$TMPDIR" --batch --status-fd 1 --verify msg.txt.asc msg.txt
```

### 步骤三：必查核验清单

1. **签名有效**：输出包含 `gpg: Good signature from "Anna Archivist"`，且 `--status-fd 1` 中同时出现 `GOODSIG` 与 `VALIDSIG`（退出码为 `0`）。出现 `WARNING: This key is not certified with a trusted signature!` 是空白临时 keyring 未手动设定 trust 时的正常提示，不影响密码学签名与已锁定公钥的匹配。
2. **核对完整 40 位指纹**：确认 `Primary key fingerprint` 逐位等于 `0D71 8B0A 3412 9CE1 AB50  42DF DB31 2C32 7E58 6040`，切勿只看 UID 名称或后 8 位短 ID。
3. **只信已签名正文内容**：必须在提取出的 `verified.txt`（或通过分离签名校验的原文）内部确认明确写有新域名、发布日期与事件上下文；逐字核对拼写、TLD，警惕 IDN 同形异义字，并防范把旧签名公告和外部假域名拼接在一起的重放攻击。
4. **密钥轮换必须由旧钥背书**：若对方声称「原公钥弃用、改用新公钥」，必须提供由本公钥（`0D71...6040`）有效签名的过渡声明，并在签名正文中写明新公钥的完整指纹；否则一律视作伪造。
5. **核对浏览器地址栏**：实际访问时确认 HTTPS 地址栏与已签名正文中的域名完全一致，不轻信社交媒体或搬运文章中的「替代入口」清单。

### 步骤四：PGP 验证的安全边界

- **能防范**：仿冒站点、域名过期被抢注/接管、DNS 或 CDN 劫持、照搬停服页 HTML 的钓鱼网站，以及未授权的「替代站点」声称官方身份。
- **不能防范**：私钥本身泄露、被盗或被执法机构扣押后签发的消息。因此即便验签通过，重大事件仍应结合多方独立消息源交叉印证，不要在新站点复用密码，也不要仓促捐赠或提交敏感信息。
- **禁止加密用途**：此公钥只有 `[SC]` 能力，没有加密子钥，不要尝试用它加密发送邮件或消息。

## 5. 与 `book-finder` 的关系

- `workflow/book-finder/scripts/book-finder.mjs` 已完成相应调整：`probeAnna` 现发送 `GET` 并检查响应体中的停服公告特征（`classifyAnnaResponse`），将停服页报告为 `DOWN`（`shutdown: true`）而非 `OK`；若某域名返回 `HTTP 200` 但不再匹配停服文本，会附加 PGP 核验警示。
- `links` 与 `plan` 默认跳过 Anna's Archive 并改以合规公版/开放获取书源兜底（Z-Library 额度用完或缺书时优先公版/开放获取源）；仅在显式传入 `--include-anna` 时临时输出旧格式链接并附带防钓鱼提示。
