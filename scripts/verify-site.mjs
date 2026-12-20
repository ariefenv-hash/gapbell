#!/usr/bin/env node
/** 校验 _site/ 的版本化引用与源码一致性；node scripts/verify-site.mjs [目录] */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const DIR = process.argv[2] || '_site';
const ok = [], bad = [];
const check = (c, m) => (c ? ok : bad).push(m);
const rd = (p) => readFileSync(join(DIR, p), 'utf8');
const html = rd('index.html');
const jsFiles = readdirSync('js').filter(f => f.endsWith('.js'));
const srcJs = jsFiles.map(f => readFileSync(join('js', f)));
let h = createHash('sha256');
h.update(Buffer.from('custom.css'));
h.update(readFileSync('css/custom.css'));
jsFiles.forEach((f, i) => { h.update(Buffer.from(f)); h.update(srcJs[i]); });
const V = h.digest('hex').slice(0, 10);

check(html.includes(`css/custom.css?v=${V}`), `CSS 引用带版本 ${V}`);
check(html.includes(`js/main.js?v=${V}`), `入口 JS 引用带版本 ${V}`);
check(html.includes(`<span id="build-stamp">${V}</span>`), '可见构建指纹与版本一致');
check(html.includes('no-cache, no-store, must-revalidate'), '入口 HTML 禁用缓存');
check(!/href="css\/custom\.css"|src="js\/main\.js"/.test(html), '无裸资源引用');

const siteJs = readdirSync(join(DIR, 'js')).filter(f => f.endsWith('.js')).map(f => rd('js/' + f)).join('\n');
const imports = [...siteJs.matchAll(/from\s+['"]\.\/([A-Za-z0-9_\-]+\.js)(\?v=[0-9a-f]+)?['"]/g)];
check(imports.length === 4, `4 条静态 import（实得 ${imports.length}）`);
check(imports.every(m => m[2] === `?v=${V}`), '所有 import 都带正确版本号');
const workers = [...siteJs.matchAll(/new URL\(['"]\.\/([A-Za-z0-9_\-]+\.js)(\?v=[0-9a-f]+)?['"],\s*import\.meta\.url\)/g)];
check(workers.length === 1 && workers[0][2] === `?v=${V}`, 'Worker URL 带正确版本号');
check(!/from\s+['"]\.\/[A-Za-z0-9_\-]+\.js['"]/.test(siteJs), '无裸 import');
check(!/new URL\(['"]\.\/[A-Za-z0-9_\-]+\.js['"],/.test(siteJs), '无裸 Worker URL');
for (const f of jsFiles) check(existsSync(join(DIR, 'js', f)), `站点含 js/${f}`);
check(existsSync(join(DIR, 'css', 'custom.css')), '站点含 css/custom.css');
check(!existsSync(join(DIR, 'package.json')), '站点不含工程文件');
// 源码↔站点：除引用改写外内容一致
for (const f of jsFiles) {
  const a = readFileSync(join('js', f), 'utf8');
  const b = rd('js/' + f);
  check(b.replace(new RegExp(`\\?v=${V}`, 'g'), '') === a, `js/${f} 未发生非版本改动`);
}

console.log(`\n  站点版本化 ${ok.length} 项 / 失败 ${bad.length} · version ${V}`);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); process.exit(1); }
console.log('  ✅ 缓存击穿 / 引用闭合 / 指纹可见 / 内容一致');
