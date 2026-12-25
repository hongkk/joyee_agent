import { language } from './rules.js';

let loading;
let serial=0;
function configure(monaco) {
  const {languages}=monaco;
  languages.json?.jsonDefaults?.setDiagnosticsOptions({validate:true,allowComments:true,enableSchemaRequest:false,schemas:[]});
  // The file list intentionally doesn't expose node_modules or the Cocos
  // engine. Avoid unresolved imports when checking a single source file.
  for(const defaults of [languages.typescript?.typescriptDefaults,languages.typescript?.javascriptDefaults]){
    defaults?.setDiagnosticsOptions({noSemanticValidation:true,noSyntaxValidation:false});
  }
  const custom={
    ignore:[[/^\s*#.*/,'comment'],[/^!/,'keyword'],[/[*?\[\]]/,'regexp'],[/[^*?\[\]]+/,'string']],
    glsl:[[/\/\/.*$/,'comment'],[/\/\*/,'comment','@comment'],[/^\s*#.*/,'keyword'],
      [/\b(?:attribute|varying|uniform|precision|float|void|int|in|out|inout|vec[234]|mat[234]|sampler2D|bool|if|else|for|return|discard|const|highp|mediump|lowp)\b/,'keyword'],
      [/\bgl_[A-Za-z0-9_]+/,'variable.predefined'],[/\d+(\.\d*)?/,'number'],[/[A-Za-z_]\w*/,'identifier']]
  };
  for (const [id,root] of Object.entries(custom)){
    languages.register({id});
    languages.setMonarchTokensProvider(id,{tokenizer:{root,comment:[[/[^/*]+/,'comment'],[/\*\//,'comment','@pop'],[/[/*]/,'comment']]}});
    languages.setLanguageConfiguration(id,{comments:{lineComment:id==='ignore'?'#':'//'}});
  }
  return monaco;
}

export function loadMonaco() {
  if (loading) return loading;
  loading=new Promise((resolve,reject)=>{
    const fail=()=>reject(new Error('代码编辑器加载失败'));
    const load=()=>{
      try {
        // AMD workers are created as blobs. Resolve URLs before posting the
        // configuration so importScripts does not resolve against blob:.
        const vs=new URL('/monaco/vs',location.origin).href;
        window.require.config({paths:{vs},'vs/nls':{availableLanguages:{'*':'zh-cn'}}});
        window.require(['vs/editor/editor.main'],()=>{
          try {resolve(configure(window.monaco));}catch{fail();}
        },fail);
      } catch {fail();}
    };
    if (window.monaco?.editor)resolve(window.monaco);
    else if (window.require?.config)load();
    else {
      const script=document.createElement('script');
      script.src='/monaco/vs/loader.js';script.async=true;
      script.onload=load;script.onerror=fail;
      document.head.append(script);
    }
  });
  return loading;
}

function theme() {
  const html=document.documentElement;
  return html.dataset.theme==='dark'||html.classList.contains('dark')?'vs-dark':'vs';
}

function baseOptions() {
  return {theme:theme(),readOnly:true,domReadOnly:true,automaticLayout:true,scrollBeyondLastLine:false,
    wordWrap:'on',minimap:{enabled:false},links:false,fixedOverflowWidgets:true,accessibilitySupport:'auto',
    // Avoid the delayed word-highlighter request surviving a rapid project switch.
    occurrencesHighlight:'off'};
}
function watchTheme(monaco) {
  const observer=new MutationObserver(()=>monaco.editor.setTheme(theme()));
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','data-theme']});
  return ()=>observer.disconnect();
}
function modelOf(monaco,path,value) {
  const model=monaco.editor.createModel(value,language(path),monaco.Uri.from({scheme:'playcraft-edit',path:'/'+(++serial)+'/'+path}));
  // Monaco uses OS-specific newlines for empty files. Follow the template's
  // LF default, preserving existing CRLF and a UTF-8 BOM when present.
  if(!value.includes('\n'))model.setEOL(monaco.editor.EndOfLineSequence.LF);
  return model;
}
function selectionFromText(area) {
  const {value,selectionStart:a,selectionEnd:b}=area;
  if(a===b)return null;
  const startLine=value.slice(0,a).split('\n').length;
  return {startLine,endLine:startLine+value.slice(a,b).replace(/\n$/,'').split('\n').length-1};
}
function nativePosition(area,line,col=1) {
  const rows=area.value.split('\n'), index=Math.min(rows.length-1,Math.max(0,line-1));
  const offset=rows.slice(0,index).reduce((p,v)=>p+v.length+1,0)+Math.min(rows[index].length,Math.max(0,col-1));
  area.setSelectionRange(offset,offset);
  area.scrollTop=Math.max(0,21*index-area.clientHeight/2);
}

export function codeSurface(host,opts) {
  const {path,content,readOnly=true,onChange,onSave,onAttach,onSelection,label='文件内容'}=opts;
  let alive=true,editor,model,observer,selection=null,location=opts.location,decorations,locked=readOnly;
  let highlights=[],selectedRange;
  host.classList.add('ed-code');
  const area=document.createElement('textarea');
  area.className='ed-plain';
  area.readOnly=locked;
  area.setAttribute('aria-label',label);
  area.spellcheck=false;
  area.value=content;
  const nativeValue=()=>content.includes('\r\n')?area.value.replace(/\n/g,'\r\n'):area.value;
  area.oninput=()=>onChange?.(nativeValue());
  area.onselect=()=>{selection=selectionFromText(area);onSelection?.(selection);};
  area.onkeydown=e=>{
    if (!locked && e.key==='Tab') {
      e.preventDefault();
      area.setRangeText('  ',area.selectionStart,area.selectionEnd,'end');onChange?.(nativeValue());
    }
  };
  host.replaceChildren(area);
  if (location?.line)nativePosition(area,location.line,location.column);
  if (!locked && opts.focus!==false)area.focus({preventScroll:true});

  function goTo(line,column=1) {
    location={line,column};
    if(editor){
      const l=Math.max(1,Math.min(model.getLineCount(),line));
      editor.setPosition({lineNumber:l,column:Math.max(1,Math.min(model.getLineMaxColumn(l),column))});
      editor.revealLineInCenter(l);
    }else nativePosition(area,line,column);
  }
  function mark(items){
    highlights=items;
    if(!editor)return;
    if(!decorations)decorations=editor.createDecorationsCollection();
    decorations.set(items.map(({line,end,style})=>({
      range:model.validateRange({startLineNumber:line,startColumn:1,endLineNumber:end||line,endColumn:1}),
      options:{isWholeLine:true,className:style}
    })));
  }
  function selectOffsets(start,end){
    selectedRange={start,end};
    if(!editor){
      area.setSelectionRange(start,end);
      area.scrollTop=Math.max(0,(area.value.slice(0,start).split('\n').length-2)*21-area.clientHeight/3);
      return;
    }
    const range=offsetRange(start,end);
    editor.setSelection(range);
    editor.revealRangeInCenterIfOutsideViewport(range);
  }
  function offsetRange(start,end){
    const a=model.getPositionAt(start),b=model.getPositionAt(end);
    return {startLineNumber:a.lineNumber,startColumn:a.column,endLineNumber:b.lineNumber,endColumn:b.column};
  }
  function replaceRange(start,end,value){
    if(!editor){area.setRangeText(value,start,end,'select');return;}
    editor.pushUndoStop();
    editor.executeEdits('merge',[{range:offsetRange(start,end),text:value,forceMoveMarkers:true}]);
    editor.pushUndoStop();
  }
  function release() {
    observer?.();editor?.dispose();model?.dispose();
    observer=null;editor=null;model=null;
  }
  const ready=loadMonaco().then(monaco=>{
    if(!alive || !host.isConnected)return;
    const focus=document.activeElement===area;
    model=modelOf(monaco,path,readOnly?content:nativeValue());
    host.replaceChildren();
    editor=monaco.editor.create(host,{...baseOptions(),model,readOnly:locked,domReadOnly:locked,ariaLabel:label,
      // JSON completion calls getWordUntilPosition after its worker has
      // returned. A queued typing suggestion can race a rapid project switch.
      ...(language(path)==='json'?{quickSuggestions:false,suggestOnTriggerCharacters:false}:{}),
      minimap:{enabled:opts.minimap!==false},lineNumbers:'on',folding:true,readOnlyMessage:{value:'点击右上角的编辑按钮后即可修改。'}});
    observer=watchTheme(monaco);
    if(!readOnly){
      model.onDidChangeContent(()=>onChange?.(model.getValue(undefined,true)));
      if(onSave)editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>onSave());
    }
    editor.onDidChangeCursorSelection(({selection:s})=>{
      selection=s.isEmpty()?null:{startLine:s.startLineNumber,endLine:s.endLineNumber-(s.endColumn===1?1:0)};
      onSelection?.(selection);
    });
    if(onAttach)editor.addAction({id:'playcraft-add-selection',label:'将选区添加到上下文',contextMenuGroupId:'navigation',
      precondition:'editorHasSelection',run:()=>onAttach(selection)});
    if(location?.line)goTo(location.line,location.column);
    if(selectedRange)selectOffsets(selectedRange.start,selectedRange.end);
    if(highlights.length)mark(highlights);
    if(focus || (!locked && opts.focus!==false))editor.focus();
    host.dataset.engine='monaco';
  }).catch(()=>{
    if(!alive)return;
    release();
    host.replaceChildren(area);host.dataset.engine='plain';
    area.title='代码编辑器暂不可用，已切换到纯文本模式。';
  });
  return {ready,goTo,mark,selectOffsets,replaceRange,getSelection:()=>selection,getValue:()=>model?.getValue(undefined,true)??nativeValue(),
    setReadOnly(state){locked=state;area.readOnly=state;editor?.updateOptions({readOnly:state,domReadOnly:state});},
    destroy(){alive=false;release();host.replaceChildren();}};
}

export function patchView(host,text) {
  const pre=document.createElement('pre');
  pre.className='ed-patch';
  for (const line of text.split('\n')) {
    const span=document.createElement('span');
    span.className=/^(@@|diff --git|index |--- |\+\+\+ )/.test(line)?'ed-hunk':
      line.startsWith('+')?'ed-added':line.startsWith('-')?'ed-removed':'';
    span.textContent=line+'\n';
    pre.append(span);
  }
  host.replaceChildren(pre);
}

export function diffSurface(host,{path,original,modified,split=true,diff=''}) {
  let alive=true,editor,left,right,observer;
  function fallback() {
    if (!split && diff) {patchView(host,diff);return;}
    const pair=document.createElement('div');
    pair.className='ed-diff-plain';
    for(const value of [original,modified]) {
      const pre=document.createElement('pre');
      pre.textContent=value;
      pair.append(pre);
    }
    host.replaceChildren(pair);
  }
  function release() {
    observer?.();editor?.dispose();left?.dispose();right?.dispose();
    observer=null;editor=null;left=null;right=null;
  }
  fallback();
  loadMonaco().then(monaco=>{
    if(!alive || !host.isConnected)return;
    left=modelOf(monaco,path,original);
    right=modelOf(monaco,path,modified);
    host.replaceChildren();
    editor=monaco.editor.createDiffEditor(host,{...baseOptions(),renderSideBySide:split,
      originalEditable:false,useInlineViewWhenSpaceIsLimited:false,renderOverviewRuler:true});
    editor.setModel({original:left,modified:right});
    observer=watchTheme(monaco);
  }).catch(()=>{if(alive){release();fallback();}});
  return {
    setSplit(value){split=value;if(editor)editor.updateOptions({renderSideBySide:split});else fallback();},
    destroy(){alive=false;release();host.replaceChildren();}
  };
}
