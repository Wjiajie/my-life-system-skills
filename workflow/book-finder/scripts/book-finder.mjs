#!/usr/bin/env node
// book-finder — 找书、生成检索与下载入口（微信读书 / Z-Library / 公版与开放获取源）、打开发送到阅读器的方式。
// 零依赖，只用 Node 内置模块，任何 agent 工具都能通过命令行调用。
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, copyFileSync, realpathSync,
} from 'node:fs';
import { join, resolve, dirname, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import http from 'node:http';
import net from 'node:net';

const NL = String.fromCharCode(10);
const SKILL_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA_DIR = resolve(process.env.BOOK_FINDER_DATA_DIR || join(SKILL_ROOT, 'data'));
const CONFIG_FILE = join(DATA_DIR, 'config.json');
const STATE_FILE = join(DATA_DIR, 'state.json');

const GATEWAY = 'https://i.weread.qq.com/api/agent/gateway';
const SKILL_VERSION = process.env.WEREAD_SKILL_VERSION || '1.0.6';

// 域名列表来自社区版 Douban Book+（helix-drop/douban-book-plus）的静态列表，可能过期。
const ZLIB_DOMAINS = [
  'https://z-lib.sk', 'https://z-library.ec', 'https://z-library.sk', 'https://articles.sk',
  'https://z-lib.gd', 'https://z-lib.gl', 'https://z-library.hn', 'https://z-library.la',
  'https://fuckfbi.ru',
];
const ANNA_DOMAINS = ['annas-archive.gl', 'annas-archive.pk', 'annas-archive.gd'];
const ANNA_STATUS = {
  shutdown: true,
  shutdownDate: '2026-12-16',
  note: '官方于 2026-12-16 宣布关停；核验所谓重启声明见 references/annas-archive-verification.md',
};
const ANNA_SHUTDOWN_MARKERS = [
  "the end of anna's archive",
  'locked out of our servers',
  'anyone claiming to be anna',
];
const KINDS = ['book', 'academic', 'paper', 'all'];
const OPEN_SOURCES = [
  {
    id: 'archive', name: 'Internet Archive', category: 'book', lang: 'any', supportsIsbn: true,
    note: '已过滤为开放文本（排除受限借阅/DRM 加密书，免登录下 PDF/EPUB；部分仅扫描 PDF）',
    url: (q) => {
      const clean = String(q).replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim();
      return 'https://archive.org/search?query='
        + encodeURIComponent('(' + (clean || q) + ') AND mediatype:texts AND NOT access-restricted-item:true');
    },
  },
  {
    id: 'gutenberg', name: 'Project Gutenberg', category: 'book', lang: 'en', supportsIsbn: false,
    note: '英文公版书（EPUB / Kindle）',
    url: (q) => 'https://www.gutenberg.org/ebooks/search/?query=' + encodeURIComponent(q),
  },
  {
    id: 'standardebooks', name: 'Standard Ebooks', category: 'book', lang: 'en', supportsIsbn: false,
    note: '精排版英文公版书',
    url: (q) => 'https://standardebooks.org/ebooks?query=' + encodeURIComponent(q),
  },
  {
    id: 'wikisource', name: '维基文库（Wikisource）', category: 'book', lang: 'any', supportsIsbn: false, titleOnly: true,
    note: '公版文本（按中英文自动选站，经 ws-export 实时导出 EPUB/MOBI/PDF，偶有超时）',
    url: (q) => 'https://' + (hasCjk(q) ? 'zh' : 'en') + '.wikisource.org/w/index.php?search=' + encodeURIComponent(q),
  },
  {
    id: 'shuge', name: '书格', category: 'book', lang: 'zh', supportsIsbn: false, titleOnly: true,
    note: '中文公版古籍扫描 PDF（经多网盘下载页获取，非站内直链）',
    url: (q) => 'https://www.shuge.org/?s=' + encodeURIComponent(q),
  },
  {
    id: 'doab', name: 'DOAB', category: 'academic', lang: 'any', supportsIsbn: true,
    note: '开放获取同行评审学术图书索引',
    url: (q) => 'https://directory.doabooks.org/discover?query=' + encodeURIComponent(q),
  },
  {
    id: 'oapen', name: 'OAPEN', category: 'academic', lang: 'any', supportsIsbn: true,
    note: '开放获取学术图书全文库',
    url: (q) => 'https://library.oapen.org/discover?query=' + encodeURIComponent(q),
  },
  {
    id: 'arxiv', name: 'arXiv', category: 'paper', lang: 'any', supportsIsbn: false,
    note: '理工科预印本论文',
    url: (q) => 'https://arxiv.org/search/?query=' + encodeURIComponent(q) + '&searchtype=all',
  },
  {
    id: 'semanticscholar', name: 'Semantic Scholar', category: 'paper', lang: 'any', supportsIsbn: false,
    note: '学术论文检索与开放全文链接',
    url: (q) => 'https://www.semanticscholar.org/search?q=' + encodeURIComponent(q),
  },
  {
    id: 'core', name: 'CORE', category: 'paper', lang: 'any', supportsIsbn: false,
    note: '开放获取论文聚合检索',
    url: (q) => 'https://core.ac.uk/search/?q=' + encodeURIComponent(q),
  },
];

const BOOK_EXT = new Set(['.epub', '.mobi', '.azw3', '.pdf', '.txt', '.fb2', '.djvu', '.azw']);
const SEND_METHODS = ['weread-upload', 'kindle-webmail', 'calibre', 'folder', 'hanvon-wifi', 'none'];
const FORMATS = ['epub', 'mobi', 'azw3', 'pdf', 'txt'];
const STATUSES = ['zlib-missing', 'downloaded', 'sent'];

/* ---------- 系统代理（Windows） ---------- */
// Node 的 fetch 默认直连，不走 Windows 系统代理。机器开着代理且直连被 DNS 污染时，
// 探活会全部超时，而浏览器照样能开。这里在进程内补上代理，用户全程无感。
function detectWindowsProxy() {
  if (process.platform !== 'win32') return null;
  try {
    const r = spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { encoding: 'utf8' });
    if (r.status !== 0 || !r.stdout) return null;
    const text = r.stdout;
    const enable = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/.exec(text);
    if (!enable || parseInt(enable[1], 16) === 0) return null; // 只认固定代理；PAC（AutoConfigURL）不解析
    const server = /ProxyServer\s+REG_SZ\s+(\S+)/.exec(text);
    if (!server) return null;
    let value = server[1].trim();
    const https = /(?:^|;)https=([^;]+)/i.exec(value); // "http=a:1;https=b:2" 这种分协议写法
    if (https) value = https[1].trim();
    else if (value.includes('=')) value = value.split(';')[0].split('=')[1].trim();
    if (!value) return null;
    if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
    const override = /ProxyOverride\s+REG_SZ\s+(.+)/.exec(text);
    return { proxy: value, override: override ? override[1].trim() : '' };
  } catch { return null; }
}

