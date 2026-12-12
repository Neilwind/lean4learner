import { icon } from './icons.js'
export { icon }
export const $ = s => document.querySelector(s)
export const escape = s => String(s).replace(/[&<>"']/g, a => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[a]))
export const prose = s => escape(s).replace(/`([^`]+)`/g,'<code>$1</code>').replaceAll('\n','<br>')
export const pad = n => String(n).padStart(2,'0')
export const key = (chapter,level) => chapter + '-' + level
export const course = []
export const total = () => course.reduce((n,c) => n+c.levels.length,0)
export const isDone = (c,l) => !!progress.solved[key(c,l)]
export const completed = c => c.levels.filter((_,i)=>isDone(c.id,i+1)).length
export const recommended = c => c.levels.findIndex((_,i)=>!isDone(c.id,i+1)) + 1 || 1
export const locked = (c,l) => !progress.free && l>1 && !isDone(c,l) && !isDone(c,l-1)
export const button = (act, glyph, title, size=20) => `<button class="iBtn" data-act="${act}" aria-label="${title}" title="${title}">${icon(glyph,size)}</button>`
export const reading = c => c.reading.map(r=>`<a href="${escape(r.url)}" target="_blank" rel="noopener noreferrer">${icon('book',16)}<span>${escape(r.title)}</span>${icon('external',15)}</a>`).join('')
export const storageKey = 'leanquest.v1'
export const progress = { chapter:1, solved:{}, drafts:{}, free:false, large:false }
export function sanitize(data) {
  if (!data || typeof data !== 'object' || !data.solved || !data.drafts) throw Error('文件格式错误')
  const solved = {}, drafts = {}
  for (const c of course) c.levels.forEach((_,i)=>{
    const k = key(c.id,i+1)
    if (data.solved[k] === true) solved[k] = true
    if (typeof data.drafts[k] === 'string') drafts[k] = data.drafts[k].slice(0,8192)
  })
  return {chapter:course.some(c=>c.id===data.chapter)?data.chapter:1,
          solved, drafts, free:!!data.free, large:!!data.large}
}
export function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(progress)) }
  catch { toast('浏览器存储不可用，请在设置中导出进度。') }
}
let timer
export function toast(message) {
  clearTimeout(timer)
  const box = $('#notice')
  box.textContent=message
  box.classList.add('visible')
  timer=setTimeout(()=>box.classList.remove('visible'),2900)
}
export function dialog(title, content, wide=false) {
  const el=$('#modal')
  el.innerHTML=`<div class="dialogTitle"><h2 id="dialogTitle">${title}</h2>${button('close','close','关闭')}</div><div class="dialogBody">${content}</div>`
  el.className=wide?'wide':''
  if (!el.open) el.showModal()
  el.scrollTop=0
}
export function navigate(hash) {
  $('#modal').close()
  if(location.hash!==hash) location.hash=hash
  else window.dispatchEvent(new Event('hashchange'))
}
export function enter(chapter,level) {
  if (!locked(chapter,level)) return navigate(`#play/${chapter}/${level}`)
  dialog('选择学习顺序',`<p>本章按顺序解锁，完成第 ${level-1} 关就能进入这一关。也可以开启自由选关，直接练习感兴趣的题目。</p>
    <div class="dialogActions"><button class="secondary" data-act="close">返回</button><button class="primary" data-act="freeGo" data-id="${chapter}" data-no="${level}">开启自由选关</button></div>`)
}
