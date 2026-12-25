// Native, on-device dictation only. A speech session belongs to the draft
// where it started. Late results cannot update another conversation.
import { t,english } from './locale.js';
import { messageBox } from './dialogs.js';

export function voiceInput({ctx,el,signal,draft,write,refresh,submit,canSubmit}) {
  let active;
  const panel=el.querySelector('.chat-voice-panel');
  const label=panel.querySelector('[role=status]');
  const timer=panel.querySelector('time');
  const stop=panel.querySelector('[data-action=voice-stop]');
  const send=panel.querySelector('[data-action=voice-send]');
  const input=el.querySelector('#chat-input');
  const usable=s=>s===active && !signal.aborted && draft()===s.draft;
  const minutes=5;
  function render() {
    panel.hidden=!active;
    el.querySelector('.chat-footer').hidden=!!active;
    input.readOnly=!!active;
    if (!active) return;
    const {state,started}=active;
    label.textContent=t(state==='ready'?'正在本机听写':state==='finishing'?'正在识别语音…':
      state==='checking'?'正在检查本机语言包…':'正在等待麦克风授权…');
    panel.querySelector('small').textContent=t('最长 5 分钟');
    stop.disabled=state!=='ready';
    send.disabled=state!=='ready' || !canSubmit();
    timer.hidden=state!=='ready';
    if (!timer.hidden) {
      const seconds=Math.floor((performance.now()-started)/1000);
      timer.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      if (seconds>=minutes*60) finish();
    }
  }
  function reset(s,cancel=false) {
    if (s!==active) return;
    const same=usable(s);
    active=null;
    clearInterval(s.tick);
    clearTimeout(s.timeout);
    if (s.speech) {
      const speech=s.speech;
      speech.onend=speech.onerror=speech.onstart=speech.onresult=null;
      try {speech.abort();} catch {}
    }
    if (same && cancel && s.draft.text!==s.before) write(s.before);
    if (same) {refresh();input.focus({preventScroll:true});}
  }
  function finish(andSend=false) {
    const s=active;
    if (!s || !usable(s) || s.state!=='ready') return;
    s.send=andSend;
    s.state='finishing';
    render();
    // Browser speech implementations can stall on stop(). Never submit
    // partial text after a timeout, an exception or a microphone error.
    s.timeout=setTimeout(()=>{
      if (!usable(s)) return;
      reset(s);
      ctx.toast(t('听写未能正常结束，请检查草稿。'),'error');
    },10000);
    try {s.speech.stop();} catch {reset(s);ctx.toast(t('听写未能正常结束，请检查草稿。'),'error');}
  }
  async function start() {
    if (active || signal.aborted) return;
    const Speech=window.SpeechRecognition || window.webkitSpeechRecognition;
    const language=english()?'en-US':'zh-CN';
    const unsupported=english()?'On-device English dictation is unavailable. Type your message or use Windows + H for system dictation.':
      '当前浏览器没有可用的本机中文听写。可使用系统听写（Windows 键 + H）输入，或直接键入文字。';
    if (!Speech?.available || !('processLocally' in Speech.prototype)) return messageBox(ctx,'语音输入',unsupported);
    const s=active={draft:draft(),before:draft().text,state:'checking',text:'',send:false};
    refresh();
    try {
      const status=await Speech.available({langs:[language],processLocally:true});
      if (!usable(s)) return;
      if (status!=='available') {reset(s);return messageBox(ctx,'语音输入',unsupported);}
      const speech=s.speech=new Speech();
      speech.lang=language;
      speech.processLocally=true;
      if (!speech.processLocally) {reset(s);return messageBox(ctx,'语音输入',unsupported);}
      speech.continuous=true;
      speech.interimResults=false;
      speech.onstart=()=>{
        if (!usable(s)) return;
        s.state='ready';s.started=performance.now();
        s.tick=setInterval(render,500);
        render();
      };
      speech.onresult=e=>{
        if (!usable(s)) return;
        const part=Array.from(e.results).slice(e.resultIndex).filter(r=>r.isFinal).map(r=>r[0]?.transcript || '').join('');
        if (part) {s.text+=part;write(s.before+s.text);}
      };
      speech.onend=()=>{
        if (!usable(s)) return;
        reset(s);
        if (!s.text.trim()) return ctx.toast(t('未识别到语音，请重试。'),'error');
        if (s.send && canSubmit()) void submit();
      };
      speech.onerror=e=>{
        if (!usable(s)) return;
        reset(s);
        const reason={
          'not-allowed':'麦克风权限已被拒绝，请在浏览器设置中允许后重试。',
          'audio-capture':'未找到可用麦克风，请连接设备后重试。',
          'no-speech':'未识别到语音，请重试。',
        }[e.error] || '听写失败，请检查麦克风权限和本机语言包。';
        if (e.error!=='aborted') ctx.toast(t(reason),'error');
      };
      s.state='requesting';render();
      speech.start();
    } catch {
      if (usable(s)) {reset(s);messageBox(ctx,'语音输入',unsupported);}
    }
  }
  function abort(restore=false) {if (active) reset(active,restore);}
  signal.addEventListener('abort',()=>abort(),{once:true});
  return {get active(){return !!active;},start,finish,render,abort};
}
