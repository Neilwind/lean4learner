import { $, button, completed, course, dialog, enter, escape, icon, navigate, pad,
  progress, prose, reading, sanitize, save, storageKey, toast, total } from './core.js'
import { renderCourse, selectChapter } from './course.js'
import { workshop, clearWorkshop } from './workshop.js'

let currentPage='course', version='', health='starting'
const statusName=()=>({starting:'Lean 正在预热',ready:'Lean '+(version || '4'),error:'Lean 未连接'})[health]
function head() {
  const done=Object.keys(progress.solved).length
  $('#top').innerHTML=`<a class="brand" href="#course" aria-label="Lean Quest 首页"><img src="/mark.svg" width="36" height="36" alt="">Lean<span>Quest</span></a>
    <nav>${[['course','list','学习路径'],['guide','book','知识手册'],['badges','trophy','我的成就']].map(([page,glyph,name])=>
      `<button data-act="${page}" ${currentPage===page?'aria-current="page"':''}>${icon(glyph,19)}${name}</button>`).join('')}</nav>
    <div class="tools">
      <button data-act="status" class="leanStatus ${health}" title="本地 Lean 编译器"><i></i><span>${statusName()}</span></button>
      <button data-act="badges" class="total" title="已完成 ${done} 关，共 ${total()} 关"><span class="progressBar"><i style="width:${done/total()*100}%"></i></span><span><b>${done}</b> / ${total()}</span></button>
      ${button('help','help','游戏帮助',21)}${button('settings','gear','设置',21)}
    </div>`
}
let session
async function probe() {
  try {
    const result=await (await fetch('/api/status')).json()
    if (result.desktop && !session) session=new EventSource('/api/session')
    health=result.state
    version=result.version
  } catch {health='error'}
  const status=$('.leanStatus')
  if(status) {
    status.className='leanStatus '+health
    status.querySelector('span').textContent=statusName()
  }
  setTimeout(probe, health==='starting'?1250:12000)
}
function options(){
  document.body.classList.toggle('large',progress.large)
}
function settings() {
  dialog('游戏设置',`<div class="prefs">
    ${[['free','自由选关','开启后可直接练习任意关卡。'],['large','放大代码','增大编辑器和证明目标的字号。']].map(([id,label,hint])=>
      `<label><span>${label}<small>${hint}</small></span><input type="checkbox" role="switch" data-setting="${id}" ${progress[id]?'checked':''}></label>`).join('')}
    <h3>学习存档</h3><p>进度和证明草稿自动保存在当前浏览器。换设备或清理缓存前，可以将存档导出为 JSON 文件。</p>
    <div class="dialogActions"><button class="secondary" data-act="export">${icon('save',17)} 导出存档</button><button class="secondary" data-act="import">${icon('upload',17)} 导入存档</button></div>
    <input id="file" type="file" accept=".json" hidden></div>`)
}
let imported
async function loadFile(file) {
  if(!file) return
  try {
    if(file.size>4000000) throw Error()
    imported=sanitize(JSON.parse(await file.text()))
    dialog('导入存档',`<p>这个存档已完成 ${Object.keys(imported.solved).length} 关。导入会替换本浏览器里的进度、草稿和设置。</p>
    <div class="dialogActions"><button class="secondary" data-act="close">取消</button><button class="primary" data-act="replace">导入并替换</button></div>`)
  } catch {dialog('读取失败','<p>请选择由 Lean Quest 导出的 JSON 存档。</p>')}
}
function help() {
  dialog('如何开始',`<div class="help">
    <h3>1　选择章节</h3><p>建议从「证明初探」开始。课程共 12 章，每一章都能独立开始。章内按顺序解锁，也可以在设置中开启自由选关。</p>
    <h3>2　读懂证明目标</h3><p>左侧是任务和提示。右侧的 <code>⊢</code> 后是当前目标，上方是可以使用的变量与假设。先看看它们之间有什么联系。</p>
    <h3>3　写下第一步</h3><p>在 <code>by</code> 下方输入策略。第一关试试 <code>rfl</code>。按 Ctrl + Enter 或点击「运行证明」查看结果，未完成时继续写下一行。即使跟参考解不同，完整的有效证明也能通关。</p>
    <h3>4　回看中间步骤</h3><p>点击行号，让 Lean 只检查从开头到这一行的代码。可以前后切换，也可以返回完整证明。跨行的语句还没写完整时，可能会看到语法错误。</p>
    <h3>5　遇到困难时</h3><p>逐条展开提示，或在知识手册中搜索策略。所有题目使用 <code>import Std</code>，代码只发送到本机 Lean 检查。</p>
    </div>`)
}
function readings(c){
  dialog(`第 ${pad(c.id)} 章 · 拓展阅读`,`<p>${c.description}</p><div class="links">${reading(c)}</div>`)
}
function guide() {
  dialog('知识手册',`<div class="search">${icon('search',18)}<input id="query" placeholder="搜索策略、概念或关卡，例如 induction" autocomplete="off"></div>
    <div class="guideTabs"><button class="active" data-act="concepts">策略与概念</button><button data-act="sources">学习路线</button></div>
    <div id="results"></div>`,true)
  $('#query').addEventListener('input', guideList)
  guideList()
}
function guideList(){
  const term=$('#query').value.toLowerCase().trim()
  const route=$('[data-act="sources"]').classList.contains('active')
  $('#results').innerHTML=course.map(c=>{
    const rows=c.levels.map((l,i)=>{
      if(![c.title,l.concept,l.intro,l.title,l.statement,l.task].join(' ').toLowerCase().includes(term))return ''
      const number=pad(c.id)+' · '+(i+1)
      return route ? `<button class="linkLevel" data-act="play" data-id="${c.id}" data-no="${i+1}">${i+1}. ${l.title}</button>`:
        `<details><summary><small>${number}</small><code>${escape(l.concept)}</code><span>${l.title}</span>${icon('down',15)}</summary>
          <div class="definition"><p>${prose(l.intro)}</p>
          <pre>${escape(l.statement)}</pre>
          <button class="textBtn" data-act="play" data-id="${c.id}" data-no="${i+1}">练习本关 ${icon('next',16)}</button></div></details>`
    }).join('')
    if(!rows)return ''
    return `<h3 class="guideHeading">${pad(c.id)}　${c.title}</h3>${route?`<p>${c.description}</p><div class="routeLinks">${rows}</div><div class="links">${reading(c)}</div>`:rows}`
  }).join('') || '<p>没有找到相关内容，试试其他关键词。</p>'
}
function badges() {
  const count=Object.keys(progress.solved).length
  dialog('我的成就',`<div class="badgeSummary">${icon('trophy',28)} <div>已通过 <b>${count}</b> / ${total()} 关
  <small>完成一章的所有关卡，点亮对应的章节徽章。</small></div></div>
  <div class="achievements">${course.map(c=>`<button data-act="visit" data-id="${c.id}" class="${completed(c)===6?'earned':''}">${icon('medal',35)}<strong>${c.title}</strong><small>${completed(c)===6?'已获得徽章':completed(c)+' / 6'}</small></button>`).join('')}</div>`,true)
}
document.addEventListener('change',e=>{
  const setting=e.target.dataset.setting
  if(setting) {
    progress[setting]=e.target.checked
    save()
    options()
    if(currentPage==='course') renderCourse()
  }
  if(e.target.id==='file') loadFile(e.target.files[0])
})
document.addEventListener('click',e=>{
  const btn=e.target.closest('[data-act]')
  if(!btn)return
  const action=btn.dataset.act, id=Number(btn.dataset.id), no=Number(btn.dataset.no)
  switch(action) {
    case 'course': navigate('#course');break
    case 'chapter':selectChapter(id);break
    case 'visit':progress.chapter=id;save();navigate('#course');break
    case 'freeGo':progress.free=true;save();enter(id,no);break
    case 'play':enter(id,no);break
    case 'help':help();break
    case 'settings':settings();break
    case 'close':$('#modal').close();break
    case 'status':
      dialog(statusName(),`<p>${health==='ready'?'本地编译器已连接，提交的证明将使用 Lean 标准库进行检查。':health==='starting'?'正在载入本地标准库，首次启动可能稍慢。此时可以先阅读任务。':'请检查本地游戏服务和 Lean 4.36.0 是否已启动。'}</p>
        <p>仅供可信的本机学习使用。此服务没有系统级沙箱，请只运行你理解的证明代码。</p>`);break
    case 'readings':readings(course[progress.chapter-1]);break
    case 'guide':guide();break
    case 'concepts':case 'sources':
      document.querySelectorAll('.guideTabs button').forEach(el=>el.classList.toggle('active',el===btn))
      guideList();break
    case 'badges':badges();break
    case 'export':{
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([JSON.stringify(progress,null,2)],{type:'application/json'}))
      a.download='LeanQuest-'+new Date().toISOString().slice(0,10)+'.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000)
      break
    }
    case 'import':$('#file').click();break
    case 'replace':
      Object.assign(progress,imported)
      save();options();navigate('#course');toast('已导入学习存档');break
  }
})
$('#modal').addEventListener('click',e=>{
  if(e.target!==e.currentTarget)return
  const r=e.target.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close()
})
function route(){
  clearWorkshop()
  $('#modal').close()
  const match=location.hash.match(/^#play\/(\d+)\/(\d+)$/)
  const c=Number(match?.[1]), l=Number(match?.[2])
  if (course[c-1]?.levels[l-1]) {
    currentPage='play'
    progress.chapter=c
    save()
    document.title=course[c-1].levels[l-1].title+' · Lean Quest'
    workshop(course[c-1],l,head)
  }else {
    currentPage='course'
    document.title='学习路径 · Lean Quest'
    renderCourse()
  }
  head()
  window.scrollTo(0,0)
}
async function start() {
  course.push(...await (await fetch('/api/course')).json())
  try {
    const data=localStorage.getItem(storageKey)
    if(data) Object.assign(progress,sanitize(JSON.parse(data)))
  }catch{toast('无法读取旧存档，暂用初始进度。')}
  options()
  route()
  window.addEventListener('hashchange',route)
  probe()
}
start().catch(err=>{
  console.error(err)
  $('#app').innerHTML='<div class="loading">无法加载课程。请启动本地游戏服务后刷新页面。</div>'
})
