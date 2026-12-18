// Embedded beside factor-client in the self-contained, authenticated dashboard.
export const factorPicker = String.raw`
// Compute coverage once per stock/range. The search and keyboard handlers only
// filter this small index, never the full price history.
function coverageOptions(){
  return groups.flatMap(([group,name,keys])=>{
    const rows=datasetRows(group);
    const totals=keys.map(()=>0);
    let present=0,complete=0;
    for(const row of rows){
      let found=0;
      keys.forEach((key,i)=>{
        if(value(row,key)!=null){found++;totals[i]++}
      });
      if(found)present++;
      if(found===keys.length&&!problem(row,group))complete++;
    }
    const summary={group,name,field:'',present,complete,total:rows.length};
    const details=keys.map((key,i)=>({
      group,name:label(key),field:key,present:totals[i],complete:totals[i],total:rows.length
    }));
    // Minute bars are opened by day. The number of rows alone cannot prove
    // the session is complete, so do not present it as a separate factor.
    return group==='minutes'?[summary]:[summary,...details];
  });
}
function coverageLabel(item){
  const {group,name,field,present,complete,total}=item;
  const minute=group==='minutes',financial=group==='financial';
  const full=present>0&&complete===total;
  const color=!present?'muted':full?'good':'warn';
  const status=!present?'无记录':!full?'部分缺失':minute?'已存均结束':financial?'字段齐全':'完整';
  const count=total?num(complete)+' / '+num(total)+(financial?' 观察日':' 日'):'—';
  const ratio=total?100*complete/total:0;
  return '<span class="option-name">'+esc(name)+(field?' <small>'+esc(field)+'</small>':'')+'</span>'+
    '<span class="track '+color+'" aria-hidden="true"><i style="width:'+ratio+'%"></i></span>'+
    '<span class="count">'+count+'</span><span class="quality '+color+'">'+status+'</span>';
}
const trigger=$('factor-trigger'),panel=$('factor-panel'),search=$('factor-search'),list=$('groups');
let options=[],cursor=-1,byField=false;
function renderGroups(){
  const matrix=state.group==='matrix';
  $('matrix').setAttribute('aria-pressed',String(matrix));
  const selected=state.options.find(item=>item.group===state.group&&item.field===state.field)
    ||state.options.find(item=>item.group===state.group);
  $('factor-selected').innerHTML=selected?coverageLabel(selected):
    '<span class="option-name">按日对照</span><span class="count">'+groups.length+' 个分类</span>';
}
function highlight(index){
  if(cursor>=0)list.children[cursor]?.classList.remove('pointed');
  cursor=index;
  const node=list.children[index];
  if(!node){search.removeAttribute('aria-activedescendant');return}
  node.classList.add('pointed');
  search.setAttribute('aria-activedescendant',node.id);
  const top=node.offsetTop;
  if(top<list.scrollTop)list.scrollTop=top;
  if(top+node.offsetHeight>list.scrollTop+list.clientHeight)
    list.scrollTop=top+node.offsetHeight-list.clientHeight;
}
function showOptions(){
  const term=search.value.trim().toLowerCase();
  options=state.options.filter(item=>term?item.name.toLowerCase().includes(term)||
    (item.field||item.group).toLowerCase().startsWith(term):Boolean(item.field)===byField);
  const selected=options.findIndex(o=>o.group===state.group&&o.field===(state.field==='events'?'':state.field));
  $('factor-mode').textContent=byField?'按分类查看':'按字段查看';
  $('factor-mode').hidden=Boolean(term);
  list.innerHTML=options.map((item,i)=>
    '<div role="option" class="factor-row" id="factor-opt-'+i+'" data-group="'+esc(item.group)+
    '" data-index="'+i+'" aria-selected="'+(i===selected)+'">'+coverageLabel(item)+'</div>').join('');
  $('factor-none').hidden=options.length>0;
  list.scrollTop=0;
  highlight(options.length?Math.max(0,selected):-1);
}
function closePicker(restore=false){
  panel.hidden=true;
  trigger.setAttribute('aria-expanded','false');
  search.setAttribute('aria-expanded','false');
  if(restore)trigger.focus({preventScroll:true});
}
function openPicker(){
  byField=Boolean(state.field&&state.field!=='events');
  search.value='';
  panel.hidden=false;
  trigger.setAttribute('aria-expanded','true');
  search.setAttribute('aria-expanded','true');
  showOptions();
  search.focus({preventScroll:true});
  panel.scrollIntoView({block:'nearest'});
}
function choose(index){
  const item=options[index];
  if(!item)return;
  closePicker(true);
  switchGroup(item.group,item.field);
}
trigger.onclick=()=>panel.hidden?openPicker():closePicker(true);
trigger.onkeydown=e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();openPicker()}
};
$('factor-mode').onclick=()=>{byField=!byField;showOptions();search.focus({preventScroll:true})};
search.oninput=showOptions;
search.onkeydown=e=>{
  if(e.isComposing||!options.length)return;
  if(e.key==='Enter')choose(cursor);
  else if(e.key==='ArrowDown')highlight((cursor+1)%options.length);
  else if(e.key==='ArrowUp')highlight((cursor-1+options.length)%options.length);
  else if(!search.value&&e.key==='Home')highlight(0);
  else if(!search.value&&e.key==='End')highlight(options.length-1);
  else return;
  e.preventDefault();
};
list.onmousedown=e=>{if(e.target.closest('[role=option]'))e.preventDefault()};
list.onclick=e=>{
  const option=e.target.closest('[role=option]');
  if(option)choose(Number(option.dataset.index));
};
$('factor-picker').onkeydown=e=>{
  if(e.key==='Escape'&&!panel.hidden){e.preventDefault();closePicker(true)}
};
function outsidePicker(e){
  if(!panel.hidden&&!$('factor-picker').contains(e.target))closePicker();
}
document.addEventListener('pointerdown',outsidePicker);
document.addEventListener('focusin',outsidePicker);
`
