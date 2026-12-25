/**
 * 校验手写 Cocos 场景文件的引用完整性
 *
 * Cocos 场景是「扁平数组 + __id__ 索引引用」结构，手写时最容易索引错位，
 * 运行时表现为 "TypeError: Cannot set properties of null (setting '_sealed')"。
 *
 * 运行：node tools/verify-scene.js [场景路径]
 */
const fs = require('fs');

const path = process.argv[2] || 'assets/scenes/Game.scene';
const d = JSON.parse(fs.readFileSync(path, 'utf8'));

console.log(`数组长度: ${d.length}\n`);
d.forEach((e, i) => {
  const t = e.__type__ || '?';
  const n = e._name || '';
  let extra = '';
  if (e._children) extra += ` children=[${e._children.map((c) => c.__id__)}]`;
  if (e._components) extra += ` comps=[${e._components.map((c) => c.__id__)}]`;
  if (e._globals) extra += ` globals=${e._globals.__id__}`;
  if (e.node && typeof e.node === 'object') extra += ` node=${e.node.__id__}`;
  if (e._parent && typeof e._parent === 'object') extra += ` parent=${e._parent.__id__}`;
  console.log(`${String(i).padStart(3)} ${t.padEnd(28)} ${n.padEnd(14)}${extra}`);
});

const errors = [];

// 1. 所有 __id__ 必须在数组范围内
function walk(o, p) {
  if (o === null || typeof o !== 'object') return;
  if (Array.isArray(o)) {
o.forEach((v, i) => walk(v, `${p}[${i}]`));
    return;
  }
  if ('__id__' in o) {
    const v = o.__id__;
    if (!Number.isInteger(v) || v < 0 || v >= d.length) {
      errors.push(`越界引用 ${p} -> ${v}`);
    }
  }
  for (const k of Object.keys(o)) walk(o[k], `${p}.${k}`);
}
walk(d, 'root');

// 2. 组件的 node 必须反指持有它的节点
d.forEach((e, i) => {
  (e._components || []).forEach((c) => {
    const comp = d[c.__id__];
    if (!comp) return;
    const back = comp.node && typeof comp.node === 'object' ? comp.node.__id__ : null;
    if (back !== i) {
      errors.push(`组件反指错误: node[${i}] 的组件 ${c.__id__} 反指 ${back}`);
    }
  });
});

// 3. 子节点的 _parent 必须反指父节点
d.forEach((e, i) => {
  (e._children || []).forEach((c) => {
    const child = d[c.__id__];
    if (!child) return;
    const back =
      child._parent && typeof child._parent === 'object' ? child._parent.__id__ : null;
    if (back !== i) {
      errors.push(`父子反指错误: node[${i}] 的子节点 ${c.__id__} 反指 ${back}`);
    }
  });
});

// 4. 每个 cc.Node 必须被某个父节点的 _children 引用
const referenced = new Set();
d.forEach((e) => (e._children || []).forEach((c) => referenced.add(c.__id__)));
d.forEach((e, i) => {
  if (e.__type__ !== 'cc.Node') return;
  if (!referenced.has(i)) {
    errors.push(`孤儿节点: [${i}] '${e._name}' 未被任何父节点引用`);
  }
});

// 5. 每个组件必须被某个节点的 _components 引用
const compReferenced = new Set();
d.forEach((e) => (e._components || []).forEach((c) => compReferenced.add(c.__id__)));
d.forEach((e, i) => {
  if (!e.node || typeof e.node !== 'object') return;
  if (!compReferenced.has(i)) {
    errors.push(`游离组件: [${i}] ${e.__type__} 未被任何节点引用`);
  }
});

// 6. Canvas 的 _cameraComponent 必须指向一个 cc.Camera
d.forEach((e, i) => {
  if (e.__type__ !== 'cc.Canvas') return;
  const cam = e._cameraComponent;
  if (!cam || typeof cam !== 'object') {
    errors.push(`Canvas[${i}] 缺少 _cameraComponent`);
    return;
  }
  const target = d[cam.__id__];
  if (!target || target.__type__ !== 'cc.Camera') {
    errors.push(`Canvas[${i}]._cameraComponent -> ${cam.__id__} 不是 cc.Camera`);
  }
});

// 7. 自定义脚本组件必须用「压缩 UUID」引用，而不是 meta 里的原始 UUID
//    原始格式：13c21b71-a55a-41d6-a55e-a8b68a863a7a （36 字符带横线）
//    压缩格式：13c21txpVpB1qVeqLaKhjp6              （23 字符无横线）
//    用错会在运行时报 "Can not find class 'xxx'" 并导致组件被移除
const BASE64_KEYS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, '');
  const head = hex.slice(0, 5);
  const body = hex.slice(5);
  let out = '';
  for (let i = 0; i < body.length; i += 3) {
    const v = parseInt(body.substr(i, 3), 16);
    out += BASE64_KEYS[(v >> 6) & 63] + BASE64_KEYS[v & 63];
  }
  return head + out;
}

d.forEach((e, i) => {
  const t = e.__type__;
  if (typeof t !== 'string') return;
  if (t.length === 36 && t.includes('-')) {
    errors.push(
      `[${i}] 使用了原始 UUID 而非压缩 UUID: ${t}\n` +
        `         应改为: ${compressUuid(t)}`
    );
  }
});

console.log('\n=== 校验结果 ===');
if (errors.length) {
  errors.forEach((x) => console.log('  ERROR ' + x));
  process.exit(1);
}
console.log('  全部通过');
