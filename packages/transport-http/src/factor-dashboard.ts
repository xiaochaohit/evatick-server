import { adminPageHead } from './admin-brand.js'
import { factorClient } from './factor-client.js'
import { adminNavigation, adminNavigationStyles } from './admin-navigation.js'
import { factorFields } from './factor-import.js'

export const factorDashboardHtml = String.raw`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${adminPageHead('股票因子数据')}
<style>
:root{color-scheme:dark;--bg:#07110f;--panel:#0b1915;--line:#21372f;--text:#e9f3ef;--sub:#98afa5;--mint:#6ddfba;--gold:#ebbc70}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
${adminNavigationStyles}
h1,h2,h3,p{margin:0}h1{font-size:24px}h2{font-size:21px}h3{font-size:16px}
small,.sub,label{font-size:12px;color:var(--sub)}
button,input,textarea,select{color:inherit;background:#10221c;border:1px solid #294139;border-radius:8px;padding:8px 11px;font:inherit;font-size:13px;min-width:0}
button,select{cursor:pointer}button{white-space:nowrap}button:hover:not(:disabled){border-color:var(--mint);color:var(--mint)}button:disabled{opacity:.4;cursor:default}
:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
button.primary{background:var(--mint);color:#062319;font-weight:650;border-color:var(--mint)}
button.primary:hover:not(:disabled){color:#041910;background:#98edcf}
button#matrix[aria-pressed=true]{color:var(--mint);border-color:var(--mint)}
button.link{border:0;color:var(--mint);padding:0;background:none}
[hidden]{display:none!important}
main{width:min(1320px,calc(100% - 44px));margin:24px auto 56px}
.line,.actions,.tools,.pages{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.line,.pages{justify-content:space-between}
.tools{align-items:flex-end;margin:18px 0}.tools label{display:grid;gap:5px}
.tools input{min-height:37px;color:var(--text)}
#mode{margin-left:auto;max-width:320px}
.layout{display:grid;grid-template-columns:255px minmax(0,1fr);gap:18px;align-items:start}
.panel,dialog{border:1px solid var(--line);background:var(--panel);border-radius:14px}
aside{overflow:hidden}.filters{display:grid;gap:10px;padding:15px}
#stocks{max-height:65vh;overflow:auto}
.stock{display:block;width:100%;border:none;border-top:1px solid var(--line);background:none;border-radius:0;text-align:left;padding:13px 16px}
.stock[aria-current=true]{background:#103329;box-shadow:inset 3px 0 var(--mint)}
.stock strong{font-size:14px}.stock small{display:block;margin-top:4px}
#focus{min-width:0}.intro{padding:20px}.intro .line{margin-bottom:12px}
#id{font:13px ui-monospace,monospace;color:var(--sub)}
#factor-picker{position:relative;width:min(100%,570px);margin-top:16px}
#factor-trigger{display:flex;align-items:center;gap:14px;width:100%;text-align:left;border-color:#36594d;padding:11px 15px;background:#10261f;color:var(--text)}
#factor-trigger:hover,#factor-trigger[aria-expanded=true]{border-color:var(--mint)}
#factor-trigger::after{content:"";width:7px;height:7px;border-right:1.5px solid var(--mint);border-bottom:1.5px solid var(--mint);transform:translateY(-2px) rotate(45deg);margin-left:2px}
#factor-trigger[aria-expanded=true]::after{transform:translateY(2px) rotate(225deg)}
#factor-selected{flex:1;min-width:0}
.factor-row{display:flex;align-items:center;gap:14px;white-space:nowrap;font-size:13px}
.option-name{flex:1;overflow:hidden;text-overflow:ellipsis;font-size:14px;font-weight:600}
.option-name small{font-weight:400;margin-left:8px}
.track{width:68px;height:4px;border-radius:2px;background:#294239;overflow:hidden}
.track i{display:block;height:100%;background:currentColor}
.count{color:#b3c9bf;text-align:right;min-width:105px;font-size:12px}
.quality{display:inline-flex;align-items:center;gap:6px;font-weight:550;font-size:12px;min-width:72px}
.quality::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.quality.muted::before{background:#638176}
#factor-panel{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:12;overflow:hidden;border:1px solid #37594e;border-radius:11px;background:#0c1d18;box-shadow:0 14px 34px #0007;scroll-margin-bottom:14px}
.picker-tools{display:flex;gap:10px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line)}
#factor-search{flex:1;color:var(--text);padding:7px 10px;background:#071510}
#factor-search::placeholder{color:var(--sub)}
#factor-mode{font-size:12px;padding:7px 4px}
#groups{position:relative;max-height:min(366px,46dvh);overflow:auto;overscroll-behavior:contain;scrollbar-color:#396254 transparent;padding:4px}
#groups .factor-row{padding:11px 11px;border-radius:6px;cursor:pointer}
#groups .factor-row::after{content:"";width:12px;flex-shrink:0}
#groups [aria-selected=true]{color:var(--mint);background:#14372b}
#groups [aria-selected=true]::after{width:9px;height:5px;margin-right:1px;border-left:2px solid;border-bottom:2px solid;transform:translateY(-2px) rotate(-45deg)}
#groups .pointed{box-shadow:inset 0 0 0 1px #5c9984}
#groups .factor-row:hover{background:#1b4034}
#factor-none{text-align:center;padding:20px 10px;color:var(--sub)}
.picker-foot{border-top:1px solid var(--line);padding:9px 15px;font-size:12px;color:var(--sub)}
@media(max-width:880px){
  .track,.option-name small{display:none}.factor-row,#factor-trigger{gap:8px}.count{min-width:0}
}
@media(max-width:760px){
  #factor-trigger{padding:10px}.factor-row{gap:6px}.option-name{font-size:13px}
  #groups .factor-row{padding:11px 6px}.quality{min-width:0;font-size:11px}.count{font-size:11px}
  .picker-foot{font-size:11px;padding:8px 10px}
}
@media(max-width:420px){
  .factor-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;column-gap:8px;row-gap:2px}
  .count{grid-row:2;grid-column:1/3;text-align:left}.quality{grid-column:2;grid-row:1}
  #groups .factor-row::after{grid-row:1/3;grid-column:3}
  #factor-selected{grid-template-columns:minmax(0,1fr) auto}
}
.good{color:var(--mint)}.warn{color:var(--gold)}.muted{color:var(--sub)}
.records{margin-top:14px;overflow:hidden}.box{padding:16px 20px}.box p{margin-top:7px}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:13px;white-space:nowrap}
th,td{padding:11px 15px;text-align:right;border-top:1px solid var(--line);font-variant-numeric:tabular-nums}
th{font-size:12px;font-weight:550;color:var(--sub);background:#0f201b}
td:first-child,th:first-child{position:sticky;left:0;text-align:left;background:var(--panel);box-shadow:1px 0 var(--line)}
td:last-child,th:last-child{text-align:left}td.unavailable{color:#718c80}
tr:hover td{background:#122820}
.pages{font-size:12px;color:var(--sub);padding:12px 15px;border-top:1px solid var(--line)}
.pages button{font-size:12px;padding:5px 9px}
.empty{padding:42px 15px;text-align:center;color:var(--sub)}
#notice{padding:12px 0}#details{max-width:100%}
#chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
#chips button{font-size:12px;padding:5px 8px}
#chips button.active{border-color:var(--mint);color:var(--mint)}
dialog{width:min(880px,94vw);max-height:88vh;color:inherit;padding:20px}
dialog::backdrop{background:#000a;backdrop-filter:blur(4px)}
dialog .line{margin-bottom:14px}
dialog textarea{width:100%;height:145px;resize:vertical;font:12px/1.65 ui-monospace,monospace;margin:12px 0}
#dictionary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:9px 0;font-size:12px;color:var(--sub)}
details{margin:12px 0}summary{cursor:pointer;color:var(--mint)}
#check{margin:10px 0;min-height:20px}
@media(max-width:1050px){.layout{grid-template-columns:220px minmax(0,1fr);gap:12px}#mode{margin-left:0}.intro,.box{padding:14px}}
@media(max-width:760px){main{width:calc(100% - 24px);margin:16px auto}.layout{grid-template-columns:1fr}#stocks{max-height:170px}.tools label{max-width:48%}.tools{margin:12px 0}.filters{grid-template-columns:1fr auto}.filters .line,#absent{grid-column:1/-1}#dictionary{grid-template-columns:1fr}#id{font-size:11px}.box{padding:13px}h1{font-size:21px}.site-header{position:relative}}
</style></head>
<body>${adminNavigation('factors')}
<main>
<div class="line"><div><h1>股票因子数据</h1><p class="sub">沪深京 A 股 · 仅使用本地仓库，浏览和检查不会发起同步</p></div>
<div class="actions"><button id="versions">补录历史</button><button id="add" class="primary">＋ 补录字段</button></div></div>
<form id="range" class="tools">
<label>起始日<input id="start" type="date"></label><label>结束日<input id="end" type="date"></label>
<label>版本截止日 · 留空按日可见<input id="asof" type="date"></label>
<button type="submit">应用</button><button type="reset">重置</button><p class="sub" id="mode"></p></form>
<div id="notice" role="status" hidden></div>
<div class="layout">
<aside class="panel"><div class="filters">
<input type="search" id="q" aria-label="搜索股票" placeholder="代码或名称" maxlength="100">
<select id="venue" aria-label="交易所"><option value="">全部交易所</option><option value="XSHG">上交所</option><option value="XSHE">深交所</option><option value="XBSE">北交所</option></select>
<select id="absent" aria-label="按区间内完全没有记录的数据筛选"><option value="">按缺失数据筛选</option></select>
<div class="line"><small id="total"></small><label><input type="checkbox" id="issues"> 日线待核</label></div></div>
<div id="stocks"></div><div id="stockPages" class="pages"></div></aside>
<section id="focus"><div id="empty" class="empty panel">正在读取本地仓库…</div>
<div id="details" hidden>
<section class="panel intro">
<div class="line"><div><h2 id="name"></h2><span id="id"></span></div><div class="actions"><button id="matrix" aria-pressed="false">按日对照</button><button id="history">该股补录历史</button><button id="export">导出日表 CSV</button></div></div>
<div id="factor-picker">
<button type="button" id="factor-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="groups" aria-labelledby="factor-label factor-selected">
<span id="factor-label" class="sub">因子</span><span id="factor-selected" class="factor-row"></span></button>
<div id="factor-panel" hidden>
<div class="picker-tools"><input type="search" id="factor-search" role="combobox" aria-label="搜索因子或字段" aria-autocomplete="list" aria-controls="groups" aria-expanded="false" placeholder="搜索因子、字段或代码" autocomplete="off">
<button id="factor-mode" type="button" class="link">按字段查看</button></div>
<div id="groups" role="listbox" aria-label="因子与数据完整度" aria-describedby="factor-note"></div>
<p id="factor-none" role="status" hidden>没有匹配的因子或字段</p>
<p class="picker-foot" id="factor-note">齐全日数 / 对照日数。分钟按已存记录核对，财务仅按观察日统计。</p>
</div></div>
<p class="sub" id="basis" style="margin-top:12px"></p>
</section>
<section class="panel records">
<div class="box"><div class="line"><h3 id="title"></h3><div id="views" class="actions"><label><input id="missing" type="checkbox"> 只看缺失或异常</label></div></div>
<p class="sub" id="hint"></p><div id="chips"></div></div>
<div class="scroll" id="grid"></div><div class="pages" id="pages"></div></section>
</div></section></div></main>
<dialog id="importer"><div class="line"><h2>补录因子字段</h2><button data-close>关闭</button></div>
<p>选择 CSV 文件或粘贴内容。每行填写一个字段、一个日期和一个可用版本。</p>
<p class="sub">可用日期指该值最早能用于研究的交易日。更正时新增版本，已有版本和原始行情保留。每批至多 5,000 行。</p>
<details><summary>字段代码与单位</summary><div id="dictionary"></div></details>
<div class="actions"><input id="file" type="file" aria-label="选择 CSV" accept=".csv,text/csv"><button id="template">下载空模板</button></div>
<textarea id="csv" aria-label="CSV 内容" wrap="off" spellcheck="false"></textarea>
<p id="check" role="status"></p><div class="actions"><button id="preview">检查数据</button><button id="commit" class="primary" disabled>确认写入</button></div>
</dialog>
<dialog id="ledger"><div class="line"><h2>补录历史</h2><button data-close>关闭</button></div>
<div class="actions"><input type="search" aria-label="查找历史股票" id="vq" placeholder="代码或名称"><select id="vf" aria-label="字段"><option value="">全部字段</option></select></div>
<p class="sub" style="margin:12px 0">按写入顺序显示所有版本，含尚未到可用日期的更正。</p>
<div class="scroll" id="vgrid"></div><div class="pages" id="vpages"></div></dialog>
<dialog id="minute"><div class="line"><h2 id="minute-title"></h2><button data-close>关闭</button></div><div class="scroll" id="minute-grid"></div></dialog>
<script>
const fields=${JSON.stringify(factorFields)};
${factorClient}
</script></body></html>`