function applySystemProxy() {
  if (process.env.BOOK_FINDER_NO_SYSTEM_PROXY) return false;
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY) return false; // 用户已经自己设了
  if (typeof http.setGlobalProxyFromEnv !== 'function') return false; // Node 版本不支持，静默跳过
  const found = detectWindowsProxy();
  if (!found) return false;
  process.env.HTTPS_PROXY = found.proxy;
  process.env.HTTP_PROXY = found.proxy;
  if (found.override && !process.env.NO_PROXY) {
    const list = found.override.split(';').map((s) => s.trim()).filter((s) => s && s !== '<local>');
    process.env.NO_PROXY = ['localhost', '127.0.0.1', ...list].join(',');
  }
  try { http.setGlobalProxyFromEnv(); return true; } catch { return false; }
}
applySystemProxy();

class UsageError extends Error {}

/* ---------- 基础工具 ---------- */

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + NL, 'utf8');
}

const loadConfig = () => Object.assign({ reader: '', format: 'epub', send: { method: 'none' } }, readJson(CONFIG_FILE, {}));
const loadState = () => Object.assign({ quotaExhaustedOn: null, books: {} }, readJson(STATE_FILE, {}));
const today = () => new Date().toISOString().slice(0, 10);
const digitsOnly = (value) => String(value || '').split('-').join('').split(' ').join('').trim();
const hasCjk = (value) => /[\u3400-\u9fff]/.test(String(value || ''));

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) { positional.push(token); continue; }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) { flags[key] = true; } else { flags[key] = next; i += 1; }
  }
  return { positional, flags };
}

function out(data, flags, render) {
  if (flags.json) { console.log(JSON.stringify(data, null, 2)); return; }
  render(data);
}

const str = (flags, key) => (typeof flags[key] === 'string' ? flags[key] : '');

/* ---------- 微信读书官方网关 ---------- */

async function weread(apiName, params, context) {
  const key = process.env.WEREAD_API_KEY;
  if (!key) {
    throw new UsageError(
      '未设置 WEREAD_API_KEY。登录 https://weread.qq.com/r/weread-skills 获取 wrk- 开头的 key，' +
      '设置环境变量后重试；不要把 key 写进 SKILL.md 或仓库。',
    );
  }
  const body = Object.assign({ api_name: apiName, skill_version: SKILL_VERSION }, params);
  if (context) body.context = context;
  const res = await fetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error('微信读书网关返回非 JSON（HTTP ' + res.status + '）：' + text.slice(0, 200));
  }
  if (data.errcode && data.errcode !== 0) {
    throw new Error('微信读书接口报错 errcode=' + data.errcode + ' ' + (data.errmsg || data.msg || ''));
  }
  return data;
}

const toTen = (value) => (value != null ? Number((value / 10).toFixed(1)) : null);

function normalizeSearch(data) {
  const books = [];
  for (const group of data.results || []) {
    for (const item of group.books || []) {
      const info = item.bookInfo || {};
      if (!info.bookId) continue;
      books.push({
        bookId: info.bookId,
        title: info.title || '',
        author: info.author || '',
        publisher: info.publisher || '',
        category: info.category || '',
        payType: info.payType != null ? info.payType : null,
        soldout: info.soldout != null ? info.soldout : null,
        rating: toTen(item.newRating),
        ratingCount: item.newRatingCount != null ? item.newRatingCount : null,
        readerLink: info.readerLink || null,
        deepLink: info.deepLink || null,
        group: group.title || null,
      });
    }
  }
  return books;
}

function normalizeInfo(data) {
  return {
    bookId: data.bookId || null,
    title: data.title || '',
    author: data.author || '',
    translator: data.translator || '',
    publisher: data.publisher || '',
    publishTime: data.publishTime || '',
    isbn: data.isbn || '',
    category: data.category || '',
    intro: data.intro || '',
    wordCount: data.wordCount != null ? data.wordCount : null,
    rating: toTen(data.newRating),
    ratingCount: data.newRatingCount != null ? data.newRatingCount : null,
    readerLink: data.readerLink || null,
    deepLink: data.deepLink || null,
  };
}

/* ---------- 链接生成 ---------- */

function wereadLink(input) {
  if (input.readerLink) return { kind: 'reader', label: '微信读书网页版直接阅读', url: input.readerLink };
  if (input.deepLink) return { kind: 'detail', label: '微信读书书籍详情页', url: input.deepLink };
  if (input.title) {
    return {
      kind: 'search',
      label: '微信读书站内搜索页',
      url: 'https://weread.qq.com/web/search/books?keyword=' + encodeURIComponent(input.title),
      note: '接口没有返回直达链接时的兜底，需要用户在结果里点第一本',
    };
  }
  return null;
}

function buildQueries(input) {
  const queries = [];
  if (input.isbn) queries.push({ kind: 'isbn', q: digitsOnly(input.isbn) });
  const withAuthor = [input.title, input.author].filter(Boolean).join(' ').trim();
  if (withAuthor) queries.push({ kind: 'title+author', q: withAuthor });
  return queries;
}

