import { $, button, completed, course, dialog, enter, escape, icon, isDone, key, navigate, pad, progress, prose, save, toast, total } from './core.js'

const symbols = {
  to:'→', l:'←', iff:'↔', and:'∧', or:'∨', not:'¬', forall:'∀', exists:'∃',
  langle:'⟨',rangle:'⟩',cdot:'·',le:'≤',ge:'≥',ne:'≠',lambda:'λ',dvd:'∣',times:'×',alpha:'α',beta:'β'
}
const aliases = { ...symbols, '->':'→','<-':'←','<->':'↔',fun:'λ',la:'⟨',ra:'⟩',a:'α',b:'β',r:'→',ex:'∃',all:'∀', '/\\':'∧','\\/':'∨','<=':'≤','>=':'≥' }
const highlight = src => escape(src).replace(/--[^\n]*|\b(?:theorem|def|inductive|instance|structure|class|where|match|with|by|let|fun|have|show|from|in|if|then|else|do)\b|\b(?:exact|apply|intro|intros|rfl|rw|simp|simp_all|simpa|obtain|cases|induction|omega|constructor|calc|refine|rcases|funext|unfold|decide|assumption|symm|by_cases|left|right)\b|\b(?:Nat|Prop|Type|Bool|List|False|True|Option)\b|\b\d+\b/g,
  token=>`<span class="${token.startsWith('--')?'comment':/^[A-Z]/.test(token)?'type':/^\d/.test(token)?'literal':'keyword'}">${token}</span>`)

