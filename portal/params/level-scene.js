import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {TransformControls} from 'three/addons/controls/TransformControls.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {disposeModel,parseModel} from './model.js';
import {previewRequest} from './preview-request.js';

// A scene only receives data bindings and project-relative model paths. No
// script or custom view from the workspace is loaded into the browser.
const axes=['x','y','z'];
const modes={translate:'移动',rotate:'旋转',scale:'缩放'};
const property=(mode,axis)=>mode==='translate'?axis:(mode==='rotate'?'rotation':'scale')+axis.toUpperCase();
const number=(v,otherwise=0)=>Number.isFinite(v)?v:otherwise;
const round=v=>Math.round(v*1e5)/1e5;
const setText=(node,value)=>{node.textContent=value;};
function newButton(label,title,click) {
  const button=document.createElement('button');
  button.type='button';button.className='pp-btn';button.title=title;
  setText(button,label);button.onclick=click;
  return button;
}
function createStage(config) {
  const {ctx,props,live}=config;
  const root=document.createElement('section'),actions=document.createElement('div'),status=document.createElement('small');
  root.className='pp-scene-stage';actions.className='pp-scene-toolbar';status.className='pp-scene-status';
  const renderer=new T.WebGLRenderer({antialias:true,alpha:false});
  const surface=renderer.domElement;
  surface.setAttribute('aria-label','三维关卡画布');surface.tabIndex=0;
  root.append(actions,surface,status);
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
  renderer.setClearColor(0x111b2e);
  const world=new T.Scene(),camera=new T.PerspectiveCamera(40,1,.002,1e6);
  const orbit=new OrbitControls(camera,surface);
  const gizmo=new TransformControls(camera,surface);
  gizmo.setSize(.72);
  if (props.step) gizmo.setTranslationSnap(props.step);
  world.add(gizmo.getHelper());
  const extent=['width','height','depth'].map((key,i)=>{
    if (props[key]) return props[key];
    const coords=config.items.map(item=>Math.abs(number(item[axes[i]])));
    return Math.max(4,...coords)*1.2;
  });
  const radius=Math.max(1,...extent);
  const center=new T.Vector3(...extent.map(n=>n*.5));
  const grid=new T.GridHelper(radius,20,0x596fa0,0x2b4161);
  const plane=props.plane??'xz';
  grid.position.copy(center);
  if (plane==='xy') {grid.rotation.x=Math.PI/2;grid.position.z=0;}
  else if (plane==='yz') {grid.rotation.z=-Math.PI/2;grid.position.x=0;}
  else grid.position.y=0;
  const sun=new T.DirectionalLight(0xffeedb,2.2);sun.position.set(3,5,4);
  const axisHelper=new T.AxesHelper(.23*radius);
  world.add(grid,axisHelper,sun,new T.HemisphereLight(0xe2eeff,0x8091ba,2.3));
  const edge=new T.Box3Helper(new T.Box3(),0xc4b5fd);
  world.add(edge);
  const placeholder=new T.BoxGeometry(radius*.087,radius*.087,radius*.087);
  const materials=[0x8b5cf6,0x38bdf8,0x2dd4bf,0xfbbf24,0xf97316].map(color=>new T.MeshStandardMaterial({color}));
  const actors=config.items.map((item,i)=>{
    const root=new T.Group();
    root.add(new T.Mesh(placeholder,materials[i%materials.length]));
    root.userData.index=i;
    world.add(root);
    return root;
  });
  const abort=new AbortController(),originals=[],buttons={};
  let current=config,mode='translate',drag=false,started,raf,destroyed=false,loading=0,shown=0;
  const render=()=>{
    if (destroyed||raf) return;
    raf=requestAnimationFrame(()=>{
      raf=0;
      if (!surface.isConnected||!surface.clientWidth||!surface.clientHeight) return;
      const selected=actors[current.selected];
      edge.visible=!!selected;
      if (selected) edge.box.setFromObject(selected);
      renderer.render(world,camera);
    });
  };
  function resize() {
    const w=surface.clientWidth,h=surface.clientHeight;
    if(!w||!h)return;
    camera.aspect=w/h;camera.updateProjectionMatrix();
    renderer.setSize(w,h,false);render();
  }
  const observer=new ResizeObserver(resize);observer.observe(surface);
  function fit(direction) {
    const bounds=new T.Box3(new T.Vector3(),new T.Vector3(...extent));
    for(const actor of actors) bounds.expandByObject(actor);
    const span=bounds.getSize(new T.Vector3()).length()||1;
    bounds.getCenter(orbit.target);
    camera.position.copy(direction.clone().normalize().multiplyScalar(1.38*span*Math.max(1,1/camera.aspect))).add(orbit.target);
    camera.near=Math.max(.001,span/10000);camera.far=Math.max(500,span*100);
    camera.updateProjectionMatrix();orbit.minDistance=span/200;orbit.maxDistance=span*20;
    orbit.update();render();
  }
  const view=()=>fit(new T.Vector3(1,.77,1.35));
  function updateMode(value) {
    mode=value;
    const active=actors[current.selected];
    const writable=axis=>!!current.writable[property(mode,axis)];
    gizmo.detach();
    for (const [k,b] of Object.entries(buttons)) {
      b.disabled=!active||!axes.some(axis=>current.writable[property(k,axis)]);
      b.setAttribute('aria-pressed',String(k===mode));
    }
    if(active && axes.some(writable)) {
      gizmo.setMode(mode);
      gizmo.showX=writable('x');gizmo.showY=writable('y');gizmo.showZ=writable('z');
      gizmo.attach(active);
    }
    render();
  }
  for(const [key,label] of Object.entries(modes)) {
    const b=newButton(label,label+'选中对象',()=>updateMode(key));b.dataset.mode=key;
    buttons[key]=b;actions.append(b);
  }
  actions.append(newButton(plane.toUpperCase(),'正对编辑平面',()=>fit(new T.Vector3(...({
    xy:[0,0,1],xz:[0,1,.0001],yz:[1,0,0],
  })[plane]))),newButton('全景','重新适配',view));
  orbit.addEventListener('change',render);
  gizmo.addEventListener('change',render);
  gizmo.addEventListener('dragging-changed',e=>{orbit.enabled=!e.value;if(e.value)drag=true;});
  function transform() {
    const actor=actors[current.selected],prev=current.items[current.selected];
    if (!actor||!prev) return {};
    const result={};
    for(const a of axes) {
      const key=property(mode,a);
      if(!current.writable[key]) continue;
      const val=round(mode==='translate'?actor.position[a]:mode==='rotate'?T.MathUtils.radToDeg(actor.rotation[a]):actor.scale[a]);
      if(val!==round(number(prev[key],mode==='scale'?1:0))) result[key]=val;
    }
    return result;
  }
  gizmo.addEventListener('objectChange',()=>{
    const values=transform();
    for (const input of current.host.closest('.pp-level-3d').querySelectorAll('[data-coordinate]')) {
      const k=input.dataset.coordinate;
      input.value=values[k]??current.items[current.selected]?.[k]??0;
    }
  });
  gizmo.addEventListener('mouseUp',()=>{
    const values=transform();
    if(Object.keys(values).length)queueMicrotask(()=>{if(!destroyed&&live())current.change(values);});
  });
  const picker=new T.Raycaster(),pointer=new T.Vector2();
  surface.addEventListener('pointerdown',e=>{
    started={x:e.clientX,y:e.clientY};drag=gizmo.dragging;
  },{capture:true});
  surface.addEventListener('pointerup',e=>{
    if(!started||drag||e.button!==0||Math.hypot(started.x-e.clientX,started.y-e.clientY)>5)return;
    const r=surface.getBoundingClientRect();
    pointer.set((e.clientX-r.x)*2/r.width-1,1-(e.clientY-r.y)*2/r.height);
    picker.setFromCamera(pointer,camera);
    let target=picker.intersectObjects(actors,true)[0]?.object;
    while(target&&target.parent!==world)target=target.parent;
    if (target && current.selected!==target.userData.index) current.select(target.userData.index);
  });
  function describe() {
    const name=current.items[current.selected]?.label;
    const assets=shown?' · 已读取 '+shown+' 个模型':'';
    const substitute=actors.length-shown;
    setText(status,(name?'已选 '+name+' · ':'')+actors.length+' 个对象'+assets+
      (loading?' · 模型加载中':substitute?' · '+substitute+' 个对象以方块表示':'')+' · 拖动空处旋转视角，滚轮缩放');
  }

  async function prepare() {
    const files=[...new Set(current.items.map(x=>x.asset).filter(f=>typeof f==='string' && /\.(glb|gltf|fbx|obj)$/i.test(f)))].slice(0,12);
    loading=files.length;describe();
    let bytes=0,vertices=0;
    for (const path of files) {
      if (destroyed||!live())return;
      const task=previewRequest(ctx);
      abort.signal.addEventListener('abort',task.cancel,{once:true});
      try {
        const meta=await task.prepare(path);
        if(destroyed||!live())return;
        bytes+=meta.packedSize;
        if(bytes>32*1024*1024) break;
        const data=await task.read({meta});
        if (destroyed||!live())return;
        const model=await parseModel(data,meta.packed?'glb':meta.format,renderer,abort.signal,ctx.api('params/model/transcoder'));
        if(destroyed||!live()) {disposeModel(model.root);return;}
        originals.push(model.root);
        let count=0;
        model.root.traverse(node=>{count+=node.geometry?.attributes.position?.count||0;});
        for(let i=0;i<actors.length;i++) if(current.items[i].asset===path) {
          vertices+=count;
          if(!count || vertices>1000000) break;
          const item=clone(model.root);
          actors[i].clear();actors[i].add(item);shown++;
        }
      } catch (e) {
        if (destroyed||!live()) return;
        status.title='部分模型无法载入 · '+e.message;
      } finally {
        abort.signal.removeEventListener('abort',task.cancel);
        task.finish();
        loading--;if(!destroyed){describe();render();}
      }
    }
    loading=0;describe();
    if (shown) view();
  }
  function attach(next) {
    current=next;
    current.host.replaceChildren(root);
    actors.forEach((actor,i)=>{
      const item=current.items[i];
      actor.position.set(...axes.map(k=>number(item[k])));
      actor.rotation.set(...axes.map(k=>T.MathUtils.degToRad(number(item[property('rotate',k)]))));
      actor.scale.set(...axes.map(k=>number(item[property('scale',k)],1)));
    });
    resize();updateMode(mode);describe();render();
  }
  function destroy() {
    destroyed=true;cancelAnimationFrame(raf);observer.disconnect();abort.abort();
    gizmo.detach();gizmo.dispose();orbit.dispose();
    for(const actor of actors) actor.traverse(node=>node.skeleton?.dispose());
    for(const original of originals)disposeModel(original);
    for(const item of [axisHelper,grid,edge]) {item.geometry?.dispose();item.material?.dispose();}
    placeholder.dispose();materials.forEach(m=>m.dispose());
    renderer.dispose();renderer.forceContextLoss();root.remove();
  }
  attach(config);view();prepare();
  return {attach,destroy,key:config.key};
}

export function mountScenes(configs,stages) {
  const active=new Set(configs.map(item=>item.id));
  for(const [id,stage] of stages) if(!active.has(id)) {stage.destroy();stages.delete(id);}
  for (const config of configs) {
    try {
      const old=stages.get(config.id);
      if(old?.key===config.key) {old.attach(config);continue;}
      if(old) {old.destroy();stages.delete(config.id);}
      if(config.items.length>300) throw Error('单个三维场景最多预览 300 个对象。');
      if(stages.size>=3) throw Error('当前页最多同时显示 3 个三维场景。');
      stages.set(config.id,createStage(config));
    } catch(e) {
      setText(config.host,'无法显示三维场景。'+e.message+' 可使用下方数值控件。');
    }
  }
}