export function buildOpenLinks(input, options) {
  const opts = options || {};
  const kind = opts.kind || 'book';
  const allLangs = Boolean(opts.allLangs);
  const isbn = digitsOnly(input.isbn);
  const title = String(input.title || '').trim();
  const withAuthor = [input.title, input.author].filter(Boolean).join(' ').trim();
  const doi = String(input.doi || '').trim();
  const textForLang = withAuthor || title;
  const isCjk = textForLang ? hasCjk(textForLang) : null;
  const results = [];
  for (const src of OPEN_SOURCES) {
    if (kind !== 'all' && src.category !== kind) continue;
    if (!allLangs && isCjk !== null && src.lang !== 'any') {
      if ((isCjk && src.lang !== 'zh') || (!isCjk && src.lang !== 'en')) continue;
    }
    const items = [];
    if (src.supportsIsbn && isbn) {
      items.push({ kind: 'isbn', q: isbn, url: src.url(isbn) });
    }
    const textQuery = src.titleOnly ? (title || withAuthor) : withAuthor;
    if (textQuery) {
      items.push({ kind: src.titleOnly && title ? 'title' : 'title+author', q: textQuery, url: src.url(textQuery) });
    }
    if (items.length > 0) {
      results.push({ id: src.id, name: src.name, category: src.category, note: src.note, items });
    }
  }
  if (kind === 'paper' || kind === 'all') {
    results.push({
      id: 'unpaywall',
      name: 'Unpaywall',
      category: 'paper',
      note: '按 DOI 查合法开放获取全文（无关键词搜索页，需在页面粘贴 DOI 或装浏览器插件）'
        + (doi ? '；当前 DOI：' + doi : ''),
      doi: doi || null,
      items: [{
        kind: 'doi-tool',
        q: doi || '',
        url: 'https://unpaywall.org/products/simple-query-tool',
      }],
    });
  }
  return results;
}

function buildLinks(input, zlibDomain, annaDomain, options) {
  const opts = options || {};
  const queries = buildQueries(input);
  return {
    queries,
    zlib: queries.map((x) => ({ kind: x.kind, q: x.q, url: zlibDomain + '/s/' + encodeURIComponent(x.q) })),
    // Anna's Archive 已于 2026-12-16 停服，默认不输出；仅在 --include-anna 时保留旧格式链接
    anna: opts.includeAnna && annaDomain
      ? queries.map((x) => ({
        kind: x.kind, q: x.q,
        url: 'https://' + annaDomain + '/search?q=' + encodeURIComponent(x.q) + '&check=1',
      }))
      : [],
    open: buildOpenLinks(input, opts),
  };
}

