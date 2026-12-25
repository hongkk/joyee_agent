'use strict';

// The files are ordinary links. No request to the workbench or evidence API.
const byId = id => document.getElementById(id);
const chapters = [...document.querySelectorAll('nav a')];
const header = document.querySelector('header');
function markChapter() {
  const edge = header.getBoundingClientRect().bottom + 20;
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  const active = atEnd ? chapters.at(-1)
    : chapters.findLast(link => byId(link.hash.slice(1)).getBoundingClientRect().top <= edge);
  for (const link of chapters) {
    if (link === active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll', markChapter, { passive: true });
window.addEventListener('resize', markChapter);
markChapter();

const copyButton = byId('copy-message');
const copyTip = byId('copy-tip');
let clearTip;
copyButton.hidden = false;
copyButton.addEventListener('click', async () => {
  const message = byId('message');
  clearTimeout(clearTip);
  try {
    await navigator.clipboard.writeText(message.textContent);
    copyTip.textContent = '已复制，可以粘贴到工作台。';
  } catch {
    // Some browsers disallow clipboard access to documents opened via file://.
    window.getSelection().selectAllChildren(message);
    copyTip.textContent = '浏览器限制了剪贴板访问。按 Ctrl+C 或长按所选文字复制。';
  }
  clearTip = setTimeout(() => { copyTip.textContent = ''; }, 5000);
});

const dialog = byId('viewer');
const stage = byId('stage');
const viewerLinks = [...document.querySelectorAll('a[data-view]')];
let group = [];
let current = 0;
function clearStage() {
  const player = stage.querySelector('audio, video');
  if (player) {
    player.pause();
    player.removeAttribute('src');
    player.load();
  }
  stage.replaceChildren();
}
function display(index) {
  clearStage();
  current = (index + group.length) % group.length;
  const link = group[current];
  const tag = link.pathname.endsWith('.mp4') ? 'video' : link.pathname.endsWith('.wav') ? 'audio' : 'img';
  const element = document.createElement(tag);
  if (tag === 'img') element.alt = link.querySelector('img')?.alt || link.title;
  else {
    element.controls = true;
    // Only created after the user opens the small recording. Load it fully for scrubbing.
    element.preload = 'auto';
    element.setAttribute('aria-label', link.title);
    if (tag === 'video') element.playsInline = true;
  }
  element.addEventListener('error', () => {
    if (!stage.contains(element)) return;
    const text = document.createElement('p');
    text.textContent = '无法预览。请尝试打开原文件，或检查 evidence 文件夹。';
    element.replaceWith(text);
  });
  byId('viewer-title').textContent = link.title;
  byId('open-original').href = link.href;
  byId('pager').hidden = group.length < 2;
  byId('position').textContent = (current + 1) + ' / ' + group.length;
  stage.append(element);
  element.src = link.href;
}
if (typeof dialog.showModal === 'function') {
  for (const link of viewerLinks) {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      group = viewerLinks.filter(item => item.dataset.view === link.dataset.view);
      display(group.indexOf(link));
      dialog.showModal();
    });
  }
  byId('close-viewer').addEventListener('click', () => dialog.close());
  byId('previous').addEventListener('click', () => display(current - 1));
  byId('following').addEventListener('click', () => display(current + 1));
  dialog.addEventListener('keydown', event => {
    if (group.length < 2 || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowRight') display(current + 1);
    if (event.key === 'ArrowLeft') display(current - 1);
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', clearStage);
}
