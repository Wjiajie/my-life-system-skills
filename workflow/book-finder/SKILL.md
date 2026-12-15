---
name: book-finder
description: 找书并给出阅读与下载入口。先用微信读书官方接口搜书、取 ISBN 和网页版阅读链接，再按 Z-Library 优先、Anna's Archive 兜底生成搜索链接，用户下载后打开配置好的发送到阅读器方式。用户想找书、要电子书下载链接、要把下载好的书发到阅读器时使用。
---

# book-finder

从「想看某本书」到「书进了阅读器」的一条龙：微信读书找书拿 ISBN 和网页版阅读链接，Z-Library / Anna's Archive 给搜索链接，下载后按用户配置打开发送方式。

只给链接，不代下载、不代分发电子书。

## 前置条件

- Node.js 18 以上（脚本零依赖）。
- 环境变量 WEREAD_API_KEY：登录 https://weread.qq.com/r/weread-skills 扫码取 wrk- 开头的 key。缺这个变量时 search / info / plan 会直接报错并提示怎么设置；不要因此停手，按下面「没有微信读书 key 时」处理。
- 脚本位置：scripts/book-finder.mjs，相对本文件所在目录。

先跑一次体检：

    node scripts/book-finder.mjs doctor

## 首次使用：先问清配置

数据区在 skill 目录下的 data/（可用环境变量 BOOK_FINDER_DATA_DIR 改到别处）。里面只有三个文件：config.json、state.json，以及将来可能加的缓存。

第一次用先跑：

    node scripts/book-finder.mjs config init

它会列出要问用户的事。逐条问清楚后用 config set 写入，例如：

    node scripts/book-finder.mjs config set reader 微信读书
    node scripts/book-finder.mjs config set format epub
    node scripts/book-finder.mjs config set send.method weread-upload
    node scripts/book-finder.mjs config set send.downloadDir C:\Users\me\Downloads
    node scripts/book-finder.mjs config set send.hanvonUrl http://192.168.2.95:9310

配置写好之后每次直接读，不要重复问；只有用户明确说要改才更新。

send.method 可选值：

| 值 | 做什么 |
| --- | --- |
| weread-upload | 打开微信读书网页版上传页，并在文件夹里选中刚下载的文件 |
| kindle-webmail | 打开邮箱写邮件页（收件人填 Kindle 地址），并选中文件 |
| calibre | 调 calibredb add 入库 |
| folder | 把文件复制到指定同步目录并打开该目录 |
| hanvon-wifi | 打开汉王电纸本等设备的 WiFi 传书页，并在文件夹里选中刚下载的文件 |
| none | 只定位文件，不做任何发送动作 |

## 主流程

一步到位用 plan：

    node scripts/book-finder.mjs plan 三体

它先搜书城并列出候选（书名、作者、评分、阅读链接）。用户选定后带上序号再跑一次：

    node scripts/book-finder.mjs plan 三体 --pick 2

这一条命令会连着做完：搜书 → 取书籍详情（含 ISBN）→ 生成微信读书链接 → 生成 Z-Library 与 Anna's Archive 搜索链接 → 按优先级排序。

不想分两轮时，直接把候选连同链接一起给用户看，让用户点链接即可。

也可以分步调：

    node scripts/book-finder.mjs search 三体 --scope 10
    node scripts/book-finder.mjs info <bookId>
    node scripts/book-finder.mjs links --isbn 9787550741508 --title 她弥留之际 --author 西蒙娜·德·波伏瓦

scope 怎么选：明确找书用 10（电子书），泛泛搜一下用 0，网文用 16，书单用 13，作者用 6。每次搜索都要带 context（用户原话），脚本默认用关键词顶上，多轮对话时用 --context 传用户原话。

## 链接规则