async function probeZlib(domain) {
  try {
    const res = await fetch(domain + '/eapi/info/ok', { signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    return { domain, alive: res.ok && text.length > 0, status: res.status };
  } catch (err) { return { domain, alive: false, error: err.name || String(err) }; }
}

export function classifyAnnaResponse(status, text) {
  if (status === 403) {
    return { alive: false, shutdown: false, status, note: '站点拦截脚本访问（无法确认是否仍为停服页）' };
  }
  if (status === 451) {
    return { alive: false, shutdown: false, status, note: '页面因法律原因不可访问' };
  }
  if (status >= 400) {
    return { alive: false, shutdown: false, status };
  }
  const lower = String(text || '').toLowerCase();
  if (ANNA_SHUTDOWN_MARKERS.some((marker) => lower.includes(marker))) {
    return {
      alive: false,
      shutdown: true,
      status,
      note: '返回关停公告页（2026-12-16 起停服）；勿信未经 PGP 签名的「复活」声明',
    };
  }
  return {
    alive: status >= 200 && status < 300,
    shutdown: false,
    status,
    note: '未检测到停服公告文本；域名可能已变更或被接管，请先按 references/annas-archive-verification.md 用 PGP 公钥核验',
  };
}

export async function probeAnna(domain) {
  try {
    const res = await fetch('https://' + domain + '/', { method: 'GET', signal: AbortSignal.timeout(8000) });
    const text = (await res.text()).slice(0, 8192);
    return Object.assign({ domain }, classifyAnnaResponse(res.status, text));
  } catch (err) {
    return { domain, alive: false, shutdown: false, error: err.name || String(err) };
  }
}

async function pickDomains(config, useProbe, includeAnna) {
  const annaEnabled = Boolean(includeAnna);
  const picked = {
    zlib: config.zlibDomain || ZLIB_DOMAINS[0],
    anna: annaEnabled ? (config.annaDomain || ANNA_DOMAINS[0]) : null,
    annaEnabled,
    annaShutdown: annaEnabled ? null : true,
    probed: false, zlibAlive: null, annaAlive: null,
  };
  if (!useProbe) return picked;
  const zlibList = await Promise.all(ZLIB_DOMAINS.map(probeZlib));
  picked.probed = true;
  picked.zlibProbes = zlibList;
  const zlibHit = zlibList.find((x) => x.alive);
  picked.zlibAlive = Boolean(zlibHit);
  if (!config.zlibDomain && zlibHit) picked.zlib = zlibHit.domain;
  if (annaEnabled) {
    const annaTargets = config.annaDomain && !ANNA_DOMAINS.includes(config.annaDomain)
      ? [config.annaDomain, ...ANNA_DOMAINS]
      : ANNA_DOMAINS;
    const annaList = await Promise.all(annaTargets.map(probeAnna));
    picked.annaProbes = annaList;
    const annaHit = annaList.find((x) => x.alive);
    picked.annaAlive = Boolean(annaHit);
    picked.annaShutdown = annaList.length > 0 && annaList.every((x) => x.shutdown);
    if (!config.annaDomain && annaHit) picked.anna = annaHit.domain;
  }
  return picked;
}

export function orderSites(isbn, state, annaEnabled) {
  const quotaOut = state.quotaExhaustedOn === today();
  const entry = isbn ? state.books[isbn] || {} : {};
  const zlibMissing = Boolean(entry['zlib-missing']);
  const reasons = [];
  if (quotaOut) reasons.push('Z-Library 今日额度已标记用完（' + state.quotaExhaustedOn + '）');
  if (zlibMissing) reasons.push('Z-Library 已标记为搜不到这本书');
  let first = 'zlib';
  if (quotaOut || zlibMissing) {
    if (annaEnabled) {
      first = 'anna';
    } else {
      first = 'open';
      reasons.push("Anna's Archive 已停服（2026-12-16），改用公版/开放获取源优先；如需临时输出旧链接请加 --include-anna");
    }
  }
  return { first, quotaExhaustedToday: quotaOut, zlibMissing, reasons };
}

async function assembleLinks(input, options) {
  const opts = options || {};
  const config = opts.config || loadConfig();
  const state = opts.state || loadState();
  const includeAnna = Boolean(opts.includeAnna);
  const kind = opts.kind || 'book';
  const allLangs = Boolean(opts.allLangs);
  const domains = await pickDomains(config, opts.probe !== false, includeAnna);
  return {
    kind,
    annaStatus: ANNA_STATUS,
    book: {
      title: input.title || '',
      author: input.author || '',
      isbn: input.isbn || '',
      doi: input.doi || '',
      bookId: input.bookId || null,
    },
    weread: wereadLink(input),
    domains: {
      zlib: domains.zlib, anna: domains.anna,
      annaEnabled: domains.annaEnabled, annaShutdown: domains.annaShutdown,
      probed: domains.probed,
      zlibAlive: domains.zlibAlive, annaAlive: domains.annaAlive,
    },
    links: buildLinks(input, domains.zlib, domains.anna, { includeAnna, kind, allLangs }),
    order: orderSites(input.isbn, state, includeAnna),
  };
}

function renderLinks(r) {
  console.log((r.book.title || '(未提供书名)')
    + (r.book.author ? ' — ' + r.book.author : '')
    + (r.book.isbn ? '  ISBN ' + r.book.isbn : '')
    + (r.book.doi ? '  DOI ' + r.book.doi : ''));
  if (r.weread) {
    console.log('');
    console.log('[微信读书] ' + r.weread.label);
    console.log('  ' + r.weread.url);
    if (r.weread.note) console.log('  注：' + r.weread.note);
  }
  if (r.order.reasons.length) { console.log(''); console.log('顺序调整：' + r.order.reasons.join('；')); }

  const printZlib = (label) => {
    if (!r.links.zlib.length) return;
    console.log('');
    console.log('[' + label + '] ' + r.domains.zlib);
    for (const item of r.links.zlib) console.log('  ' + item.kind + ': ' + item.url);
  };
  const printOpen = (label) => {
    console.log('');
    console.log('[' + label + ']（' + r.kind + '）');
    if (!r.links.open.length) {
      console.log('  （当前仅提供 ISBN 且无匹配源；补充 --title 可获得更多公版/开放获取检索链接）');
      return;
    }
    for (const src of r.links.open) {
      console.log('  ' + src.name + ' — ' + src.note);
      for (const item of src.items) console.log('    ' + item.kind + ': ' + item.url);
    }
  };
  const printAnna = () => {
    console.log('');
    if (r.domains.annaEnabled && r.links.anna.length) {
      console.log("[Anna's Archive（已标记停服，仅临时显示）] " + r.domains.anna);
      console.log('  注：请先按 references/annas-archive-verification.md 用 PGP 公钥核验，勿轻信仿冒站');
      for (const item of r.links.anna) console.log('  ' + item.kind + ': ' + item.url);
    } else {
      console.log("[Anna's Archive] 已停服（2026-12-16），默认跳过；核验重启声明见 references/annas-archive-verification.md（加 --include-anna 可临时输出旧链接）");
    }
  };

  if (r.order.first === 'open') {
    printOpen('公版 / 开放获取源（优先）');
    printZlib('Z-Library');
    printAnna();
  } else if (r.order.first === 'anna') {
    printAnna();
    printZlib('Z-Library');
    printOpen('公版 / 开放获取源');
  } else {
    printZlib('Z-Library（优先）');
    printOpen('公版 / 开放获取源');
    printAnna();
  }
  if (r.kind === 'book') {
    console.log('');
    console.log('提示：加 --kind academic / paper / all 可追加 DOAB、OAPEN、arXiv、Semantic Scholar、CORE、Unpaywall。');
  }
  if (r.domains.probed && r.domains.zlibAlive === false) {
    console.log('');
    console.log('提示：Z-Library 域名从本机探活失败（网络受限或域名变动），链接仍可用浏览器打开；必要时换域名。');
  }
}

/* ---------- 命令 ---------- */

async function cmdSearch(positional, flags) {
  const keyword = positional[0];
  if (!keyword) throw new UsageError('用法: search <关键词> [--scope 10] [--context "用户原话"] [--json]');
  const scope = flags.scope ? Number(flags.scope) : 10;
  const context = str(flags, 'context') || keyword;
  const data = await weread('/store/search', { keyword, scope }, context);
  const books = normalizeSearch(data);
  out({ keyword, scope, hasMore: data.hasMore != null ? data.hasMore : null, books }, flags, (d) => {
    if (!d.books.length) { console.log('没在微信读书书城找到「' + d.keyword + '」。'); return; }
    console.log('为您找到 ' + d.books.length + ' 条结果（关键词：' + d.keyword + '）：');
    d.books.forEach((b, i) => {
      console.log((i + 1) + '. ' + b.title + ' — ' + b.author
        + (b.rating != null ? ' 评分 ' + b.rating : '')
        + (b.soldout ? ' [已下架]' : ''));
      if (b.readerLink) console.log('   阅读: ' + b.readerLink);
    });
  });
}

async function cmdInfo(positional, flags) {
  const bookId = positional[0];
  if (!bookId) throw new UsageError('用法: info <bookId> [--json]');
  const data = normalizeInfo(await weread('/book/info', { bookId }));
  out(data, flags, (d) => {
    console.log(d.title + ' — ' + d.author + (d.translator ? '（译：' + d.translator + '）' : ''));
    console.log('出版社: ' + (d.publisher || '未知') + '  出版时间: ' + (d.publishTime || '未知'));
    console.log('ISBN: ' + (d.isbn || '接口未返回'));
    if (d.rating != null) console.log('评分: ' + d.rating + '（' + (d.ratingCount || 0) + ' 人）');
    if (d.readerLink) console.log('阅读: ' + d.readerLink);
    else if (d.deepLink) console.log('详情: ' + d.deepLink);
  });
}

function parseKind(flags) {
  const kind = str(flags, 'kind') || 'book';
  if (!KINDS.includes(kind)) throw new UsageError('--kind 只能是: ' + KINDS.join(' / '));
  return kind;
}

async function cmdPlan(positional, flags) {
  const keyword = positional[0];
  if (!keyword) throw new UsageError('用法: plan <关键词> [--pick <序号>] [--scope 10] [--context "用户原话"] [--kind <book|academic|paper|all>] [--all-langs] [--include-anna] [--no-probe] [--json]');
  const kind = parseKind(flags);
  const scope = flags.scope ? Number(flags.scope) : 10;
  const context = str(flags, 'context') || keyword;
  const candidates = normalizeSearch(await weread('/store/search', { keyword, scope }, context));
  if (!candidates.length) {
    out({ keyword, candidates: [], chosen: null }, flags, () => console.log('没在微信读书书城找到「' + keyword + '」。'));
    return;
  }
  const pick = flags.pick ? Number(flags.pick) : null;
  if (!pick) {
    out({ keyword, candidates, chosen: null }, flags, (d) => {
      console.log('为您找到 ' + d.candidates.length + ' 条结果，选定后跑 plan ' + keyword + ' --pick <序号>：');
      d.candidates.forEach((b, i) => {
        console.log((i + 1) + '. ' + b.title + ' — ' + b.author
          + (b.rating != null ? ' 评分 ' + b.rating : '')
          + (b.soldout ? ' [已下架]' : ''));
        if (b.readerLink) console.log('   阅读: ' + b.readerLink);
      });
    });
    return;
  }
  const chosen = candidates[pick - 1];
  if (!chosen) throw new UsageError('--pick ' + pick + ' 超出范围（共 ' + candidates.length + ' 条）');
  const info = normalizeInfo(await weread('/book/info', { bookId: chosen.bookId }));
  const result = await assembleLinks({
    isbn: info.isbn,
    title: info.title || chosen.title,
    author: info.author || chosen.author,
    bookId: chosen.bookId,
    readerLink: info.readerLink || chosen.readerLink,
    deepLink: info.deepLink || chosen.deepLink,
  }, {
    probe: !flags['no-probe'],
    includeAnna: Boolean(flags['include-anna']),
    kind,
    allLangs: Boolean(flags['all-langs']),
  });
  result.candidates = candidates;
  result.chosenIndex = pick;
  out(result, flags, (d) => {
    renderLinks(d);
    if (!d.book.isbn) {
      console.log('');
      console.log('注意：微信读书没有返回 ISBN，只能用「书名+作者」搜索，命中精度会下降。');
    }
  });
}

async function cmdLinks(positional, flags) {
  const kind = parseKind(flags);
  const input = {
    isbn: str(flags, 'isbn'),
    title: str(flags, 'title') || positional[0] || '',
    author: str(flags, 'author'),
    doi: str(flags, 'doi'),
    bookId: str(flags, 'book-id') || null,
    readerLink: str(flags, 'reader-link') || null,
    deepLink: str(flags, 'deep-link') || null,
  };
  if (!input.isbn && !input.title && !input.doi) {
    throw new UsageError('用法: links --isbn <ISBN> [--title <书名>] [--author <作者>] [--doi <DOI>] [--kind <book|academic|paper|all>] [--all-langs] [--include-anna] [--reader-link <url>] [--no-probe] [--json]');
  }
  const result = await assembleLinks(input, {
    probe: !flags['no-probe'],
    includeAnna: Boolean(flags['include-anna']),
    kind,
    allLangs: Boolean(flags['all-langs']),
  });
  out(result, flags, renderLinks);
}

async function cmdProbe(flags) {
  const zlib = await Promise.all(ZLIB_DOMAINS.map(probeZlib));
  const anna = await Promise.all(ANNA_DOMAINS.map(probeAnna));
  out({ zlib, anna }, flags, (d) => {
    console.log('Z-Library:');
    d.zlib.forEach((x) => console.log('  ' + (x.alive ? 'OK  ' : 'FAIL') + ' ' + x.domain
      + ' ' + (x.status != null ? x.status : '') + ' ' + (x.error || '')));
    console.log("Anna's Archive:");
    d.anna.forEach((x) => console.log('  ' + (x.alive ? 'OK  ' : (x.shutdown ? 'DOWN' : 'FAIL')) + ' ' + x.domain
      + ' ' + (x.status != null ? x.status : '') + ' ' + (x.error || '') + ' ' + (x.note || '')));
  });
}

function cmdConfig(positional, flags) {
  const action = positional[0] || 'show';
  if (action === 'path') { console.log(DATA_DIR); return; }
  if (action === 'init') {
    console.log('首次使用先问用户这几件事，再用 config set 逐条写入：');
    console.log('  reader              阅读器（微信读书 / Kindle / 文石 / Koodo / 纸质书…）');
    console.log('  format              首选格式（' + FORMATS.join(' / ') + '）');
    console.log('  send.method         发送方式（' + SEND_METHODS.join(' / ') + '）');
    console.log('  send.downloadDir    下载目录（默认系统 Downloads）');
    console.log('  send.targetDir      folder 方式的目标目录');
    console.log('  send.kindleAddress  kindle-webmail 方式的收件地址');
    console.log('  send.mailProvider   kindle-webmail 方式的邮箱（gmail / outlook / qq / 163）');
    console.log('  send.hanvonUrl      hanvon-wifi 方式的传书页地址（例如 http://192.168.2.95:9310）');
    console.log("  zlibDomain / annaDomain  手动指定域名（可选；Anna's Archive 默认停用，需先 PGP 验真并配合 --include-anna）");
    console.log('数据区：' + DATA_DIR);
    return;
  }
  if (action === 'show') { out(loadConfig(), flags, (c) => console.log(JSON.stringify(c, null, 2))); return; }
  if (action === 'set') {
    const key = positional[1];
    const value = positional[2];
    if (!key || value === undefined) throw new UsageError('用法: config set <key> <value>');
    if (key === 'send.method' && !SEND_METHODS.includes(value)) {
      throw new UsageError('send.method 只能是: ' + SEND_METHODS.join(' / '));
    }
    if (key === 'format' && !FORMATS.includes(value)) {
      throw new UsageError('format 只能是: ' + FORMATS.join(' / '));
    }
    const config = loadConfig();
    const parts = key.split('.');
    let node = config;
    for (const part of parts.slice(0, -1)) { node[part] = node[part] || {}; node = node[part]; }
    node[parts[parts.length - 1]] = value;
    writeJson(CONFIG_FILE, config);
    console.log('已写入 ' + key + ' = ' + value + '（' + CONFIG_FILE + '）');
    return;
  }
  throw new UsageError('用法: config show | init | path | set <key> <value>');
}

function cmdState(positional, flags) {
  const action = positional[0] || 'show';
  const state = loadState();
  if (action === 'show') { out(state, flags, (s) => console.log(JSON.stringify(s, null, 2))); return; }
  if (action === 'quota-exhausted') {
    state.quotaExhaustedOn = str(flags, 'date') || today();
    writeJson(STATE_FILE, state);
    console.log("已标记 Z-Library 额度用完（" + state.quotaExhaustedOn + "），当天后续请求优先公版/开放获取源（Anna's Archive 已停服；加 --include-anna 可临时显示旧链接）。");
    return;
  }
  if (action === 'quota-reset') {
    state.quotaExhaustedOn = null;
    writeJson(STATE_FILE, state);
    console.log('已清除额度标记，恢复 Z-Library 优先。');
    return;
  }
  if (action === 'mark') {
    const isbn = str(flags, 'isbn');
    const status = str(flags, 'status');
    if (!isbn || !STATUSES.includes(status)) {
      throw new UsageError('用法: state mark --isbn <ISBN> --status <' + STATUSES.join('|') + '> [--title t] [--file p]');
    }
    const entry = state.books[isbn] || {};
    if (str(flags, 'title')) entry.title = str(flags, 'title');
    if (str(flags, 'file')) entry.file = str(flags, 'file');
    entry[status] = today();
    state.books[isbn] = entry;
    writeJson(STATE_FILE, state);
    console.log('已记录 ' + isbn + ' ' + status + ' = ' + entry[status]);
    return;
  }
  if (action === 'clear') {
    const isbn = str(flags, 'isbn');
    if (!isbn) throw new UsageError('用法: state clear --isbn <ISBN> [--status <status>]');
    const status = str(flags, 'status');
    if (status && !STATUSES.includes(status)) throw new UsageError('status 只能是: ' + STATUSES.join(' / '));
    if (!state.books[isbn]) { console.log('没有 ' + isbn + ' 的记录'); return; }
    if (status) delete state.books[isbn][status]; else delete state.books[isbn];
    writeJson(STATE_FILE, state);
    console.log('已清除 ' + isbn + (status ? ' 的 ' + status : ' 的全部记录'));
    return;
  }
  throw new UsageError('用法: state show | quota-exhausted [--date YYYY-MM-DD] | quota-reset | mark --isbn <ISBN> --status <status> | clear --isbn <ISBN> [--status <status>]');
}

/* ---------- 发送到阅读器 ---------- */

function downloadDir(config) {
  if (config.send && config.send.downloadDir) return resolve(config.send.downloadDir);
  if (process.env.BOOK_FINDER_DOWNLOAD_DIR) return resolve(process.env.BOOK_FINDER_DOWNLOAD_DIR);
  return join(homedir(), 'Downloads');
}

function isWordChar(ch) {
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c >= 0x4e00;
}

function normalizeName(value) {
  let result = '';
  for (const ch of String(value || '')) { if (isWordChar(ch)) result += ch.toLowerCase(); }
  return result;
}

function findDownloadedFile(options) {
  const dir = options.dir;
  if (!existsSync(dir)) return { file: null, candidates: [], reason: '下载目录不存在：' + dir };
  const cutoff = Date.now() - options.sinceMinutes * 60 * 1000;
  const isbnDigits = digitsOnly(options.isbn);
  const titleKey = normalizeName(options.title);
  const candidates = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    let stat;
    try { stat = statSync(full); } catch { continue; }
    if (!stat.isFile() || !BOOK_EXT.has(extname(name).toLowerCase())) continue;
    if (stat.mtimeMs < cutoff) continue;
    const key = normalizeName(name);
    let score = 0;
    if (isbnDigits && key.includes(isbnDigits)) score += 10;
    if (titleKey && key.includes(titleKey)) score += 5;
    candidates.push({ file: full, name, mtimeMs: stat.mtimeMs, score });
  }
  candidates.sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs);
  if (!candidates.length) {
    return { file: null, candidates, reason: '最近 ' + options.sinceMinutes + ' 分钟内 ' + dir + ' 里没有新电子书' };
  }
  if (candidates[0].score === 0 && !options.any) {
    return {
      file: null, candidates,
      reason: '有新文件但文件名对不上 ISBN/书名；确认就是要它请加 --any，或用 --file 指定',
    };
  }
  return { file: candidates[0].file, candidates, reason: null };
}

