import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import {editor,esc,opt,download,size,chooseMedia,toBase64} from './ui.js';
import {previewRequest} from './preview-request.js';

const limit=64*1024*1024;
const defaults=()=>({color:null,scale:1,yaw:0,pitch:0,exposure:1,wireframe:false,grid:true,spin:false,clip:'',speed:1,angle:0,frame:0,bones:false});
const radians=n=>n*Math.PI/180;
const formats=['glb','gltf','obj','fbx'];

export function disposeModel(root) {
  const images=new Set(),textures=new Set(),materials=new Set();
  root?.traverse(node=>{
    node.geometry?.dispose();
    for (const m of [node.material].flat().filter(Boolean)) materials.add(m);
    if (node.skeleton) node.skeleton.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {images.add(texture.image);texture.dispose();}
  for (const image of images) image?.close?.();
}

const localLib='/vendor/three/examples/jsm/libs/';
function allowLocalResource(url) {
  if (/^data:(?:image\/(?:png|jpeg|webp|gif|avif|ktx2)|application\/(?:octet-stream|gltf-buffer|gltf\+json))?[;,]/i.test(url)
    || url.startsWith('blob:')) return url;
  throw Error('该模型引用了外部文件。请将模型与依赖资源一并导入工程，或选择内嵌资源的 GLB。');
}
function inspectGltf(bytes) {
  const view=new DataView(bytes);
  const binary=view.byteLength>=20 && view.getUint32(0,true)===0x46546c67;
  const length=binary?view.getUint32(12,true):view.byteLength;
  if (!length || length>view.byteLength-(binary?20:0)) throw Error('模型描述区长度无效。');
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,binary?20:0,length)));
  const features=new Set([...(doc.extensionsRequired??[]),...(doc.extensionsUsed??[])]);
  // Locally opened GLBs and published files do not pass through the project
  // packer. Check declared sizes before asking WebGL to allocate buffers.
  let vertices=0,allocations=0;
  for (const mesh of doc.meshes??[]) for (const p of mesh.primitives??[]) {
    const count=doc.accessors?.[p.attributes?.POSITION]?.count;
    if (!Number.isSafeInteger(count)||count<1 || (vertices+=count)>8e6) throw Error('顶点信息无效或超过 800 万个。');
  }
  for (const view of doc.bufferViews??[]) {
    if (!Number.isSafeInteger(view.byteLength)||view.byteLength<0 || (allocations+=view.byteLength)>256*1024*1024) {
      throw Error('模型声明的缓冲区过大或长度无效。');
    }
  }
  if (doc.images?.length>512) throw Error('模型贴图数量超过 512。');
  return features;
}
// A decoder can finish reading its library after the view is gone. Gate worker
// creation on the same lifetime as the file request, and release even a late
// parse result. The loaders only receive known local library paths.
async function codec(url,signal,kind) {
  const response=await fetch(url,{signal,redirect:'error'});
  if (!response.ok) throw Error('本机解码文件读取失败 ('+response.status+')。请重新预览。');
  const value=await response[kind]();
  signal.throwIfAborted();
  return value;
}
export async function parseModel(bytes,format,renderer,parent,transcoder) {
  parent.throwIfAborted();
  if (format==='obj') return {root:new OBJLoader().parse(new TextDecoder().decode(bytes)),animations:[]};
  const manager=new T.LoadingManager(),urls=new Set();
  const lifetime=new AbortController(),{signal}=lifetime;
  const abort=()=>lifetime.abort(parent.reason);
  parent.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>lifetime.abort(Error('模型解析超时，请检查依赖文件、压缩格式和模型大小。')),30000);
  let draco,ktx2,loadError,stop,closed=false;
  const failure=error=>{loadError??=error instanceof Error ? error:Error('模型依赖文件读取失败，请检查贴图和资源格式。');};
  function guardWorker(worker,name) {
    if (signal.aborted||closed) {
      worker.terminate();
      throw signal.reason||Error('预览已关闭。');
    }
    const stopWorker=event=>{
      event.preventDefault();
      lifetime.abort(Error(name+' 解码器停止响应，请重试。'));
    };
    worker.onerror=worker.onmessageerror=stopWorker;
    return worker;
  }
  function resolve(url) {
    const value=allowLocalResource(url);
    if (value.startsWith('blob:')) {
      if(closed)URL.revokeObjectURL(value);
      else urls.add(value);
    }
    signal.throwIfAborted();
    return value;
  }
  manager.setURLModifier(resolve);manager.onError=failure;
  async function load() {
    if (format==='fbx') {
      let loaded,started=false;
      const finish=new Promise(resolve=>{loaded=resolve;});
      manager.onStart=()=>{started=true;};
      manager.onLoad=loaded;
      const root=new FBXLoader(manager).parse(bytes,'');
      if (started) await finish;
      return {root,animations:root.animations};
    }
    const loader=new GLTFLoader(manager);
    const features=inspectGltf(bytes);
    if (features.has('EXT_meshopt_compression')) {
      const {MeshoptDecoder}=await import('three/addons/libs/meshopt_decoder.module.js');
      await MeshoptDecoder.ready;
      signal.throwIfAborted();
      loader.setMeshoptDecoder(MeshoptDecoder);
    }
    if (features.has('KHR_draco_mesh_compression')) {
      const {DRACOLoader}=await import('three/addons/loaders/DRACOLoader.js');
      signal.throwIfAborted();
      class ModelDraco extends DRACOLoader {
        _loadLibrary(file,type) {
          if(!['draco_decoder.js','draco_decoder.wasm','draco_wasm_wrapper.js'].includes(file)) throw Error('未知的 Draco 依赖。');
          return codec(localLib+'draco/gltf/'+file,signal,type==='text'?'text':'arrayBuffer');
        }
        _getWorker(id,cost) {
          if (closed||signal.aborted) return Promise.reject(signal.reason||Error('预览已关闭。'));
          return super._getWorker(id,cost).then(worker=>guardWorker(worker,'Draco'));
        }
      }
      draco=new ModelDraco().setWorkerLimit(1);
      // Three's preload() does not return the Promise. Awaiting it here keeps
      // failures observable even if parsing is cancelled before the first mesh.
      await draco._initDecoder();
      if(closed||signal.aborted) {draco.dispose();signal.throwIfAborted();}
      loader.setDRACOLoader(draco);
    }
    if (features.has('KHR_texture_basisu')) {
      const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');
      signal.throwIfAborted();
      const ktxManager=new T.LoadingManager(),libs=new Map();
      ktxManager.setURLModifier(url=>libs.get(url)??resolve(url));
      ktxManager.onError=failure;
      let pixels=0;
      class LocalTextureLoader extends KTX2Loader {
        async init() {
          if (!this.local) this.local=(async()=>{
            const prefix=localLib+'basis/';
            const [js,wasm]=await Promise.all([
              codec(transcoder,signal,'blob'),codec(prefix+'basis_transcoder.wasm',signal,'blob'),
            ]);
            signal.throwIfAborted();
            for(const [file,body] of [['basis_transcoder.js',js],['basis_transcoder.wasm',wasm]]) {
              const src=URL.createObjectURL(body);
              libs.set(prefix+file,src);urls.add(src);
            }
            // Three increments its active count on init, even on failure.
            // Only dispose after init settles so it cannot create a late URL.
            try {
              await super.init();
              const create=this.workerPool.workerCreator;
              this.workerPool.setWorkerCreator(()=>{
                signal.throwIfAborted();
                return guardWorker(create(),'Basis');
              });
            } finally {
              this.started=!!this.transcoderPending;
              if(closed)this.dispose();
            }
          })();
          await this.local;
          signal.throwIfAborted();
          return this;
        }
        dispose() {
          if(!this.started)return;
          this.started=false;
          super.dispose();
        }
        parse(buffer,success,error) {
          const view=new DataView(buffer);
          const value=offset=>view.byteLength>=80?view.getUint32(offset,true):0;
          const w=value(20),h=value(24);
          pixels+=w*h*Math.max(1,value(28))*Math.max(1,value(32))*Math.max(1,value(36));
          const fail=e=>{failure(e);error(e);};
          if (!w||!h||w>8192||h>8192||pixels>32*1024*1024) {
            return fail(new Error('KTX2 贴图尺寸无效或超出预览限制。'));
          }
          return super.parse(buffer,success,fail);
        }
      }
      ktx2=new LocalTextureLoader(ktxManager).setTranscoderPath(localLib+'basis/').setWorkerLimit(1).detectSupport(renderer);
      loader.setKTX2Loader(ktx2);
    }
    signal.throwIfAborted();
    const data=await loader.parseAsync(bytes,'');
    const root=data.scene??data.scenes[0];
    if (!root) throw Error('模型中没有可预览的场景。');
    return {root,animations:data.animations};
  }
  try {
    const stopped=new Promise((_,reject)=>{
      stop=()=>reject(signal.reason);
      signal.addEventListener('abort',stop,{once:true});
    });
    const pending=load().then(model=>{
      if(closed||signal.aborted||loadError) {
        disposeModel(model.root);
        throw signal.reason||loadError||Error('预览已关闭。');
      }
      return model;
    });
    return await Promise.race([pending,stopped]);
  } finally {
    closed=true;
    clearTimeout(timer);
    parent.removeEventListener('abort',abort);
    signal.removeEventListener('abort',stop);
    lifetime.abort();
    draco?.dispose();
    ktx2?.dispose();
    for(const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }
}

