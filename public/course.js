import { $, completed, course, escape, icon, isDone, locked, pad, progress, reading, recommended, save } from './core.js'

const stages = ['入门基础', '证明与构造', '数学应用']
function directory() {
  return stages.map((title,i)=>`<section class="stage">
    <h3>${title}</h3>
    ${course.slice(i*4,i*4+4).map(c=>{
      const count=completed(c)
      return `<button class="chapterLink" data-act="chapter" data-id="${c.id}"
          aria-pressed="${c.id===progress.chapter}">
        <span class="seq">${pad(c.id)}</span>
        <span>${c.title}</span>
        ${count===c.levels.length?icon('tick',17):`<small>${count} / ${c.levels.length}</small>`}
      </button>`
    }).join('')}
  </section>`).join('')
}

function lessons(c) {
  const count=completed(c), next=recommended(c)
  const start=count===c.levels.length?'重新挑战':count||progress.drafts[c.id+'-'+next]?'继续学习':'开始学习'
  return `<div class="chapter">
    <div class="chapterIntro">
      <div>
        <div class="chapterKicker">第 ${pad(c.id)} 章</div>
        <h1>${c.title}</h1>
        <p>${c.description}</p>
      </div>
      <button class="primary start" data-act="play" data-id="${c.id}" data-no="${next}">${icon('play',17)}${start}</button>
    </div>
    <div class="levelsTitle"><h2>练习关卡</h2><small>已完成 ${count} / ${c.levels.length}</small></div>
    <div class="levelList">${c.levels.map((l,i)=>{
      const no=i+1, done=isDone(c.id,no), blocked=locked(c.id,no), current=!done && no===next
      return `<button class="level ${current?'current':''} ${done?'done':''}" data-act="play" data-id="${c.id}" data-no="${no}"
        title="${blocked?'完成上一关或开启自由选关':escape(l.task)}">
        <span class="num">${done?icon('tick',17):no}</span>
        <span class="levelName">${l.title}</span>
        <code>${escape(l.concept)}</code>
        ${blocked?icon('lock',16):icon('right',18)}
      </button>`
    }).join('')}</div>
    <div class="resources">
      <h2>拓展阅读</h2>
      <div class="links">${reading(c)}</div>
    </div>
  </div>`
}

export function renderCourse() {
  const current=course[progress.chapter-1]
  $('#app').innerHTML=`<div class="courseView">
    <aside class="directory" aria-label="章节目录">${directory()}</aside>
    <div class="content">
      <label class="chapterSelect">
        ${icon('list',19)}<select id="chapters" aria-label="选择章节">${course.map(c=>`<option value="${c.id}" ${c===current?'selected':''}>${pad(c.id)}　${c.title}</option>`).join('')}</select>
        ${icon('down',16)}
      </label>
      ${lessons(current)}
    </div>
  </div>`
  $('#chapters').onchange=e=>selectChapter(Number(e.target.value))
  if($('.directory').offsetHeight) $('.chapterLink[aria-pressed="true"]').scrollIntoView({block:'nearest'})
}

export function selectChapter(id) {
  if(!course[id-1])return
  progress.chapter=id
  save()
  document.querySelectorAll('.chapterLink').forEach(btn=>btn.setAttribute('aria-pressed',Number(btn.dataset.id)===id))
  $('#chapters').value=String(id)
  $('.chapter').outerHTML=lessons(course[id-1])
  $('.content').scrollTop=0
}
