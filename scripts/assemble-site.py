#!/usr/bin/env python3
"""把仓库源码装配成 Pages 静态集 `_site/`，并为所有本地资源注入内容版本号。

为什么需要它（第 13 轮实错）：
  index.html 引用 `css/custom.css` / `js/main.js`，文件名永远不变。
  GitHub Pages 对静态资源给 max-age=600，移动端 Chrome 还会用启发式缓存；
  CI 部署 success 后刷新页面，浏览器仍可能拿旧 CSS —— 表现为
  「代码改了、Pages 没改过来」。

做法（零构建、不改仓库源码）：
  1. 复制 css/ 与 js/ 到 _site/，文件名不变，仅改写**引用**为 ?v=<version>；
  2. version = 所有本地静态资源内容的 sha256 前 10 位，内容变则版本必变；
  3. index.html 加 no-store（在源码里已写），并把可见构建指纹 `dev` 换成 version；
  4. 校验每条 ?v= 引用都对应真实文件、无裸引用残留。

用法：python3 scripts/assemble-site.py [输出目录，默认 _site]
"""
import hashlib
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '_site'

CSS = ROOT / 'css' / 'custom.css'
JSDIR = ROOT / 'js'
JSFILES = sorted(JSDIR.glob('*.js'))
assert CSS.is_file() and JSFILES, '缺少 css/custom.css 或 js/*.js'


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# 版本由「全部本地资源内容」派生，任何一个字节变化都会击穿缓存
h = hashlib.sha256()
for f in [CSS, *JSFILES]:
    h.update(f.name.encode())
    h.update(f.read_bytes())
V = h.hexdigest()[:10]

if OUT.exists():
    shutil.rmtree(OUT)
(OUT / 'css').mkdir(parents=True)
(OUT / 'js').mkdir(parents=True)
shutil.copyfile(CSS, OUT / 'css' / CSS.name)
for f in JSFILES:
    shutil.copyfile(f, OUT / 'js' / f.name)

# ---- index.html：资源引用加版本号；构建指纹可见 ----
html = (ROOT / 'index.html').read_text()
before = html
html = html.replace('href="css/custom.css"', f'href="css/custom.css?v={V}"')
html = html.replace('src="js/main.js"', f'src="js/main.js?v={V}"')
html = html.replace('<span id="build-stamp">dev</span>', f'<span id="build-stamp">{V}</span>')
assert html != before, 'index.html 未匹配到资源引用'
(OUT / 'index.html').write_text(html)

# ---- js/*.js：静态 import 与 Worker URL 一并版本化 ----
# 只加 query 不重命名，ES Module 与 new URL(..., import.meta.url) 语义不变。
changed_imports = 0
for f in JSFILES:
    src = f.read_text()
    # 静态 import：'./x.js' 或 "./x.js" → './x.js?v=V'
    out = re.sub(r"(from\s+['\"]\./[A-Za-z0-9_\-]+\.js)(['\"])",
                 lambda m: f"{m.group(1)}?v={V}{m.group(2)}", src)
    # Worker：new URL('./timer-worker.js', import.meta.url)
    out = re.sub(r"(new URL\(['\"]\./[A-Za-z0-9_\-]+\.js)(['\"],\s*import\.meta\.url\))",
                 lambda m: f"{m.group(1)}?v={V}{m.group(2)}", out)
    changed_imports += len(re.findall(r"\?v=" + V, out))
    (OUT / 'js' / f.name).write_text(out)

# ---- 一致性校验 ----
site_html = (OUT / 'index.html').read_text()
site_js = '\n'.join(p.read_text() for p in (OUT / 'js').glob('*.js'))
all_text = site_html + site_js
refs = re.findall(r"(?:css|js)/[A-Za-z0-9_\-]+\.(?:css|js)\?v=([0-9a-f]+)", all_text)
assert refs and set(refs) == {V}, f'版本号不一致: {set(refs)}'
for rel in re.findall(r"(?:css|js)/[A-Za-z0-9_\-]+\.(?:css|js)(?=\?v=)", all_text):
    assert (OUT / rel).is_file(), f'引用了不存在的文件: {rel}'
# 不允许残留无版本号的本地资源引用
bare = re.findall(r"(?:href|src)=[\"'](?:css|js)/[A-Za-z0-9_\-]+\.(?:css|js)[\"']", site_html)
bare += re.findall(r"from\s+['\"]\./[A-Za-z0-9_\-]+\.js['\"]", site_js)
bare += re.findall(r"new URL\(['\"]\./[A-Za-z0-9_\-]+\.js['\"],", site_js)
assert not bare, f'仍有裸引用（会被缓存）: {bare}'
assert f'<span id="build-stamp">{V}</span>' in site_html, '构建指纹未注入'
assert 'no-store' in site_html, '入口 HTML 未禁用缓存'

files = sorted(str(p.relative_to(OUT)) for p in OUT.rglob('*') if p.is_file())
print(f'  version {V} · {len(files)} 文件 · {changed_imports} 处带版本引用')
for f in files:
    print('   ', f)