1. **微信读书链接用接口返回的字段**。有 readerLink 就给「打开阅读」，没有但有 deepLink 就给「查看详情」，两个都没有才退到站内搜索页。不要自己拼 weread:// 或详情页 URL。
2. **Z-Library 优先，Anna's Archive 兜底**。默认顺序是 Z-Library 在前。
3. **两种关键词都给**。一条 ISBN 搜索，一条「书名 + 作者」搜索。同一本书的平装、精装、不同译本 ISBN 不同，只给 ISBN 会漏版本；老书和外文书还可能没有 ISBN。ISBN 优先取微信读书接口，没有 key 时按「没有微信读书 key 时」一节从备用平台取。
4. **搜不到或额度用完就换 Anna's Archive**。这两种情况都要落状态，脚本会自动把 Anna's Archive 提到前面：

       node scripts/book-finder.mjs state mark --isbn <ISBN> --status zlib-missing
       node scripts/book-finder.mjs state quota-exhausted

   额度标记带日期，第二天自动失效；用户说额度恢复了就 state quota-reset。Z-Library 其实有这本书时用 state clear --isbn <ISBN> --status zlib-missing 撤销标记。
5. **额度无法自动读取**。查 Z-Library 剩余次数要登录态，不要让 skill 保存它的 cookie。做法是：默认两个站的链接都给，用户反馈「今天下完了」再落标记。
6. **域名会变**。脚本内置一份域名列表并会探活（--no-probe 可跳过）。探活失败也照样给链接，只是提示一句「本机探活失败」。脚本会自动带上 Windows 系统代理，细节见「探活与系统代理」。
7. **给用户的书籍信息里，每本都给齐三个入口**。微信读书（阅读或详情链接）、Z-Library、Anna's Archive 三个链接都要列出来，不要只给其中一个或两个。接口没给 ISBN 的书，Z-Library 和 Anna's Archive 用「书名 + 作者」那条，并在表里注明；已下架的书照样给微信读书链接，并标明已下架。
8. **列表怎么排**。每本按这个顺序写：书名（作者 / 译者，出版社 · 出版时间）、微信读书评分和评分人数、一句推荐理由、三个入口链接。列表里不写 ISBN 数字——ISBN 只用来生成 Z-Library 和 Anna's Archive 的搜索链接。评分人数只有十几个的注明「参考价值低」；接口没给 ISBN 的书，在下载站链接上标「书名+作者」。
9. **最终产物优先做成网页**。推荐书单要输出一个自包含的 HTML 页面（CSS 内联、不依赖本地资源），按 Long-read / Report 模式设计：暖米色底、衬线标题、只用一个强调色、卡片留白克制；中文正文 14–15px、行高 1.5–1.65，不用 emoji 当图标。内容必须齐：书名、作者 / 译者、出版社 · 出版时间、评分和评分人数、一句推荐理由、三个入口链接；不写 ISBN 数字；评分用横向条形对比；已下架的、评分人数太少的都要标出来。交付前在桌面和手机尺寸各看一眼，确认没有溢出和重叠。用 `<deliver-assets>` 交付 HTML 文件。
10. **做不了网页就退回无序列表**。环境不允许写文件、不能打开浏览器验证，或用户明确要纯文本时，用无序列表 Markdown，每本一条，字段和网页版一致：

    - **书名** — 作者 / 译者，出版社 · 年份｜评分 X（人数）｜一句推荐理由｜[微信读书](…) · [Z-Library](…) · [Anna's Archive](…)

## 探活与系统代理

脚本启动时自己处理代理，用户不需要知道这件事，也不用手动设任何环境变量。

原理：Node 的 fetch 默认直连，不走 Windows 系统代理；机器开着代理（Clash、v2ray 等）且直连被 DNS 污染时，探活会全部超时，而浏览器照样能开。所以脚本在 Windows 上读 `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyEnable` / `ProxyServer` / `ProxyOverride`，在进程内设好 `HTTPS_PROXY`、`HTTP_PROXY`、`NO_PROXY`，再调 `http.setGlobalProxyFromEnv()`。全程不打印任何提示。

脚本的边界：

- 已经设了 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` 时，不动用户的环境变量。
- 设了 `BOOK_FINDER_NO_SYSTEM_PROXY=1` 就完全不走这套逻辑（排查问题时用）。
- 只认固定代理（`ProxyEnable=1` 且有 `ProxyServer`）；PAC（`AutoConfigURL`）不解析。
- Node 没有 `http.setGlobalProxyFromEnv` 时静默跳过，退回直连。
- 非 Windows 平台不处理。

给用户链接时的说法：

- 探活通过：正常给链接。
- 探活失败但用户说自己能打开：以用户为准，不要因为本机探活失败就把 Z-Library 降级、省略链接，或改成只给 Anna's Archive。
- 探活失败且用户没试过：照样给链接，只提示一句「本机探活失败，可能需要代理」。

## 让用户设置 WEREAD_API_KEY

不要让用户把 key 贴进对话。key 只走环境变量，不写进 SKILL.md、不写进 data/、不进仓库，也不出现在聊天记录里。

很多用户不知道怎么开终端，所以由 agent 打开终端，给一条能在终端里粘贴 key 的命令：

1. 先确认 `pwsh` 存在（`Get-Command pwsh`）。存在就用 `shell="pwsh"` 发内联终端卡片；不存在就别发卡片，直接给第 4 步的图形界面步骤。
2. 卡片命令用 `Read-Host -AsSecureString` 提示粘贴，回显关闭，再 `setx` 写进用户环境变量：

       $k = Read-Host '粘贴 wrk- 开头的 key（回显已关闭）' -AsSecureString
       if ($k.Length -eq 0) { '没输入，已放弃' } else {
         $b = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($k))
         setx WEREAD_API_KEY $b
         if ($LASTEXITCODE -eq 0) { '已写入用户环境变量 WEREAD_API_KEY' } else { "setx 失败，退出码 $LASTEXITCODE" }
       }

3. 告诉用户：点 Run，等终端出现提示，把 key 粘进去按回车；屏幕不显示粘贴内容是正常的。key 来自 https://weread.qq.com/r/weread-skills ，是 `wrk-` 开头那一串。
4. 卡片不可用或失败时，给图形界面步骤：Win 键搜「环境变量」→ 编辑账户的环境变量 → 用户变量 → 新建 → 变量名 `WEREAD_API_KEY`，变量值粘 key → 确定。
5. 用户说设好之后跑 `doctor` 确认。读环境变量用 `[Environment]::GetEnvironmentVariable('WEREAD_API_KEY','User')` 赋给 `$env:WEREAD_API_KEY` 再跑脚本，不要把 key 打印出来。不用重启应用。

## 没有微信读书 key 时

`doctor` 报 `WEREAD_API_KEY 未设置` 时，先问用户要不要跳过微信读书，别直接停手。

- **用户给了 key**：走主流程，微信读书是 ISBN 和阅读链接的第一来源，下面的平台只用来补充核对。
- **用户选择跳过**：用 ISBN 备用平台查 ISBN，再跑 `links --isbn <ISBN> --title <书名> --author <作者>`。
- **用户没表态**：先给「书名 + 作者」的链接，别为了等 key 卡住。

### ISBN 备用平台

按顺序用，一个不行再下一个：

| 平台 | 入口 | 适合 | 备注 |
| --- | --- | --- | --- |
| 国家出版发行信息公共服务平台（书目百科） | https://book.cppinfo.cn | 中文书首选 | 出版社、出版时间、ISBN、定价、页码齐全，页面可直接打开核对 |
| 图书馆 OPAC | 各馆书目系统，例如 https://reader.hnlib.com | 中文书 | 索书号尾部的 `:1` 这类标记能看出卷次 |
| Open Library | https://openlibrary.org/api/books?bibkeys=ISBN:<ISBN>&format=json | 英文书首选 | 免 key，返回 JSON；查不到时返回 `{}`，不代表书不存在 |
| Google Books API | https://www.googleapis.com/books/v1/volumes?q=isbn:<ISBN> | 英文书补充 | 免 key 但有日配额，429 就换下一个 |
| 豆瓣读书 | https://book.douban.com/isbn/<ISBN>/ | 人工核对版本 | 没有公开 API、有风控，脚本不抓，只让人点 |

用这些平台时守四条：

1. 每个 ISBN 都要打开页面核对，不能只凭搜索结果摘要。
2. 打不开的来源（验证码、反爬、超时）只能算线索，给用户时标「未核实」。
3. 多卷本逐卷给 ISBN，并写清是哪一卷、哪个出版社、哪一年。
4. ISBN 和「书名 + 作者」仍然一起给：ISBN 管精确，书名 + 作者管兜底。

本机实测（2026-12-06）：book.cppinfo.cn 和 reader.hnlib.com 能打开；Open Library 对中文 ISBN 返回空对象；Google Books 当日 429；loc.gov 是 Cloudflare 校验页；国图 OPAC（opac.nlc.cn）和全国图书馆参考咨询联盟（ucdrs.superlib.net）连不上。域名和风控会变，用之前先试一次。

## 下载后：发送到阅读器

    node scripts/book-finder.mjs send --isbn <ISBN> --title <书名>

脚本会在下载目录里按 ISBN、书名匹配最近 3 小时的新电子书（--since-minutes 可调）。文件名对不上 ISBN 或书名时它不会猜，而是列出候选：用户确认「就是最新那个」时加 --any，或者用 --file 直接给路径。真正动手前先加 --dry-run 看它要做什么。

定位不到文件时不要瞎猜：把候选列给用户，让用户选。

汉王电纸本这类设备用 hanvon-wifi：先在设备上打开「WiFi 传书」，把屏幕上的地址写进 send.hanvonUrl（形如 http://192.168.2.95:9310），再跑 send。脚本会先探测端口：服务没开就直接提示你去设备上打开，不会打开一个报错页面；端口通了才打开传书页，并在文件夹里选中文件。上传这一步由用户在页面上完成（Choose Files 或拖拽），脚本不代传，文件名保持下载时的原样。设备上的传书服务通常几分钟没操作就自动关，端口不通时重开一次再跑。

本机实测（2026-12-06）：汉王 N6 Pro 的传书页在 http://192.168.2.95:9310，页面支持 EPUB / MOBI / AZW3 / PDF / TXT 等格式，单个文件 130 MB 也传得上去；端口不通时脚本提示「请先在阅读器上打开 WiFi 传书」。

## 数据区与凭据

- WEREAD_API_KEY 只走环境变量，不写进 SKILL.md、不写进 data/、不写进仓库。
- data/ 已在仓库里 gitignore，配置和状态都不入库。
- 不要把任何 cookie、邮箱密码、API key 写进配置文件。kindle-webmail 方式只记录邮箱服务商和 Kindle 地址，发信由用户在邮箱里完成。

## 命令速查

    search <关键词> [--scope 10] [--context "用户原话"] [--json]
    info <bookId> [--json]
    plan <关键词> [--pick <序号>] [--scope 10] [--no-probe] [--json]
    links --isbn <ISBN> [--title <书名>] [--author <作者>] [--reader-link <url>] [--no-probe] [--json]
    probe [--json]
    config show | init | path | set <key> <value>
    state show | quota-exhausted [--date YYYY-MM-DD] | quota-reset | mark --isbn <ISBN> --status <zlib-missing|downloaded|sent> | clear --isbn <ISBN> [--status <status>]
    send [--file <路径>] [--isbn <ISBN>] [--title <书名>] [--since-minutes 180] [--any] [--dry-run] [--json]
    doctor [--json]

## 已知限制

- 微信读书接口是官方 Agent 网关，版本号写死在脚本里（默认 1.0.6，可用 WEREAD_SKILL_VERSION 覆盖）。回包里出现 upgrade_info 时先完成当前请求，再提示用户可以升级官方 skill。
- 微信读书书城没收录的书搜不到；搜到了也可能没有 ISBN。
- Z-Library 和 Anna's Archive 的域名、下载额度都可能变，脚本里的静态列表来自社区项目，随时可能过期。
- 豆瓣读书没有公开 API，详情页要 cookie 且有风控，本 skill 不直接抓豆瓣。需要豆瓣评分或豆列时，用外部工具（例如 AaronZ345/douban-cli 支持书名/ISBN 搜索和豆列读取）作为补充信息源。
- Z-Library 与 Anna's Archive 涉及版权。skill 只提供搜索链接，下载与使用由用户自行判断并遵守当地法律。
