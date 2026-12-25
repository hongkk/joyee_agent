// Keep command history in this page only and separate it by project.
// A tab is a prompt for the local operation dispatcher, never a system shell.
const workspaces = new Map();
function createTab(state) {
  const tab = { id: String(state.next++), cwd: '', name: '', history: [], output: [],
    input: '', cursor: 0, draft: '', pending: false, cleared: false };
  state.tabs.push(tab);
  state.active = tab.id;
  return tab;
}
function workspace(id) {
  if (!workspaces.has(id)) {
    if (workspaces.size >= 8) workspaces.delete(workspaces.keys().next().value);
    const state = { tabs: [], next: 1 };
    createTab(state);
    workspaces.set(id, state);
  }
  return workspaces.get(id);
}
const limit = tab => {
  let length = 0;
  for (let i = tab.output.length - 1; i >= 0; i--) {
    length += tab.output[i].text.length;
    if (length > 400000 || tab.output.length - i > 180) {
      tab.output.splice(0, i + 1); break;
    }
  }
};
export function show({ el, ctx, esc, icon, button, on, click, request, copy, available, listen }) {
  const state = workspace(ctx.project.id), project = ctx.project.name;
  const active = () => state.tabs.find(t => t.id === state.active);
  const label = tab => tab.name || (state.tabs.length > 1 ? '终端 ' + (state.tabs.indexOf(tab) + 1) : '终端');
  const display = cwd => project + ':/' + cwd;
  const prompt = cwd => `<span class="rt-path" title="${esc(display(cwd))}">${esc(display(cwd))}</span><span class="rt-prompt">❯</span>`;
  const draft = typeof ctx.detail?.command === 'string' ? ctx.detail.command : '';
  if (draft) active().input = draft.replace(/[\r\n]+/g, ' ').slice(0, 1200);
  let commands = [], sources;
  el.classList.add('rt-terminal');
  el.dataset.testid = 'runtime-terminal';
  el.innerHTML = `<header class="rt-term-bar">
      <div role="tablist" class="rt-term-tabs" aria-label="终端标签"></div>
      ${button('new-tab', '新建终端', 'plus')}<span class="rt-fill"></span>
      ${button('copy', '复制终端内容', 'copy')}${button('clear', '清空终端 (Ctrl+L)', 'eraser')}
      ${button('fold', '关闭终端', 'x')}
    </header>
    <section class="rt-term-body" aria-label="终端输出">
      <div class="rt-transcript" role="log" aria-live="polite"></div>
      <form class="rt-line rt-command" autocomplete="off">
        <span class="rt-term-prefix"></span>
        <input aria-label="终端命令" type="text" maxlength="1200" spellcheck="false"
          autocapitalize="off" autocomplete="off" autocorrect="off">
        <button aria-label="执行命令" title="执行命令" type="submit">${icon('corner-down-left', 15)}</button>
      </form>
      <div class="rt-suggestions" aria-live="polite"></div>
    </section>
    <footer class="rt-term-footer">
      <span class="rt-indicator"></span><span class="rt-connection">本地项目终端</span>
      <span class="rt-dim rt-fill rt-ellipsis">仅支持项目命令</span>
      <button type="button" data-rt="help">${icon('circle-help', 13)}命令帮助</button>
    </footer>`;
  const tabs = el.querySelector('.rt-term-tabs'), form = el.querySelector('form');
  const input = form.querySelector('input'), suggestions = el.querySelector('.rt-suggestions');
  const output = el.querySelector('.rt-transcript'), terminal = el.querySelector('.rt-term-body');
  const scroll = () => { terminal.scrollTop = terminal.scrollHeight; };
  function focus() {
    if (available()) input.focus({ preventScroll: true });
  }
  function paintTabs() {
    tabs.innerHTML = state.tabs.map(tab => `<span class="rt-term-tab" data-selected="${state.active === tab.id}">
      <button data-rt="tab" data-value="${tab.id}" type="button" role="tab" aria-selected="${state.active === tab.id}"
        title="${esc(label(tab))} · 双击重命名" aria-label="${esc(label(tab))}">
        ${icon('square-terminal', 14)}<span class="rt-ellipsis">${esc(label(tab))}</span>
      </button>
      <button data-rt="close" data-value="${tab.id}" title="关闭${esc(label(tab))}" aria-label="关闭${esc(label(tab))}">
        ${icon('x', 13)}</button></span>`).join('');
    el.querySelector('[data-rt=new-tab]').disabled = state.tabs.length >= 8;
    tabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function render() {
    if (!available()) return;
    const tab = active();
    suggestions.replaceChildren();
    const intro = tab.cleared ? '' : `<p class="rt-term-intro">输入 <button type="button" data-rt="help">help</button> 查看项目命令，按 Tab 补全，↑ ↓ 切换历史。</p>`;
    output.innerHTML = intro + tab.output.map((row, i) => `<div class="rt-term-row">
      <div class="rt-term-submitted">${prompt(row.cwd)}<span>${esc(row.command)}</span></div>
      ${row.text ? `<pre class="${row.failed ? 'rt-term-error' : ''}">${esc(row.text)}</pre>` : ''}
      ${row.link ? `<button type="button" data-rt="link" data-value="${i}">${esc(row.link.title)} ${icon('arrow-up-right', 13)}</button>` : ''}
      </div>`).join('');
    form.querySelector('.rt-term-prefix').innerHTML = prompt(tab.cwd);
    input.value = tab.input;
    input.readOnly = tab.pending;
    input.placeholder = tab.pending ? '正在执行…' : '';
    form.querySelector('button').disabled = tab.pending;
    el.querySelector('.rt-connection').textContent = tab.pending ? '命令执行中' : '本地项目终端';
    el.querySelector('.rt-indicator').classList.toggle('rt-pending', tab.pending);
    scroll();
  }
  function switchTo(id) {
    if (!state.tabs.some(t => t.id === id)) return;
    state.active = id; paintTabs(); render(); focus();
  }
  function rename(tab) {
    const target = tabs.querySelector('[data-rt=tab][data-value="' + tab.id + '"]');
    if (!target) return;
    const field = document.createElement('input');
    field.maxLength = 32; field.value = label(tab); field.setAttribute('aria-label', '重命名终端');
    let closed = false;
    function finish(save) {
      if (closed) return;
      closed = true;
      if (save) tab.name = field.value.trim();
      paintTabs(); focus();
    }
    field.onblur = () => finish(true);
    field.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) finish(true);
      if (event.key === 'Escape') finish(false);
    };
    target.replaceWith(field);
    field.focus(); field.select();
  }
  function clear(tab) {
    if (tab.pending) return;
    tab.cleared = true; tab.output = []; render(); focus();
  }
  async function run(raw) {
    const tab = active(), command = raw.trim();
    if (!command || tab.pending) return;
    if (command !== tab.history.at(-1)) tab.history.push(command);
    tab.history = tab.history.slice(-120);
    tab.cursor = tab.history.length;
    tab.input = ''; tab.draft = '';
    if (command.toLowerCase() === 'clear') { clear(tab); return; }
    const row = { command, cwd: tab.cwd, text: '' };
    tab.output.push(row); tab.pending = true;
    render(); focus();
    try {
      const response = await request('command', { command, cwd: tab.cwd });
      row.text = response.output; row.link = response.link;
      tab.cwd = response.cwd;
      if (response.jobId && available()) await ctx.refresh();
    } catch (error) {
      row.failed = true; row.text = error.message;
    } finally {
      tab.pending = false; limit(tab);
      if (tab === active()) state.redraw?.();
    }
  }
  async function complete() {
    const tab = active(), original = tab.input;
    const prefix = original.trimStart();
    const match = /^(cd|ls|tree|cat|git diff)\s+(.*)$/i.exec(prefix);
    let choices;
    if (match) {
      if (!sources) sources = (await request('state')).files;
      const root = tab.cwd ? tab.cwd + '/' : '';
      choices = sources.filter(row => row.path.startsWith(root) && (match[1] !== 'cd' || row.type === 'directory'))
        .map(row => match[1] + ' ' + row.path.slice(root.length) + (row.type === 'directory' ? '/' : ''));
    } else choices = commands;
    if (!available() || active() !== tab || tab.input !== original) return;
    const results = choices.filter(c => c.toLowerCase().startsWith(prefix.toLowerCase()));
    if (results.length === 1) {
      tab.input = input.value = results[0]; suggestions.replaceChildren();
    } else {
      suggestions.innerHTML = results.slice(0, 18).map(value =>
        `<button type="button" data-rt="insert" data-value="${esc(value)}">${esc(value)}</button>`).join('');
    }
    scroll();
  }
  click(async (action, value) => {
    const tab = active();
    if (action === 'tab') {
      if (tab.id !== value) switchTo(value);
      return;
    }
    if (action === 'new-tab' && state.tabs.length < 8) switchTo(createTab(state).id);
    if (action === 'close') {
      const index = state.tabs.findIndex(t => t.id === value);
      if (index === -1) return;
      state.tabs.splice(index, 1);
      if (!state.tabs.length) {
        createTab(state); ctx.panels?.fold?.();
      }
      switchTo(tab.id === value ? state.tabs[Math.max(0, index - 1)].id : tab.id);
    }
    if (action === 'clear') clear(tab);
    if (action === 'help') await run('help');
    if (action === 'insert') {
      tab.input = input.value = value; suggestions.replaceChildren(); focus();
    }
    if (action === 'copy') await copy(tab.output.map(row => display(row.cwd) + ' ❯ ' + row.command + '\n' + row.text).join('\n'));
    if (action === 'link') {
      const target = tab.output[Number(value)]?.link;
      if (target) await ctx.open(target.view, target.detail);
    }
    if (action === 'fold') ctx.panels?.fold?.();
  });
  on(form, 'submit', event => {
    event.preventDefault(); run(input.value);
  });
  on(input, 'input', () => {
    const tab = active();
    tab.input = input.value; tab.cursor = tab.history.length;
    suggestions.replaceChildren();
  });
  on(terminal, 'click', e => {
    if (!e.target.closest('button') && !window.getSelection()?.toString()) focus();
  });
  on(tabs, 'dblclick', e => {
    const id = e.target.closest('[data-rt=tab]')?.dataset.value;
    if (id === active().id) rename(active());
  });
  on(tabs, 'keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'F2') { e.preventDefault(); rename(active()); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const i = state.tabs.indexOf(active()), n = state.tabs.length;
      switchTo(state.tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + n) % n].id);
      tabs.querySelector('[aria-selected=true]')?.focus();
    }
  });
  on(input, 'keydown', e => {
    const tab = active();
    if (e.isComposing || tab.pending) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); clear(tab); }
    if (e.key === 'Escape') suggestions.replaceChildren();
    if (e.key === 'Tab' && !e.shiftKey && input.value.trim()) {
      e.preventDefault(); complete().catch(err => ctx.toast(err.message, 'error'));
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (tab.cursor === tab.history.length) tab.draft = tab.input;
      tab.cursor = Math.max(0, Math.min(tab.history.length, tab.cursor + (e.key === 'ArrowUp' ? -1 : 1)));
      tab.input = input.value = tab.history[tab.cursor] ?? tab.draft;
      input.setSelectionRange(input.value.length, input.value.length);
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'c' && input.selectionStart === input.selectionEnd && !window.getSelection()?.toString()) {
      e.preventDefault(); tab.input = input.value = ''; suggestions.replaceChildren();
    }
  });
  listen('fileChanged', () => { sources = null; });
  request('help').then(result => {
    commands = result.commands.map(([name]) => name.replace(/\s+(?:\[.*|文件|文字)$/, ''));
  }).catch(() => {});
  state.redraw = render;
  paintTabs(); render();
  if (!ctx.narrow) focus();
  return () => { if (state.redraw === render) delete state.redraw; };
}