function stage(host,model,appearance,renderer,onFrame,onError) {
  const {root,animations}=model;
  if(renderer.getContext().isContextLost())throw Error('WebGL 上下文已丢失，请重新预览。');
  const bounds=new T.Box3().setFromObject(root);
  const center=bounds.getCenter(new T.Vector3()), radius=bounds.getBoundingSphere(new T.Sphere()).radius;
  if (bounds.isEmpty() || !Number.isFinite(radius) || radius===0) throw Error('模型没有可显示的几何体，或尺寸无效。');
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(38,1,.01,1000);
  const frame=new T.Group(), pivot=new T.Group(), item=new T.Group();
  item.add(root);item.position.copy(center).multiplyScalar(-1/radius);item.scale.setScalar(1/radius);
  pivot.add(item);frame.add(pivot);scene.add(frame);
  const grid=new T.GridHelper(8,24,0x576780,0x35455d);
  grid.position.y=(bounds.min.y-center.y)/radius;scene.add(grid);
  const key=new T.DirectionalLight(0xfff8ef,2.5);key.position.set(3,5,4);
  const edge=new T.DirectionalLight(0xb0ccff,2);edge.position.set(-4,2,-3);
  const ambient=new T.HemisphereLight(0xffffff,0xb3bfde,1.9);
  scene.add(key,edge,ambient);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;controls.minDistance=.2;controls.maxDistance=55;
  let dirty=true;
  controls.addEventListener('change',()=>{dirty=true;});
  const colors=new Map(),wire=new Map(), joints=[];
  let triangles=0,vertices=0,meshes=0,bones=0,skinned=0;
  root.traverse(node=>{
    if (node.isBone) bones++;
    if (node.isSkinnedMesh) skinned++;
    if (node!==root && (node.isGroup || node.isBone || node.isMesh)) joints.push({object:node,name:node.name||node.type,rotation:node.rotation.clone()});
    if (!node.geometry) return;
    meshes++;
    const count=node.geometry.attributes.position?.count??0;
    vertices+=count;
    if (node.isMesh) triangles+=Math.floor((node.geometry.index?.count??count)/3);
    for (const m of [node.material].flat().filter(Boolean)) {
      if (m.color) colors.set(m,m.color.clone());
      if ('wireframe' in m) wire.set(m,m.wireframe);
    }
  });
  const skeleton=bones?new T.SkeletonHelper(root):null;
  if (skeleton) scene.add(skeleton);
  const mixer=new T.AnimationMixer(root);
  let clip='',action=null,hinge;
  const fit=(dir=new T.Vector3(2,.9,3.5))=>{
    controls.target.set(0,0,0);
    const dist=3.35*Math.max(1,1/camera.aspect);
    camera.position.copy(dir.normalize().multiplyScalar(dist));
    controls.update();
  };
  host.replaceChildren(renderer.domElement);
  const resize=()=>{
    const w=host.clientWidth,h=host.clientHeight;
    if (w>0 && h>0) {camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);dirty=true;}
  };
  const observer=new ResizeObserver(resize);
  observer.observe(host);resize();fit();
  function apply(a,seek=false) {
    dirty=true;
    appearance=a;
    if (skeleton) skeleton.visible=!!a.bones;
    grid.visible=a.grid;grid.position.y=(bounds.min.y-center.y)*a.scale/radius;
    renderer.toneMappingExposure=a.exposure;
    pivot.rotation.set(radians(a.pitch),radians(a.yaw),0);pivot.scale.setScalar(a.scale);
    controls.autoRotate=a.spin;
    for (const [mat,original] of colors) a.color?mat.color.set(a.color):mat.color.copy(original);
    for (const [mat,original] of wire) mat.wireframe=a.wireframe||original;
    if (hinge) hinge.object.rotation.copy(hinge.rotation);
    hinge=joints[a.hinge];
    if (hinge) hinge.object.rotation.x=hinge.rotation.x+radians(a.angle??0);
    if (a.clip!==clip) {
      clip=a.clip;action?.stop();
      action=clip!=='' && animations[Number(clip)] ? mixer.clipAction(animations[Number(clip)]).reset().play():null;
    }
    if (action) {
      action.timeScale=a.speed;
      if (seek) {
        action.time=Math.min(.9999999,(a.frame??0)/100)*action.getClip().duration;
        mixer.update(0);
      }
    }
  }
  apply(appearance,true);
  let previous=0,raf,disposed=false;
  const lost=()=>{if(!disposed)onError(Error('WebGL 上下文已丢失，请重新预览。'));};
  renderer.domElement.addEventListener('webglcontextlost',lost);
  function frameTick(now) {
    const delta=Math.min(.1,(now-previous)/1000);previous=now;
    if (!document.hidden && host.clientWidth && host.clientHeight) {
      mixer.update(delta);
      if (action?.timeScale>0 && action.getClip().duration) {
        const frame=Math.round(100*action.time/action.getClip().duration);
        if (appearance.frame!==frame) {
          appearance.frame=frame;onFrame(frame);
        }
      }
      controls.update(delta);
      if (dirty || action?.timeScale>0) {renderer.render(scene,camera);dirty=false;}
    }
  }
  function render(now) {
    if (disposed) return;
    try {frameTick(now);}
    catch(error) {onError(error);return;}
    if (!disposed)raf=requestAnimationFrame(render);
  }
  raf=requestAnimationFrame(render);
  return {
    apply,fit,stats:{triangles,vertices,meshes,bones,skinned},joints,animations,
    view(name){fit(name==='front'?new T.Vector3(0,0,1):name==='top'?new T.Vector3(0,1,.001):undefined);},
    async capture() {
      renderer.render(scene,camera);
      const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve,'image/png'));
      if (!blob) throw Error('当前画面未能导出。');
      return blob;
    },
    async exportGlb() {
      const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js');
      return new GLTFExporter().parseAsync(root,{binary:true,animations});
    },
    destroy(){
      if(disposed)return;
      disposed=true;
      renderer.domElement.removeEventListener('webglcontextlost',lost);
      cancelAnimationFrame(raf);observer.disconnect();mixer.stopAllAction();mixer.uncacheRoot(root);
      controls.dispose();skeleton?.dispose();disposeModel(root);grid.geometry.dispose();grid.material.dispose();
      renderer.dispose();
      if(!renderer.getContext().isContextLost())renderer.forceContextLoss();
      renderer.domElement.remove();
    }
  };
}

