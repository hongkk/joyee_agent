import { esc, frameURL, image, title } from './data.js';
import { inventory } from './inventory.js';

// This viewer is intentionally text-only. The page source is requested on
// demand and passed through textContent, never through the HTML renderer.
export function sourceDialog(modal,request,ref,section) {
  const endpoint=(section?'section':'source')+'?id='+encodeURIComponent(ref.id)+(section?'&index='+section.index:'');
  modal({title:section?'代码区段 · '+section.name:'HTML 源码 · ' + title(ref),width:940,
    html:`<div class="rf-sub">
      <p>仅显示文本。分页读取本机保存的源码，浏览器不会运行其中的脚本。</p>
      <pre class="rf-source" tabindex="0" aria-label="${section?'代码区段':'HTML 源码'}"></pre>
      <div class="rf-bar">
        <span role="status"></span><button type="button" class="pc-btn" data-retry hidden>重试</button>
        <button type="button" class="pc-btn" data-prev disabled>上一页</button>
        <button type="button" class="pc-btn" data-next disabled>下一页</button>
      </div></div>`,
    onMount(root) {
      const pre = root.querySelector('pre'), note = root.querySelector('[role=status]');
      const prev = root.querySelector('[data-prev]'), next = root.querySelector('[data-next]');
      const retry = root.querySelector('[data-retry]');
      const offsets = [0];
      async function load(page) {
        prev.disabled = next.disabled = retry.hidden = true;
        note.textContent = '正在读取源码…';
        try {
          const data = await request(endpoint + '&offset=' + offsets[page]);
          if (!root.isConnected) return;
          const value = String(data.text ?? '');
          pre.textContent = value;
          pre.scrollTo(0,0);
          const first = value ? data.offset+1 : 0;
          note.textContent = '第 ' + first + '–' + (data.offset+value.length) + ' 字符，共 ' + data.total + ' 字符';
          prev.disabled = page===0;
          prev.onclick = ()=>load(page-1);
          if (Number.isSafeInteger(data.next) && data.next>data.offset) {
            offsets[page+1] = data.next;
            next.disabled = false;
            next.onclick = ()=>load(page+1);
          }
        } catch (error) {
          note.textContent = error.message;
          retry.hidden = false;
          retry.onclick = ()=>load(page);
        }
      }
      void load(0);
    },
  });
}

export function detailDialog(modal,request,ref,projectId,initial,observed) {
  modal({title:'解析明细 · ' + title(ref),width:940,
    html:'<div class="rf-sub"><div class="pc-loading">正在读取解析明细…</div></div>',
    onMount(root) {
      const output = root.querySelector('.rf-sub');
      async function load() {
        try {
          const data = await request('detail?id=' + encodeURIComponent(ref.id));
          if (!root.isConnected) return;
          if (data.id!==ref.id) throw new Error('明细与所选素材不匹配。请重新选择。');
          inventory(output,data,projectId,initial,section=>sourceDialog(modal,request,ref,section),observed);
        } catch (error) {
          output.innerHTML = `<p role="alert">${esc(error.message)}</p><button class="pc-btn" type="button">重试</button>`;
          output.querySelector('button').onclick = load;
        }
      }
      void load();
    },
  });
}

export function zoomDialog(modal,projectId,items,index) {
  if (!frameURL(items[index]?.url,projectId)) return;
  modal({title:'查看大图',width:1160,
    html:`<div class="rf-sub"><div class="rf-zoom">
      <div class="rf-bar"><span role="status"></span>
        <button class="pc-btn" data-fit type="button">原始尺寸</button></div>
      <div class="rf-zoom-image" tabindex="0"></div>
      <div class="rf-pills" aria-label="切换画面">${items.length>1 ? items.map(({url,label},i)=>
        `<button type="button" data-index="${i}" ${frameURL(url,projectId)?'':'disabled'}>${esc(label)}</button>`).join(''):''}</div>
      </div></div>`,
    onMount(root) {
      const viewport = root.querySelector('.rf-zoom-image'), fit = root.querySelector('[data-fit]');
      const switches = [...root.querySelectorAll('[data-index]')];
      function display(i) {
        for (const b of switches) b.setAttribute('aria-pressed',String(Number(b.dataset.index)===i));
        root.querySelector('[role=status]').textContent = items[i].label;
        const img = viewport.querySelector('img');
        if (img) {
          img.src = items[i].url;
          img.alt = items[i].label;
        } else viewport.innerHTML = image(items[i].url,items[i].label,projectId);
      }
      for (const b of switches) b.onclick = ()=>display(Number(b.dataset.index));
      fit.onclick = ()=>{
        const actual = viewport.classList.toggle('rf-original');
        fit.textContent = actual ? '适应窗口' : '原始尺寸';
      };
      display(index);
    },
  });
}