function openTarget(kind, target) {
  if (process.platform === 'win32') {
    if (kind === 'reveal') return spawnSync('explorer', ['/select,' + target], { detached: true });
    return spawnSync('cmd', ['/c', 'start', '', target], { detached: true });
  }
  if (process.platform === 'darwin') {
    return spawnSync('open', kind === 'reveal' ? ['-R', target] : [target], { detached: true });
  }
  return spawnSync('xdg-open', [target], { detached: true });
}

function mailComposeUrl(provider, address, subject) {
  const to = encodeURIComponent(address || '');
  const su = encodeURIComponent(subject || '');
  if (provider === 'gmail') return 'https://mail.google.com/mail/?view=cm&fs=1&to=' + to + '&su=' + su;
  if (provider === 'outlook') return 'https://outlook.live.com/mail/0/deeplink/compose?to=' + to + '&subject=' + su;
  if (provider === 'qq') return 'https://mail.qq.com/';
  if (provider === '163') return 'https://mail.163.com/';
  return null;
}

function hanvonUrl(raw) {
  if (!raw) return null;
  let value = String(raw).trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
  return value.replace(/\/+$/, '');
}

// 设备上的 WiFi 传书服务会自动关，端口不通时直接告诉用户去设备上打开，而不是打开一个报错页面。
function probeTcp(url, timeoutMs) {
  return new Promise((done) => {
    let target;
    try { target = new URL(url); } catch { return done({ ok: false, error: '地址无法解析' }); }
    const port = target.port ? Number(target.port) : (target.protocol === 'https:' ? 443 : 80);
    const socket = net.connect({ host: target.hostname, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      done(Object.assign({ host: target.hostname, port }, result));
    };
    socket.setTimeout(timeoutMs || 1500);
    socket.once('connect', () => finish({ ok: true }));
    socket.once('timeout', () => finish({ ok: false, error: '连接超时' }));
    socket.once('error', (err) => finish({ ok: false, error: err.code || err.message }));
  });
}

async function cmdSend(positional, flags) {
  const config = loadConfig();
  const method = (config.send && config.send.method) || 'none';
  const dir = downloadDir(config);
  const sinceMinutes = flags['since-minutes'] ? Number(flags['since-minutes']) : 180;
  let file = str(flags, 'file') ? resolve(str(flags, 'file')) : null;
  let candidates = [];
  if (!file) {
    const found = findDownloadedFile({
      dir, sinceMinutes,
      isbn: str(flags, 'isbn'),
      title: str(flags, 'title') || positional[0] || '',
      any: Boolean(flags.any),
    });
    candidates = found.candidates;
    if (!found.file) {
      out({
        ok: false, method, downloadDir: dir, reason: found.reason,
        candidates: candidates.map((c) => c.name),
      }, flags, (d) => {
        console.log('没找到可发送的文件：' + d.reason);
        if (d.candidates.length) console.log('候选：' + d.candidates.join(' | '));
        console.log('用 --file <路径> 指定、--any 接受最新文件，或 --since-minutes 放大时间窗。');
      });
      process.exitCode = 1;
      return;
    }
    file = found.file;
  }
  if (!existsSync(file)) throw new UsageError('文件不存在：' + file);

  const actions = [];
  if (method === 'weread-upload') {
    actions.push({ kind: 'open', target: 'https://weread.qq.com/web/upload', note: '在打开的页面里把文件拖进去' });
    actions.push({ kind: 'reveal', target: file, note: '在文件夹里选中该文件' });
  } else if (method === 'kindle-webmail') {
    const url = mailComposeUrl(config.send && config.send.mailProvider, config.send && config.send.kindleAddress, 'Convert ' + basename(file));
    if (!url) throw new UsageError('kindle-webmail 需要先设置 send.mailProvider（gmail/outlook/qq/163）和 send.kindleAddress');
    actions.push({ kind: 'open', target: url, note: '在邮件里把文件作为附件发给 Kindle 地址' });
    actions.push({ kind: 'reveal', target: file, note: '在文件夹里选中该文件' });
  } else if (method === 'calibre') {
    const probe = spawnSync('calibredb', ['--version'], { encoding: 'utf8' });
    if (probe.error) throw new UsageError('找不到 calibredb，请先安装 Calibre 或改用 folder 方式');
    actions.push({ kind: 'run', cmd: 'calibredb', args: ['add', file], note: '入库到 Calibre 书库' });
  } else if (method === 'folder') {
    const targetDir = config.send && config.send.targetDir;
    if (!targetDir) throw new UsageError('folder 方式需要先设置 send.targetDir');
    const dest = join(resolve(targetDir), basename(file));
    actions.push({ kind: 'copy', from: file, to: dest, note: '复制到阅读器同步目录' });
    actions.push({ kind: 'open', target: resolve(targetDir), note: '打开目标目录' });
  } else if (method === 'hanvon-wifi') {
    const url = hanvonUrl(config.send && config.send.hanvonUrl);
    if (!url) throw new UsageError('hanvon-wifi 需要先设置 send.hanvonUrl，例如 http://192.168.2.95:9310');
    const reach = flags['dry-run'] ? { ok: null, skipped: true } : await probeTcp(url);
    if (reach.ok === false) {
      out({
        ok: false, method, file, downloadDir: dir, hanvonUrl: url,
        reason: '设备传书服务没开：' + url + ' 连不上（' + reach.error + '）',
      }, flags, () => {
        console.log('连不上 ' + url + '（' + reach.error + '）。');
        console.log('请先在阅读器上打开「WiFi 传书」，确认屏幕上的地址和端口，再重跑 send。');
        console.log('文件已定位：' + file);
      });
      process.exitCode = 1;
      return;
    }
    actions.push({ kind: 'open', target: url, note: '在传书页点 Choose Files，或把文件拖进去' });
    actions.push({ kind: 'reveal', target: file, note: '在文件夹里选中该文件' });
  } else {
    actions.push({ kind: 'none', target: file, note: '未配置发送方式（send.method = none），只定位文件' });
  }

  const results = [];
  for (const action of actions) {
    if (flags['dry-run']) { results.push(Object.assign({}, action, { executed: false })); continue; }
    if (action.kind === 'run') {
      const run = spawnSync(action.cmd, action.args, { encoding: 'utf8' });
      results.push(Object.assign({}, action, {
        executed: true, status: run.status,
        stdout: (run.stdout || '').trim(), stderr: (run.stderr || '').trim(),
      }));
    } else if (action.kind === 'copy') {
      mkdirSync(dirname(action.to), { recursive: true });
      copyFileSync(action.from, action.to);
      results.push(Object.assign({}, action, { executed: true }));
    } else if (action.kind === 'none') {
      results.push(Object.assign({}, action, { executed: true }));
    } else {
      const run = openTarget(action.kind, action.target);
      results.push(Object.assign({}, action, {
        executed: true, status: run.status != null ? run.status : null,
        error: run.error ? String(run.error) : null,
      }));
    }
  }

  const isbn = str(flags, 'isbn');
  if (!flags['dry-run'] && isbn) {
    const state = loadState();
    const entry = state.books[isbn] || {};
    if (str(flags, 'title')) entry.title = str(flags, 'title');
    entry.file = file;
    entry.downloaded = today();
    if (method !== 'none') entry.sent = today();
    state.books[isbn] = entry;
    writeJson(STATE_FILE, state);
  }

  out({
    ok: true, method, file, downloadDir: dir, actions: results,
    candidates: candidates.map((c) => c.name),
  }, flags, (d) => {
    console.log('文件：' + d.file);
    console.log('方式：' + d.method);
    for (const a of d.actions) {
      const what = a.kind === 'run' ? a.cmd + ' ' + a.args.join(' ') : (a.to || a.target);
      console.log('  [' + (a.executed ? '已执行' : '预演') + '] ' + a.kind + ': ' + what + ' — ' + a.note);
      if (a.error) console.log('    打开失败：' + a.error);
      if (a.stderr) console.log('    ' + a.stderr);
    }
  });
}

function cmdDoctor(flags) {
  const config = loadConfig();
  const dir = downloadDir(config);
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  add('Node 版本', Number(process.versions.node.split('.')[0]) >= 18, 'v' + process.versions.node);
  add('WEREAD_API_KEY', Boolean(process.env.WEREAD_API_KEY),
    process.env.WEREAD_API_KEY ? '已设置' : '未设置：search / info / plan 不可用');
  add('数据区', true, DATA_DIR);
  add('配置文件', existsSync(CONFIG_FILE), existsSync(CONFIG_FILE) ? CONFIG_FILE : '尚未创建，跑 config init 看要问什么');
  add('发送方式', SEND_METHODS.includes((config.send && config.send.method) || 'none'), (config.send && config.send.method) || 'none');
  add('下载目录', existsSync(dir), dir);
  if (config.send && config.send.method === 'hanvon-wifi') {
    add('传书页地址', Boolean(config.send.hanvonUrl),
      config.send.hanvonUrl || '未设置：config set send.hanvonUrl http://<设备IP>:9310');
  }
  out({ ok: checks.every((c) => c.ok), checks, config }, flags, (d) => {
    d.checks.forEach((c) => console.log((c.ok ? 'OK  ' : 'WARN') + ' ' + c.name + ': ' + c.detail));
  });
}

/* ---------- 入口 ---------- */

const HELP = [
  'book-finder — 找书、给下载入口、打开发送到阅读器的方式',
  '',
  '  search <关键词> [--scope 10] [--context "用户原话"] [--json]',
  '  info <bookId> [--json]',
  '  plan <关键词> [--pick <序号>] [--scope 10] [--kind <book|academic|paper|all>] [--all-langs] [--include-anna] [--no-probe] [--json]',
  '  links --isbn <ISBN> [--title <书名>] [--author <作者>] [--doi <DOI>] [--kind <book|academic|paper|all>] [--all-langs] [--include-anna] [--reader-link <url>] [--no-probe] [--json]',
  '  probe [--json]',
  '  config show | init | path | set <key> <value>',
  '  state show | quota-exhausted [--date YYYY-MM-DD] | quota-reset | mark --isbn <ISBN> --status <zlib-missing|downloaded|sent> | clear --isbn <ISBN> [--status <status>]',
  '  send [--file <路径>] [--isbn <ISBN>] [--title <书名>] [--since-minutes 180] [--any] [--dry-run] [--json]',
  '  doctor [--json]',
  '',
  '环境变量：WEREAD_API_KEY（必需，wrk- 开头）、BOOK_FINDER_DATA_DIR（数据区，默认 <skill>/data）、',
  'BOOK_FINDER_DOWNLOAD_DIR（下载目录兜底）、WEREAD_SKILL_VERSION（默认 ' + SKILL_VERSION + '）',
].join(NL);

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed.positional.shift();
  if (!command || command === 'help' || parsed.flags.help) { console.log(HELP); return; }
  const table = {
    search: cmdSearch, info: cmdInfo, plan: cmdPlan, links: cmdLinks, probe: cmdProbe,
    config: cmdConfig, state: cmdState, send: cmdSend, doctor: cmdDoctor,
  };
  const handler = table[command];
  if (!handler) throw new UsageError('未知命令：' + command + NL + NL + HELP);
  await handler(parsed.positional, parsed.flags);
}

function sameFile(a, b) {
  try { return realpathSync(a).toLowerCase() === realpathSync(b).toLowerCase(); } catch {
    return resolve(a).toLowerCase() === resolve(b).toLowerCase();
  }
}

if (process.argv[1] && sameFile(fileURLToPath(import.meta.url), process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof UsageError ? err.message : '失败：' + err.message);
    process.exitCode = err instanceof UsageError ? 2 : 1;
  });
}