export function mount(el,ctx,detail={}) {
  const ui=editor(el,ctx),{button,icon}=ui;
  const embedded=!!detail.embedded;
  let source=detail.path??'', external=detail.src, file=detail.blob, stageView, appearance=defaults();
  let meta,models=[],downloadBytes,sequence=0,pending=null,revision='';
  const inline=()=>!!(file||external);
  const title=()=>source.split('/').at(-1)||'3D 模型预览';
  const name=()=>title().replace(/\.[^.]*$/,'');
  function clean() {
    pending?.cancel();pending=null;
    stageView?.destroy();stageView=null;downloadBytes=null;meta=null;
  }
  function cancel() {
    if (!pending) return;
    sequence++;clean();
    el.querySelector('.pp-canvas').innerHTML=`<div class="pp-empty" role="status">
      ${icon('circle-stop',24)}<p>本次模型预览已取消。</p>
      ${button('refresh','refresh-cw','重新预览',{label:'重新预览'})}</div>`;
    el.querySelector('.pp-canvas [data-act=refresh]').focus({preventScroll:true});
  }
  function setRange(key,value) {
    const control=el.querySelector('[data-tune="'+key+'"]');
    if (control) {control.value=value;control.nextElementSibling.textContent=value;}
  }
  function controls() {
    if (!stageView) return;
    const a=appearance;
    const slider=(key,label,min,max,step=1)=>`<label class="pp-range"><span>${label}</span><input type="range" min="${min}" max="${max}"
      step="${step}" data-tune="${key}" value="${a[key]}" aria-label="${label}"><output>${a[key]}</output></label>`;
    const toggle=(key,title)=>`<label><input type="checkbox" data-tune="${key}" ${a[key]?'checked':''}>${title}</label>`;
    el.querySelector('.pp-model-controls').innerHTML=`
      <div class="pp-line pp-model-toolbar">${button('home','focus','重置视角')}
      ${button('front','box','正面',{label:'正面'})}${button('top','arrow-down','顶面',{label:'顶面'})}
      ${toggle('spin','旋转')}${toggle('wireframe','线框')}${toggle('grid','网格')}</div>
      <details ${embedded?'':'open'}><summary>${icon('sliders-horizontal')}模型预览参数</summary>
        <div class="pp-tuning">
          <div class="pp-line"><label>主体颜色<input aria-label="主体颜色" type="color" data-tune="color" value="${esc(a.color||'#ffffff')}"></label>
          ${button('reset-color','rotate-ccw','恢复原始材质颜色')}${button('reset','rotate-ccw','重置参数',{label:'重置参数'})}</div>
          ${slider('scale','缩放',.05,5,.05)}${slider('yaw','水平旋转',-180,180)}${slider('pitch','垂直旋转',-180,180)}
          ${slider('exposure','曝光',.1,3,.1)}
          ${stageView.animations.length?`<label>动画<select data-tune="clip">${opt('','停止',a.clip)}${stageView.animations.map((clip,i)=>
            opt(String(i),clip.name||'动画 '+(i+1),a.clip)).join('')}</select></label>${slider('speed','速度',0,3,.1)}
            ${slider('frame','进度 %',0,100)}<small>拖动进度暂停，调高速度继续播放。</small>`:''}
          ${stageView.stats.bones?`<div class="pp-line">${toggle('bones','显示骨骼')}<small>${stageView.stats.bones} 根骨骼 · ${stageView.stats.skinned} 个蒙皮网格</small></div>`:''}
          ${stageView.joints.length?`<label>旋转部件<select data-tune="hinge">${opt('','请选择节点',a.hinge??'')}
           ${stageView.joints.map((part,i)=>opt(i,(i+1)+' · '+part.name,a.hinge)).join('')}</select></label>${slider('angle','开合角度',-180,180)}`:''}
        </div>
        ${!inline()?`<div class="pp-versions"><select aria-label="选择预览版本" data-version>${opt('','临时预览',revision)}
          ${meta.versions.map(v=>opt(v.id,new Date(v.created).toLocaleString(),revision)).join('')}</select>
          ${button('save','save','保存为预览版本',{label:'保存预览版本'})}</div>`:''}
        <small>以上调整只影响模型预览，不会自动修改游戏参数。</small></details>
      <details><summary>${icon('info')}文件信息与检查</summary>
        <p>${esc(source)} · ${size(meta.size)}</p>
        <p>${stageView.stats.meshes} 个网格　${stageView.stats.vertices.toLocaleString()} 个顶点　${stageView.stats.triangles.toLocaleString()} 个三角形</p>
        <p>${stageView.animations.length} 个动画 · 本机 WebGL 已渲染。未验证渠道预算和游戏接入。</p>
        ${meta.sourceFiles?.map(item=>'<small>'+esc(item.path)+' · '+esc(item.contentHash.slice(0,12))+'</small>').join('')||''}
      </details>`;
  }
  function draw() {
    const restoreFocus=el.contains(document.activeElement);
    el.innerHTML=`<header class="pp-head"><div class="pp-line"><h2>${icon('box',16)}${embedded?esc(title()):'3D 模型预览'}</h2>
      <div class="pp-tools">${!embedded?button('library','boxes','从素材库选择模型')+button('generate','sparkles','生成模型')+button('open','folder-open','打开本地模型')+button('refresh','refresh-cw','重新准备'):''}
      ${button('shot','camera','保存当前视角',{disabled:true})}${button('full','maximize','全屏预览')}</div></div>
      ${!embedded && models.length?`<select class="pp-model-pick" aria-label="工程模型" data-model>
        ${inline()?opt(source,title(),source):''}${models.map(o=>opt(o.path,o.path,source)).join('')}</select>`:''}</header>
      <div class="pp-notice" role="status" hidden></div>
      <div class="pp-canvas"><div class="pp-empty" role="status">
        <span data-phase>正在准备模型…</span>${button('cancel','circle-stop','取消模型预览',{label:'取消预览'})}
      </div></div>
      <div class="pp-model-controls"></div><footer class="pp-footer"></footer>`;
    if(restoreFocus)el.querySelector('[data-act=cancel]').focus({preventScroll:true});
  }
  async function load(refresh=false) {
    if (!ui.live()) return;
    const current=++sequence;
    clean();appearance=defaults();revision='';
    const task=previewRequest(ctx);
    pending=task;
    const live=()=>current===sequence && !task.signal.aborted && ui.live();
    const phase=msg=>{
      if(!live())return;
      const node=el.querySelector('[data-phase]');
      if (node)node.textContent=msg;
    };
    const failed=error=>{
      if(!live())return;
      if (!meta?.packed) downloadBytes=null;
      stageView?.destroy();stageView=null;
      el.querySelector('[data-act="shot"]').disabled=true;
      el.querySelector('.pp-notice').hidden=true;
      el.querySelector('.pp-model-controls').replaceChildren();
      el.querySelector('.pp-footer').replaceChildren();
      el.querySelector('.pp-canvas').innerHTML=`<div class="pp-empty">${icon('circle-alert',24)}<p role="alert">无法加载 3D 模型</p>
        <small>${esc(error.message)}</small>${button('refresh','refresh-cw','重试',{label:'重试'})}
        ${downloadBytes&&meta?.packed?button('download','download','下载 GLB',{label:'下载 GLB'}):''}</div>`;
    };
    draw();
    try {
      if (refresh || !source&&!inline()) {
        phase('正在获取工程模型列表…');
        const list=await task.list();
        if (!live()) return;
        models=list.models;
        if (!source || !inline()&&!models.some(m=>m.path===source)) source=models[0]?.path??'';
        draw();
      }
      if (!source && !inline()) {
        el.querySelector('.pp-canvas').innerHTML=`<div class="pp-empty">${icon('box',30)}<p>当前工程没有可预览的模型。</p>
          <small>支持 GLB、GLTF、OBJ、FBX，可拖放单个文件。</small>
          ${button('open','folder-open','打开本地模型',{primary:true,label:'打开本地模型'})}
          ${button('files','folder','导入工程',{label:'工程文件'})}</div>`;
        return;
      }
      let format=source.split('.').at(-1).toLowerCase();
      if (!formats.includes(format)) throw Error('请选择 GLB、GLTF、OBJ 或 FBX 模型。');
      if (!inline()) {
        phase('正在检查模型与依赖…');
        const details=await task.prepare(source);
        if (!live()) return;
        meta=details;
        if (meta.packed) format='glb';
      }
      phase('正在读取模型文件…');
      const data=await task.read({file,url:external,meta},(bytes,total)=>{
        phase('正在读取模型文件 · '+size(bytes)+(total?' / '+size(total):''));
      });
      if (!live()) return;
      if (data.byteLength>limit || !data.byteLength) throw Error('请选择不超过 64 MB 的非空文件。');
      if (inline()) meta={size:data.byteLength,format,versions:[],warnings:[]};
      downloadBytes=data;
      phase('正在解码 '+format.toUpperCase()+' 模型…');
      const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
      let model,mounted=false,disposed=false;
      const release=()=>{
        if(disposed)return;
        disposed=true;renderer.dispose();renderer.forceContextLoss();
      };
      task.signal.addEventListener('abort',release,{once:true});
      try {
        model=await parseModel(data,format,renderer,task.signal,ctx.api('params/model/transcoder'));
        if (!live()) return;
        const wasFocused=el.querySelector('[data-act=cancel]')===document.activeElement;
        stageView=stage(el.querySelector('.pp-canvas'),model,appearance,renderer,value=>{if(live())setRange('frame',value);},failed);
        mounted=true;
        if(wasFocused)el.querySelector('[data-model]')?.focus({preventScroll:true});
      } finally {
        task.signal.removeEventListener('abort',release);
        if (!mounted) {disposeModel(model?.root);release();}
      }
      el.querySelector('[data-act="shot"]').disabled=false;
      controls();
      el.querySelector('.pp-footer').innerHTML=`<small>${size(meta.packedSize||meta.size)}</small>
        ${button('download','download','下载 GLB',{label:'下载 GLB'})}
        ${!embedded?button('adopt','plus','将打包模型保存到工程资源',{label:'保存到工程',primary:true}):''}`;
      if (meta.warnings.length) ui.notice(meta.warnings.join('\n'));
    } catch (e) {
      failed(e);
    } finally {
      task.finish();if (pending===task) pending=null;
    }
  }
  function useFile(blob) {if(!ui.live()||el.inert)return;file=blob;source=file.name;external=null;load();}
  const glbData=()=>meta.packed||meta.format==='glb'?downloadBytes:stageView.exportGlb();
  el.ondragover=e=>{if (!embedded) e.preventDefault();};
  el.ondrop=e=>{if (!embedded) {e.preventDefault();const blob=e.dataTransfer.files[0];if(blob&&!el.inert)useFile(blob);}};
  el.onkeydown=e=>{if(e.key==='Escape'&&pending&&!e.isComposing){e.preventDefault();cancel();}};
  el.oninput=e=>{
    const target=e.target,k=target.dataset.tune;
    if (!k||!stageView) return;
    if (k==='hinge' && !target.value) delete appearance.hinge;
    else appearance[k]=target.type==='checkbox'?target.checked:target.type==='range'||k==='hinge'?Number(target.value):target.value;
    if (target.type==='range') target.nextElementSibling.textContent=target.value;
    if (k==='clip') {
      appearance.frame=0;setRange('frame',0);
      if (!appearance.speed) {appearance.speed=1;setRange('speed',1);}
    }
    if (k==='frame') {
      if (appearance.clip==='') {
        appearance.clip='0';el.querySelector('[data-tune=clip]').value='0';
      }
      appearance.speed=0;setRange('speed',0);
    }
    revision='';
    const select=el.querySelector('[data-version]');if (select) select.value='';
    stageView.apply(appearance,k==='frame'||k==='clip');
  };
  el.onchange=e=>{
    if (e.target.hasAttribute('data-model')) {source=e.target.value;file=null;external=null;load();}
    if (e.target.hasAttribute('data-version')) {
      revision=e.target.value;
      const selected=meta.versions.find(v=>v.id===revision);
      appearance=selected?{...defaults(),...selected.appearance}:defaults();
      stageView.apply(appearance,true);controls();
    }
  };
  el.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    if (action==='cancel') return cancel();
    if (action==='refresh') return load(!embedded);
    if (action==='library'||action==='generate') return ui.perform(async()=>{
      const selected=await chooseMedia(ctx,'model',action==='generate');
      if (selected && ui.live()) {file=selected;source=selected.name;external=null;load();}
    });
    if (action==='files') return ctx.open('files');
    if (action==='open') {
      const picker=document.createElement('input');picker.type='file';picker.accept='.glb,.gltf,.obj,.fbx';
      const current=sequence;
      picker.onchange=()=>{if (picker.files[0]&&current===sequence) useFile(picker.files[0]);};picker.click();return;
    }
    if (action==='full') {
      const toggle=document.fullscreenElement===el?document.exitFullscreen():el.requestFullscreen();
      toggle.catch(e=>ui.notice(e.message,'error'));return;
    }
    if (['top','front','home'].includes(action)) return stageView.view(action);
    if (['reset','reset-color'].includes(action)) {
      if (action==='reset') appearance=defaults();else appearance.color=null;
      revision='';stageView.apply(appearance);controls();return;
    }
    ui.perform(async()=>{
      if (action==='shot') return download(name()+'.png',await stageView.capture());
      if (action==='download') {
        return download(name()+'.glb',await glbData(),'model/gltf-binary');
      }
      if (action==='save') {
        const next=await ui.request('model/version',{path:source,packedHash:meta.packedHash,appearance});
        if (!ui.live()) return;
        meta.versions.unshift(next);revision=next.id;controls();ui.notice('预览版本已保存。','success');
      }
      if (action==='adopt') {
        const local=inline()||!meta.packed;
        const safe=name().replace(/[^\p{L}\p{N}._ ()-]/gu,'_').replace(/^[. ()]+/,'').slice(0,76)||'model';
        const result=local ? await ui.request('model/import',{name:safe+'.glb',base64:await toBase64(new Blob([await glbData()]))})
          : await ui.request('model/adopt',{path:source,packedHash:meta.packedHash});
        await ui.changed(result);
        if (!ui.live()) return;
        if (local) {
          // The write has finished. The following read must allow cancelling
          // like a preview started from the picker, even on a slow decoder.
          source=result.path;external=file=null;
          el.inert=false;
          const loading=load(true),current=sequence;
          await loading;
          if (!ui.live()||current!==sequence||!stageView)return;
        }
        ui.notice('打包模型已保存到 '+result.path+'，请在游戏中引用该资源。','success');
      }
    });
  };
  load(!embedded && !inline());
  return {destroy(){
    sequence++;clean();ui.destroy();
    file=external=null;source='';models=[];
    el.ondragover=el.ondrop=el.onkeydown=el.oninput=el.onchange=el.onclick=null;
  }};
}