function suggest(msg) {
  if(/unknown identifier|unknown constant|unknown tactic/i.test(msg))return 'Lean 没有认出这个名字。检查拼写、大小写，以及它是否在当前作用域。'
  if(/no goals to be solved/i.test(msg))return '之前的步骤已经完成证明，可以删除多出的策略。'
  if(/type mismatch|application type mismatch/i.test(msg))return '这一步提供的类型和目标不同。比较下方实际类型和期望类型。'
  if(/rfl.*failed|not definitionally equal/i.test(msg))return '等式两边还不能直接算成相同的式子。试试用已有等式改写。'
  if(/unexpected|expected|invalid syntax/i.test(msg))return '检查括号和缩进。只写 by 之后的部分，多条策略通常分行写。'
  if(/rewrite.*failed/i.test(msg))return '确认要替换的表达式在目标里。可以用 ← 反向改写，或用 at 指定假设。'
  return ''
}
let active
export function clearWorkshop() {
  if(active) {
    active.controller.abort()
    clearTimeout(active.timer)
    active=null
  }
}
function editorPane(level) {
  return `<section class="editPane pane">
    <div class="paneTitle">${icon('code')}证明编辑器
      <div class="editorOps"><button class="inspect" data-act="inspect" title="运行到光标所在行，也可点击行号">逐行查看</button>${button('copy','copy','复制完整 Lean 代码',17)}${button('reset','reset','清空证明',17)}</div>
    </div>
    ${level.setup?`<details class="setup" open><summary>本关定义</summary><pre>${highlight(level.setup)}</pre></details>`:''}
    <pre class="statement">${highlight(level.statement)}</pre>
    <div class="editor">
      <div class="lines" title="点击行号查看这一步之后的目标" aria-hidden="true"><pre>1</pre></div>
      <div class="entry"><pre id="colors" aria-hidden="true"></pre>
      <textarea id="proof" wrap="off" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Lean 证明代码" placeholder="在这里输入证明策略…" maxlength="8192"></textarea></div>
    </div>
    <div class="symbols">${Object.entries(symbols).map(([k,v])=>`<button data-act="symbol" data-symbol="${v}" title="\\${k} + 空格">${v}</button>`).join('')}</div>
    <div class="editorFoot"><small id="saved">草稿自动保存</small><button id="run" data-act="run" class="primary">${icon('play',16)} 运行证明 <kbd>Ctrl ↵</kbd></button></div>
  </section>`
}
function detailsPane(c,level,n) {
  return `<section class="intro pane">
    <div class="paneTitle">${icon('flag',19)}关卡任务</div>
    <div class="explain">
      <div class="overline">第 ${pad(n)} 关</div>
      <h2>${level.title}</h2>
      <p class="task">${prose(level.task)}</p>
      <div class="lesson">${prose(level.intro)}</div>
      <div class="hintArea">
        <div id="hints"></div>
        <button data-act="hint" class="hintBtn">${icon('bulb',18)} 查看提示 <span>0 / ${level.hints.length}</span></button>
        <button class="seeAnswer" data-act="solution">查看参考解答</button>
      </div>
      <button class="textBtn" data-act="readings">${icon('book',17)} 拓展阅读</button>
    </div></section>`
}
function updateColors(editor) {
  const text=editor.value
  $('#colors').innerHTML=highlight(text)+'\n'
  const lineCount=text.split('\n').length
  $('.lines pre').innerHTML=Array.from({length:lineCount},(_,i)=>`<span data-act="inspect" data-line="${i+1}">${i+1}</span>`).join('')
  $('.lines').style.width=lineCount>99?'55px':''
  syncScroll(editor)
}
function syncScroll(editor) {
  $('#colors').style.transform=`translate(${-editor.scrollLeft}px, ${ -editor.scrollTop}px)`
  $('.lines pre').style.transform=`translateY(${-editor.scrollTop}px)`
}
function insert(editor,txt,start=editor.selectionStart,end=editor.selectionEnd) {
  editor.focus({preventScroll:true})
  editor.setRangeText(txt,start,end,'end')
  editor.dispatchEvent(new Event('input'))
}
function editorKeys(e) {
  const el=e.target
  if(e.isComposing)return
  const start=el.selectionStart, left=el.value.slice(0,start)
  if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){
    e.preventDefault()
    check(true)
    return
  }
  if(e.ctrlKey||e.metaKey||e.altKey)return
  if(e.key==='Tab'||e.key===' '){
    const token=left.match(/\\([A-Za-z<>/=\\-]+)$/)
    if(token && Object.hasOwn(aliases,token[1])){
      e.preventDefault()
      insert(el,aliases[token[1]],start-token[0].length)
      return
    }
  }
  if(e.key==='Tab'){
    e.preventDefault()
    if(e.shiftKey){
      const spaces=left.match(/ {1,2}$/)?.[0].length
      if(spaces)insert(el,'',start-spaces)
    }else insert(el,'  ')
  } else if(e.key==='Enter'){
    e.preventDefault()
    const line=left.split('\n').pop()
    const indent=line.match(/^ */)[0]+(/(=>|:= by| with)\s*$/.test(line)?'  ':/^ *· /.test(line)?'  ':'')
    insert(el,'\n'+indent)
    const bottom=(left.split('\n').length+1)*parseFloat(getComputedStyle(el).lineHeight)+30
    if(bottom>el.scrollTop+el.clientHeight)el.scrollTop=bottom-el.clientHeight
  }
}
function inspectLine(line) {
  const lines=$('#proof').value.split('\n')
  const node=$('.lines [data-line="'+line+'"]')
  if(node) {
    const editor=$('#proof')
    const lineHeight=parseFloat(getComputedStyle(editor).lineHeight)
    if((line-1)*lineHeight<editor.scrollTop || line*lineHeight>editor.scrollTop+editor.clientHeight-32)
      editor.scrollTop=Math.max(0,(line-3)*lineHeight)
  }
  if(line>=0 && line<=lines.length) check(false,line)
}
function messagePanel(data,ctx,line) {
  const {goals,diagnostics,status,durationMs}=data
  const {level,c,n}=ctx
  const done=status==='passed'
  const preview=line!==null
  const chapterDone=completed(c)===c.levels.length
  const allDone=Object.keys(progress.solved).length===total()
  const lastLine=$('#proof').value.split('\n').length
  const controls=preview?`<div class="preview">
    <div><button class="iBtn" data-act="inspect" data-line="${line-1}" aria-label="上一步" ${line===0?'disabled':''}>${icon('left',16)}</button>
    <strong>${line?`第 ${line} / ${lastLine} 行`:'初始目标'}</strong>
    <button class="iBtn" data-act="inspect" data-line="${line+1}" aria-label="下一步" ${line===lastLine?'disabled':''}>${icon('right',16)}</button></div>
    <button class="textBtn" data-act="run">返回完整证明</button></div>
    ${done?'<p>到这一步，所有目标都已解决。运行完整证明即可验证通关。</p>':''}`:''
  const success=done&&!preview?`<div class="success">
    <div class="winIcon">${icon(chapterDone?'trophy':'tick',28)}</div>
    <h2>${allDone?'全部 72 关通关！':chapterDone?'章节完成！':'证明通过！'}</h2>
    <p>${prose(level.explanation)}</p>
    <button class="primary" data-act="next">${n<6?'下一关':c.id===course.length?'回到目录':'进入下一章'} ${icon('next',17)}</button></div>`:''
  const list=goals.map((g,i)=>`<div class="goal"><small>目标 ${i+1}</small><pre>${escape(g).replace(/^(⊢.*)$/gm,'<strong>$1</strong>')}</pre></div>`).join('')
  const info=diagnostics.map(d=>`<article class="diagnostic ${d.severity}"><button data-act="jump" data-line="${d.line}" data-col="${d.column}">${d.severity==='error'?'错误':d.severity==='warning'?'提醒':'信息'} · 第 ${d.line} 行，第 ${d.column} 列</button>
  ${suggest(d.message)?`<p>${suggest(d.message)}</p>`:''}<pre>${escape(d.message)}</pre></article>`).join('')
  const firstError=diagnostics.find(d=>d.severity==='error')
  const rewind=firstError&&!preview?`<button data-act="inspect" data-line="${firstError.line-1}" class="textBtn">${icon('back',15)}查看出错前的目标</button>`:''
  return `${controls}${success}${info}${rewind}${list}<div class="runTime">Lean 4 · ${durationMs} ms</div>`
}
async function check(explicit=false,line=null) {
  if(!active)return
  const ctx=active
  const {id,controller}=ctx
  clearTimeout(ctx.timer)
  const full=$('#proof').value
  const proof=line===null?full:full.split('\n').slice(0,line).join('\n')
  $('.lines .inspectLine')?.classList.remove('inspectLine')
  if(line) $('.lines [data-line="'+line+'"]')?.classList.add('inspectLine')
  const seq=++ctx.seq
  const stale=()=>active!==ctx || seq!==ctx.seq
  const run=$('#run')
  run.disabled=true
  $('#saved').textContent='Lean 检查中…'
  $('#result').classList.add('stale')
  try {
    const res=await fetch('/api/check',{
      method:'POST',headers:{'Content-Type':'application/json','X-Lean-Quest':'1'},
      body:JSON.stringify({id,proof}),signal:controller.signal
    })
    const data=await res.json()
    if(!res.ok)throw Error(data.error || '无法检查证明。')
    if(stale())return
    if(data.status==='passed'&&line===null&&!progress.solved[id]) {
      progress.solved[id]=true
      save()
      ctx.refresh()
      $('.step.active').classList.add('finished')
    }
    $('#outcome').textContent=({passed:line===null?'已通过':'无剩余目标',incomplete:data.goals.length+' 个待证',error:'有错误'})[data.status]
    $('#outcome').className=data.status
    $('#result').innerHTML=messagePanel(data,ctx,line)
    $('#result').scrollTop=0
    if((explicit||line!==null) && matchMedia('(max-width:900px)').matches) $('.feedback').scrollIntoView({block:'nearest'})
  }catch(error){
    if(stale())return
    $('#outcome').textContent='未连接'
    $('#outcome').className='error'
    $('#result').innerHTML=`<div class="diagnostic error"><p>未能运行本地 Lean。</p><pre>${escape(error.message)}</pre><button data-act="run">重新检查</button></div>`
  } finally {
    if(!stale()) {
      run.disabled=false
      $('#result').classList.remove('stale')
      $('#saved').textContent=full?'已自动保存':'草稿自动保存'
    }
  }
}

