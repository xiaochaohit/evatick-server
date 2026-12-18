export const factorClient = String.raw`
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>typeof v==='number'?v.toLocaleString('zh-CN',{maximumFractionDigits:6}):v;
const src=(p,u)=>[p,u].filter(Boolean).join('/')||null;
const venueName={XSHG:'沪',XSHE:'深',XBSE:'京'};
const state={stocks:[],stock:null,offset:0,range:{},group:'daily',data:null,field:'',page:0};
const placeholder=msg=>'<p class="empty">'+esc(msg)+'</p>';
const head='instrument_id,trading_date,field,value,available_date,source';
const groups=[
  ['daily','日线行情',['open','high','low','close','volume','amount'],'未复权价格为元，数量为股，金额为元。量额无法确认时保留原量。'],
  ['minutes','分钟行情',['records'],'按日统计已存的 1 分钟记录，点击交易日浏览。记录均已结束不代表全天无缺口。'],
  ['adjusted','复权价格',['adjustment_factor','adjusted_open','adjusted_high','adjusted_low','adjusted_close'],'后复权价格按当日累计因子计算，超出已核实的复权区间留空。'],
  ['vwap','成交均价',['raw_vwap','adjusted_vwap'],'成交额除以股数，超出当日价格区间 0.01 元以上时留空。'],
  ['status','交易与状态',['pre_close','turnover_rate','is_st','suspended','limit_up','limit_down'],'参考前收与上一条收盘价分别处理。0 表示否，1 表示是，空白表示未知。'],
  ['shares','股本市值',['total_mv','float_mv','float_shares'],'总市值和流通市值单位为元，流通股本单位为股。'],
  ['valuation','估值指标',['pe_ttm','pb','ps_ttm','dividend_yield'],'估值倍数与税前股息率。比例字段按小数保存，页面以百分比显示。'],
  ['financial','财务指标',['roe','roa','gross_margin'],'仅列有记录的观察日。按报告期补录时，请设置版本截止日查看后续披露。财务数据不按日填充。']
];
const names={open:'开盘',high:'最高',low:'最低',close:'收盘',volume:'成交量（股）',amount:'成交额（元）',
  adjustment_factor:'累计因子',adjusted_open:'复权开',adjusted_high:'复权高',adjusted_low:'复权低',
  adjusted_close:'复权收',raw_vwap:'原始均价',adjusted_vwap:'复权均价',records:'分钟数'};
const label=k=>fields[k]?.label||names[k]||k;
function value(row,k){return row[k]??row.extra?.[k]??null}
function show(v,k){return v!=null&&fields[k]?.unit==='小数'?num(v*100)+'%':num(v)}
function table(headers,rows,action){
  if(!rows.length)return placeholder('当前条件下没有记录');
  return '<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map((v,i)=>v==null?'<td class="unavailable">—</td>':
      '<td>'+(action&&i===0?'<button class="link" data-day="'+esc(v)+'">'+esc(v)+'</button>':esc(v))+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
}
function pager(id,text,prev,next,move){
  $(id).innerHTML='<span>'+esc(text)+'</span><div class="actions"><button '+(!prev?'disabled':'')+'>上一页</button><button '+(!next?'disabled':'')+'>下一页</button></div>';
  const buttons=$(id).querySelectorAll('button');
  buttons[0].onclick=()=>move(-1);buttons[1].onclick=()=>move(1);
}
async function api(path,params={},body){
  const response=await fetch('/v1/factor-data/'+path+'?'+new URLSearchParams(params),body?{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
  }:{});
  if(response.status===401){location.assign('/admin/login?next=/admin/factors');throw Error('请先登录')}
  const result=await response.json();
  if(!response.ok)throw Error(result.detail||'无法读取数据');
  return result.data;
}
function notice(msg='',error=false){
  $('notice').hidden=!msg;$('notice').className=error?'warn':'good';$('notice').textContent=msg;
}
let listRevision=0,detailRevision=0;
function clearFocus(message){
  state.data=null;$('details').hidden=true;$('empty').hidden=false;$('empty').textContent=message;
}
async function loadStocks(offset=0){
  const request=++listRevision;
  detailRevision++;state.offset=offset;
  $('stocks').innerHTML=placeholder('查询中…');$('stockPages').replaceChildren();$('total').textContent='';
  clearFocus('正在读取本地仓库…');
  try{
    const data=await api('coverage',{...state.range,q:$('q').value,venue:$('venue').value,missing:$('absent').value,issues:Number($('issues').checked),offset,limit:30});
    if(request!==listRevision)return;
    state.stocks=data.items;
    $('total').textContent=num(data.total)+' 只股票';
    $('stocks').innerHTML=data.items.map((s,i)=>'<button class="stock" data-index="'+i+'"><span class="line"><strong>'+esc(s.name)+'</strong><span class="sub">'+esc(venueName[s.venue]||s.venue)+' '+esc(s.symbol)+'</span></span><small>'+
      (s.records?num(s.records)+' 日 · '+esc(s.last_date):'区间无日线')+
      (s.unverified_days?' · <span class="warn">缺 '+num(s.unverified_days)+' 日待核</span>':s.adjusted_records<s.records||s.vwap_records<s.records?' · <span class="warn">待核</span>':'')+'</small></button>').join('')||placeholder('未找到本地股票');
    pager('stockPages',data.total?(offset+1)+'–'+(offset+data.items.length)+' / '+data.total:'0',offset>0,offset+30<data.total,d=>loadStocks(offset+d*30));
    const selected=data.items.find(s=>s.instrument_id===state.stock?.instrument_id)||data.items[0];
    if(selected)selectStock(selected);else clearFocus('未找到匹配的本地股票，请检查筛选条件。');
  }catch(e){if(request===listRevision){$('stocks').replaceChildren();clearFocus(e.message)}}
}
async function selectStock(s){
  const request=++detailRevision;
  state.stock=s;state.page=0;
  state.field=groups.find(([id])=>id===state.group)?.[2].includes($('absent').value)?$('absent').value:'';
  $('missing').checked=false;
  $('stocks').querySelectorAll('button').forEach((btn,i)=>btn.setAttribute('aria-current',String(state.stocks[i]===s)));
  clearFocus('正在读取 '+s.name+'…');
  try{
    const data=await api('series',{...state.range,instrument_id:s.instrument_id});
    if(request!==detailRevision)return;
    state.data=data;
    const lookup=new Map(data.items.map(row=>[row.trading_date,row]));
    for(const m of data.minutes){
      const row=lookup.get(m.trading_date)||{trading_date:m.trading_date,has_bar:false,issues:['无日线'],evidence:[]};
      lookup.set(m.trading_date,{...row,...m});
    }
    state.rows=[...lookup.values()].sort((a,b)=>b.trading_date.localeCompare(a.trading_date));
    $('empty').hidden=true;$('details').hidden=false;
    $('name').textContent=s.name+'  '+s.symbol;
    $('id').textContent=s.instrument_id+'  ·  '+(s.first_date?s.first_date+' — '+s.last_date:'区间内无日线');
    $('export').disabled=!state.rows.length;
    const noBar=state.rows.filter(r=>!r.has_bar&&(r.benchmark_day||r.records)&&r.suspended!==1).length;
    $('basis').textContent=(data.comparison_days?'区间内取本地沪深 300 的 '+num(data.comparison_days)+' 个日期作对照。':'无足够的本地沪深 300 日期用于核对。')+
      ' 无日线待核 '+noBar+' 日。缺行不推断停牌，范围外及双方都缺失的日期无法识别。';
    renderGroups();renderGrid();
  }catch(e){if(request===detailRevision)clearFocus(e.message)}
}
function datasetRows(group){
  if(group==='financial'){
    const keys=groups.find(g=>g[0]===group)[2];
    return state.rows.filter(r=>keys.some(k=>value(r,k)!=null));
  }
  if(['daily','minutes','adjusted','vwap'].includes(group)){
    return state.rows.filter(r=>r.has_bar||r.records||(r.benchmark_day&&r.suspended!==1));
  }
  const keys=groups.find(g=>g[0]===group)[2];
  return state.rows.filter(r=>r.has_bar||r.records||r.benchmark_day||keys.some(k=>value(r,k)!=null));
}
function problem(row,g){
  if(g==='daily')return row.issues.filter(s=>s!=='复权未覆盖'&&s!=='均价不可用').join('、');
  if(g==='minutes'&&row.records&&row.complete_records!==row.records)return '含未完成记录';
  return '';
}
function renderGroups(){
  $('matrix').setAttribute('aria-pressed',String(state.group==='matrix'));
  $('groups').innerHTML=groups.map(([g,name,keys])=>{
    const rows=datasetRows(g);
    const present=rows.filter(r=>keys.some(k=>value(r,k)!=null)).length;
    const complete=rows.filter(r=>!problem(r,g)&&keys.every(k=>value(r,k)!=null)).length;
    const ratio=rows.length?100*complete/rows.length:0;
    const status=!present?'无记录':g==='financial'?present+' 个观察日':g==='minutes'?present+' 日有记录':complete===rows.length?'已覆盖':'部分缺失';
    const note=!present?(fields[keys[0]]?'暂无可见补录':'暂无可见数据'):g==='financial'?complete+' 个字段齐全的观察日':g==='minutes'?num(state.data.minutes.reduce((n,r)=>n+r.records,0))+' 条分钟线':num(complete)+' / '+num(rows.length)+' 日字段齐全';
    return '<button class="dataset" data-group="'+g+'" aria-pressed="'+(state.group===g)+'"><span class="line"><strong>'+name+'</strong><small class="'+
      (!present?'muted':ratio===100?'good':'warn')+'">'+status+'</small></span><div class="track"><div class="'+(ratio===100?'good':'warn')+'" style="width:'+ratio+'%"></div></div><small>'+note+'</small></button>';
  }).join('');
}
function renderMatrix(){
  $('title').textContent='按日对照';
  $('views').hidden=true;
  $('chips').replaceChildren();
  $('hint').textContent='各列显示已有字段数 / 总字段数，分钟列显示已结束 / 已存条数。财务只列实际观察日。点击列名查看明细。';
  const first=state.page*25;
  const rows=state.rows.slice(first,first+25);
  let content='<table><thead><tr><th>日期</th>'+groups.map(([g,title])=>
    '<th><button class="link" data-section="'+g+'">'+title+'</button></th>').join('')+'</tr></thead><tbody>';
  for(const row of rows){
    content+='<tr><td>'+esc(row.trading_date)+'</td>';
    for(const [g,,keys] of groups){
      const present=keys.filter(k=>value(row,k)!=null).length;
      const issue=problem(row,g);
      let text=present?present+' / '+keys.length:'—';
      if(g==='minutes'&&row.records)text=row.complete_records+' / '+row.records;
      if(!present&&row.suspended===1&&['daily','adjusted','vwap','minutes'].includes(g))text='停牌';
      const color=issue?'warn':!present?'muted':present===keys.length?'good':'warn';
      content+='<td class="'+color+'" title="'+esc(issue)+'">'+esc(text)+(issue?' !':'')+'</td>';
    }
    content+='</tr>';
  }
  $('grid').innerHTML=rows.length?content+'</tbody></table>':placeholder('区间内没有可对照的记录');
  $('grid').scrollLeft=0;
  pager('pages',num(state.rows.length)+' 个日期',first>0,first+25<state.rows.length,d=>{state.page+=d;renderMatrix()});
}
function renderGrid(){
  if(state.group==='matrix')return renderMatrix();
  const [g,name,keys,hint]=groups.find(entry=>entry[0]===state.group);
  const data=state.data;
  const rows=datasetRows(g);
  $('title').textContent=name;
  $('hint').textContent=hint+(g==='adjusted'?' 已核至 '+(data.factor_through||'未知')+'。':'');
  $('chips').innerHTML='<button data-field="" class="'+(!state.field?'active':'')+'">全部字段</button>'+
    keys.map(k=>'<button data-field="'+k+'" class="'+(state.field===k?'active':'')+'">'+esc(label(k))+' '+num(rows.filter(r=>value(r,k)!=null).length)+' / '+num(rows.length)+'</button>').join('')+
    (g==='adjusted'?'<button data-field="events" class="'+(state.field==='events'?'active':'')+'">因子变更 '+data.events.length+'</button>':'');
  const events=state.field==='events';
  $('views').hidden=events;
  const cols=state.field&&!events?[state.field]:keys;
  const filtered=events?[...data.events].reverse():rows.filter(r=>!$('missing').checked||problem(r,g)||cols.some(k=>value(r,k)==null));
  const first=state.page*25, page=filtered.slice(first,first+25);
  let headers,body;
  if(events){
    headers=['生效日','累计因子','来源'];body=page.map(e=>[e.effective_date,num(e.cumulative_factor),src(e.provider,e.upstream)]);
  }else if(g==='minutes'){
    headers=['交易日','分钟数','已结束','首笔开始','末笔结束','来源'];
    body=page.map(r=>[r.trading_date,r.records,r.complete_records,r.first_time?.slice(11,19),r.last_time?.slice(11,19),r.sources]);
  }else{
    headers=['日期',...cols.map(label),...(g==='daily'?['原量']:[]),'缺失或异常','来源'];
    body=page.map(r=>{
      const absent=cols.filter(k=>value(r,k)==null);
      const issue=problem(r,g)||(!absent.length?'':absent.length===cols.length?'全部缺失':absent.map(label).join('、'));
      const origin=fields[cols[0]]?r.evidence.filter(e=>cols.includes(e.field)).map(e=>e.source+' · '+e.available_date).join(' / '):
        g==='adjusted'?src(r.factor_provider,r.factor_upstream):src(r.provider,r.upstream);
      return [r.trading_date,...cols.map(k=>show(value(r,k),k)),...(g==='daily'?[num(r.raw_volume)]:[]),issue||null,origin||null];
    });
  }
  $('grid').innerHTML=table(headers,body,g==='minutes');
  $('grid').scrollLeft=0;
  pager('pages',filtered.length?'第 '+(first+1)+'–'+(first+page.length)+' 条，共 '+num(filtered.length)+' 条':'0 条',first>0,first+25<filtered.length,d=>{state.page+=d;renderGrid()});
}

function refresh(){
  const {start,end,asof}=Object.fromEntries(['start','end','asof'].map(k=>[k,$(k).value]));
  state.range={...(start?{start}:{}),...(end?{end}:{}),...(asof?{as_of:asof}:{})};
  $('mode').textContent=asof?'更正回看 · 补录截至 '+asof+'，可能包含事后信息':'补录按交易日可见，不提前使用后续更正。';
  $('mode').className=asof?'warn':'sub';
  notice();loadStocks();
}
$('range').onsubmit=e=>{e.preventDefault();refresh()};
$('range').onreset=()=>setTimeout(refresh,0);
let timer;
$('q').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>loadStocks(),300)};
$('venue').onchange=$('issues').onchange=()=>loadStocks();
for(const [id,title] of groups.slice(0,4))$('absent').add(new Option('区间无'+title,id));
$('absent').onchange=()=>{
  const field=$('absent').value;
  const target=groups.find(([id,,keys])=>id===field||keys.includes(field));
  if(target)state.group=target[0];
  loadStocks();
};
$('stocks').onclick=e=>{
  const stock=e.target.closest('[data-index]');
  if(stock)selectStock(state.stocks[stock.dataset.index]);
};
function switchGroup(g){
  state.group=g;state.page=0;state.field='';$('missing').checked=false;
  renderGroups();renderGrid();
}
$('matrix').onclick=()=>switchGroup(state.group==='matrix'?'daily':'matrix');
$('groups').onclick=e=>{
  const card=e.target.closest('[data-group]');
  if(card)switchGroup(card.dataset.group);
};
$('chips').onclick=e=>{
  if(e.target.dataset.field===undefined)return;
  state.field=e.target.dataset.field;state.page=0;renderGrid();
};
$('missing').onchange=()=>{state.page=0;renderGrid()};
document.querySelectorAll('[data-close]').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close());
let minuteRevision=0;
$('grid').onclick=async e=>{
  if(e.target.dataset.section)return switchGroup(e.target.dataset.section);
  const date=e.target.dataset.day;
  if(!date)return;
  const request=++minuteRevision;
  $('minute-title').textContent=state.stock.name+' · '+date+' · 1 分钟';
  $('minute-grid').innerHTML=placeholder('正在读取…');$('minute').showModal();
  try{
    const {items}=await api('minutes',{instrument_id:state.stock.instrument_id,date});
    if(request!==minuteRevision)return;
    $('minute-grid').innerHTML=table(['开始','结束','开','高','低','收','原量','原额','状态','来源'],
      items.map(r=>[r.period_start.slice(11,19),r.period_end.slice(11,19),r.open,r.high,r.low,r.close,num(r.volume),num(r.amount),
        r.complete?'已结束':'未结束',src(r.provider,r.upstream)]));
  }catch(err){if(request===minuteRevision)$('minute-grid').innerHTML=placeholder(err.message)}
};
function csvCell(v){
  if(v==null)return '';
  if(typeof v==='number')return String(v);
  const text=String(v);
  return '"'+(/^\s*[=+\-@]/.test(text)?"'":'')+text.replaceAll('"','""')+'"';
}
function download(name,text){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/csv;charset=utf-8'}));
  link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
$('export').onclick=()=>{
  const keys=['trading_date','open','high','low','close','raw_volume','volume','amount','raw_vwap','adjustment_factor',
    'adjusted_open','adjusted_high','adjusted_low','adjusted_close','adjusted_vwap',...Object.keys(fields),
    'provider','upstream','fetched_at','factor_provider','factor_upstream'];
  const s=state.stock;
  const suffix={XSHG:'SH',XSHE:'SZ',XBSE:'BJ'}[s.venue];
  const symbol=s.symbol+'.'+suffix;
  const lines=[['instrument_id','symbol','as_of',...keys,'issues','evidence'].join(',')];
  for(const r of [...state.rows].reverse()){
    lines.push([s.instrument_id,symbol,state.range.as_of||r.trading_date,...keys.map(k=>value(r,k)),
      r.issues.join(' / '),JSON.stringify(r.evidence)].map(csvCell).join(','));
  }
  download(symbol+'-factor-data.csv',lines.join('\r\n'));
};
$('template').onclick=()=>download('factor-fields.csv',head+'\r\n');
for(const [key,f] of Object.entries(fields)){
  $('vf').add(new Option(f.label,key));
  $('absent').add(new Option('区间无'+f.label,key));
  const cell=document.createElement('div');
  cell.textContent=key+' · '+f.label+'（'+f.unit+'）';
  $('dictionary').append(cell);
}
let validated=null;
function resetCheck(){
  validated=null;$('commit').disabled=true;$('check').textContent='';
}
$('add').onclick=()=>{
  resetCheck();$('file').value='';
  $('csv').value=head+'\n';
  $('csv').placeholder=head+'\n'+(state.stock?.instrument_id||'cn:equity:XSHE:000001')+',2024-01-02,turnover_rate,0.015,2024-01-02,数据来源';
  $('check').className='muted';$('check').textContent='示例行  '+$('csv').placeholder.split('\n')[1];
  $('importer').showModal();
};
$('csv').oninput=resetCheck;
$('file').onchange=async()=>{
  resetCheck();const f=$('file').files[0];
  if(!f)return;
  if(f.size>2*1024*1024){$('check').textContent='文件过大，请拆分后再导入。';return}
  $('csv').value=await f.text();
};
async function submitImport(commit){
  const csv=$('csv').value;
  if(commit&&csv!==validated)return;
  const modal=$('importer');
  const controls=modal.querySelectorAll('button,input,textarea');
  controls.forEach(b=>b.disabled=true);modal.oncancel=e=>e.preventDefault();
  resetCheck();$('check').textContent='正在核对…';
  try{
    const d=await api('import',{}, {csv,commit});
    if(commit){
      modal.close();notice('已写入 '+d.count+' 条补充数据。可在补录历史中查看版本。');loadStocks();
    }else{
      validated=csv;$('check').className='good';
      $('check').textContent=d.first_date+' 至 '+d.last_date+' · '+d.count+' 条 · '+d.fields.map(label).join('、')+'。检查通过，尚未写入。';
    }
  }catch(e){$('check').className='warn';$('check').textContent=e.message}
  finally{controls.forEach(b=>b.disabled=false);$('commit').disabled=validated===null;modal.oncancel=null}
}
$('preview').onclick=()=>submitImport(false);$('commit').onclick=()=>submitImport(true);
let ledgerRevision=0,ledgerTimer;
async function ledger(offset=0){
  const request=++ledgerRevision;
  $('vgrid').innerHTML=placeholder('正在查询…');$('vpages').replaceChildren();
  try{
    const d=await api('versions',{q:$('vq').value,field:$('vf').value,offset});
    if(request!==ledgerRevision)return;
    $('vgrid').innerHTML=table(['股票','数据日','可用日','字段','原值','单位','来源','写入时间（库内）'],
      d.items.map(r=>[r.name+' '+r.instrument_id.slice(-6),r.trading_date,r.available_date,label(r.field),r.value,
        fields[r.field]?.unit,r.source,r.imported_at]));
    pager('vpages','第 '+(offset/30+1)+' 页',offset>0,d.has_more,direction=>ledger(offset+direction*30));
  }catch(e){if(request===ledgerRevision)$('vgrid').innerHTML=placeholder(e.message)}
}
function openLedger(q){$('vq').value=q;$('vf').value='';$('ledger').showModal();ledger()}
$('history').onclick=()=>openLedger(state.stock.instrument_id);
$('versions').onclick=()=>openLedger('');
$('vq').oninput=()=>{clearTimeout(ledgerTimer);ledgerTimer=setTimeout(()=>ledger(),300)};
$('vf').onchange=()=>ledger();
refresh();
`
