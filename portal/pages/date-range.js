// Dates are local calendar boundaries. Never convert the selected day to UTC.
// The first click starts a new interval, the second commits an inclusive range.
function dayKey(date) {
  return [date.getFullYear(),date.getMonth()+1,date.getDate()]
    .map((n,index)=>String(n).padStart(index?2:4,'0')).join('-')
}
function fromDay(value) {
  return new Date(value+'T12:00:00')
}
export function chooseRange(ui,filters,apply) {
  const {button,dialog,tool}=ui
  const today=dayKey(new Date())
  let start=filters.start,end=filters.end,picking=false,focus=end||start||today
  let month=fromDay(focus)
  month.setDate(1)
  const box=dialog('自定义区间',`<div class="pg-calendar">
    <div class="pg-line">${tool('month-back','上一月','chevron-left')}<b data-month aria-live="polite"></b>
      ${tool('month-next','下一月','chevron-right')}</div>
    <div class="pg-calendar-days" data-days></div>
    <p data-pick aria-live="polite" class="pg-note"></p>
    <div class="pg-line">${button('range-clear','清除')}${button('today','今天')}
      ${button('close','取消','','','pg-outlined')}</div></div>`,382)
  function draw(navigate=false) {
    const year=month.getFullYear(),index=month.getMonth()
    box.q('[data-month]').textContent=year+' 年 '+(index+1)+' 月'
    box.q('[data-pick]').textContent=picking?start+' · 再点一下选择结束日期':'点击选择起始日期'
    const span=(month.getDay()+6)%7
    const count=new Date(year,index+1,0).getDate()
    const cells=['一','二','三','四','五','六','日'].map(day=>`<span>${day}</span>`)
    for(let i=0;i<span;i++)cells.push('<span></span>')
    for(let day=1;day<=count;day++){
      const key=dayKey(new Date(year,index,day))
      const selected=key===start||key===end
      const style=selected?'is-selected':key>start&&key<end?'in-range':''
      cells.push(`<button type="button" data-pg="day" data-key="${key}" aria-label="${key}"
        ${key===today?'aria-current="date"':''} aria-pressed="${selected}" class="${style}"
        tabindex="${key===focus?0:-1}">${day}</button>`)
    }
    box.q('[data-days]').innerHTML=cells.join('')
    if(navigate)box.q('[data-days] [tabindex="0"]')?.focus({preventScroll:true})
  }
  function move(date,keyboard=true) {
    if(date.getFullYear()<1000||date.getFullYear()>9999)return
    focus=dayKey(date)
    month=fromDay(focus)
    month.setDate(1)
    draw(keyboard)
  }
  function shift(delta,keyboard=false) {
    const last=new Date(month.getFullYear(),month.getMonth()+delta+1,0)
    last.setDate(Math.min(last.getDate(),fromDay(focus).getDate()))
    move(last,keyboard)
  }
  box.click('day',key=>{
    if(!picking){start=focus=key;end='';picking=true;draw(true);return}
    box.close()
    apply(...[start,key].sort())
  })
  box.click('month-back',()=>shift(-1))
  box.click('month-next',()=>shift(1))
  box.click('today',()=>move(fromDay(today)))
  box.click('range-clear',()=>{box.close();apply('','')})
  box.on('keydown','[data-pg=day]',(node,event)=>{
    const date=fromDay(node.dataset.key)
    const weekday=(date.getDay()+6)%7
    const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-weekday,End:6-weekday}[event.key]
    if(typeof step==='number'){
      event.preventDefault()
      date.setDate(date.getDate()+step)
      move(date)
    }else if(event.key==='PageUp'||event.key==='PageDown'){
      event.preventDefault()
      shift(event.key==='PageUp'?-1:1,true)
    }
  })
  draw()
}