export function workshop(c,n,refresh) {
  const level=c.levels[n-1],id=key(c.id,n)
  const controller=new AbortController(), {signal}=controller
  const ctx=active={c,n,id,level,controller,refresh,seq:0,timer:null}
  let hints=0
  $('#app').innerHTML=`<div class="playView">
    <div class="subnav">
      <button data-act="course" class="back">${icon('back',18)}返回目录</button>
      <span class="crumb">第 ${pad(c.id)} 章　${c.title}</span>
      <div class="steps">${c.levels.map((l,i)=>`<button class="step ${i+1===n?'active':''} ${isDone(c.id,i+1)?'finished':''}" data-act="play" data-id="${c.id}" data-no="${i+1}" title="${l.title}" aria-label="第 ${i+1} 关 ${l.title}">${isDone(c.id,i+1)&&i+1!==n?icon('tick',16):i+1}</button>`).join('')}</div>
      <div class="siblings"><button data-act="prev" ${n===1&&c.id===1?'disabled':''}>${icon('left',16)} 上一关</button>
      <button data-act="next" ${n===6&&c.id===course.length?'disabled':''}>下一关 ${icon('right',16)}</button></div>
    </div>
    <div class="workspace">${detailsPane(c,level,n)}${editorPane(level)}
      <section class="pane feedback"><div class="paneTitle">${icon('target')}证明状态<small id="outcome"></small></div>
      <div id="result" aria-live="polite"><p>正在读取 Lean 目标…</p><small>首次加载标准库需要一些时间。</small></div></section>
    </div></div>`
  const editor=$('#proof')
  editor.value=progress.drafts[id]||''
  updateColors(editor)
  editor.addEventListener('scroll',()=>syncScroll(editor),{signal})
  editor.addEventListener('keydown',editorKeys,{signal})
  editor.addEventListener('input',()=>{
    updateColors(editor)
    progress.drafts[id]=editor.value
    save()
    ctx.seq++
    $('#saved').textContent='已自动保存'
    $('#result').classList.add('stale')
    $('#outcome').textContent='已修改'
    $('#outcome').className=''
    $('#run').disabled=false
    clearTimeout(ctx.timer)
    ctx.timer=setTimeout(()=>check(),850)
  },{signal})
  document.addEventListener('click',async e=>{
    const btn=e.target.closest('[data-act]')
    if(!btn)return
    switch(btn.dataset.act){
      case 'inspect':
        inspectLine(btn.dataset.line===undefined?editor.value.slice(0,editor.selectionStart).split('\n').length:Number(btn.dataset.line))
        break
      case 'hint':{
        const part=level.hints[hints++]
        $('#hints').insertAdjacentHTML('beforeend',`<p><strong>提示 ${hints}</strong>${prose(part)}</p>`)
        if(hints===level.hints.length)btn.hidden=true
        else btn.innerHTML=`${icon('bulb',18)} 下一条提示 <span>${hints} / ${level.hints.length}</span>`
        $('.seeAnswer').scrollIntoView({block:'nearest'})
        break
      }
      case 'solution':
        dialog('参考解答',`<p>这是一种可行的写法。填入后会替换当前草稿。</p>
          <pre class="answer">${highlight(level.solution)}</pre><p>${prose(level.explanation)}</p>
          <div class="dialogActions"><button class="secondary" data-act="close">自己尝试</button><button class="primary" data-act="fill">填入编辑器</button></div>`)
        break
      case 'fill':
        $('#modal').close()
        insert(editor,level.solution,0,editor.value.length)
        editor.scrollIntoView({block:'nearest'})
        break
      case 'jump':{
        const lines=editor.value.split('\n')
        const idx=Number(btn.dataset.line)-1
        const pos=lines.slice(0,idx).reduce((sum,s)=>sum+s.length+1,0)+[...(lines[idx]||'')].slice(0,Number(btn.dataset.col)-1).join('').length
        editor.focus()
        editor.setSelectionRange(pos,pos)
        editor.scrollTop=Math.max(0,(idx-2)*parseFloat(getComputedStyle(editor).lineHeight))
        break
      }
      case 'copy':{
        const file=['import Std',level.setup,level.statement+'\n'+editor.value.split('\n').map(line=>'  '+line).join('\n')].filter(Boolean).join('\n\n')
        try{await navigator.clipboard.writeText(file);toast('已复制声明和证明')}catch{toast('剪贴板不可用，请手动复制。')}
        break
      }
      case 'symbol':insert(editor,btn.dataset.symbol);break
      case 'run':check(true);break
      case 'reset':
        if(editor.value)dialog('清空当前证明？','<p>这会清空本关草稿，已经获得的通关记录将保留。</p><div class="dialogActions"><button class="secondary" data-act="close">取消</button><button class="primary" data-act="erase">清空</button></div>')
        else toast('当前证明为空')
        break
      case 'erase':
        $('#modal').close()
        insert(editor,'',0,editor.value.length)
        check();break
      case 'prev':n>1?enter(c.id,n-1):enter(c.id-1,6);break
      case 'next':
        if(n<6)enter(c.id,n+1)
        else if(c.id<course.length)enter(c.id+1,1)
        else navigate('#course')
    }
  },{signal})
  if(matchMedia('(min-width:901px)').matches)editor.focus({preventScroll:true})
  check()
}
