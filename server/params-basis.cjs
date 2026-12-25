'use strict';
const fs=require('node:fs');
const {assert,sha}=require('./project.cjs');

// The pinned Basis Universal WASM library in Three.js 0.174 uses two embind
// string code generators. Supply the equivalent fixed closures to its worker.
// They reference the library's own lexical scope. No project data, URLs or
// configurable expressions are embedded here, and no script is run by Node.
const digest='8478b5b6d6b74e7d3082b89f6417321d8d1dc0307f2b30d4484bb11b441696a1';
function craftInvokerFunction(name,types,owner,invoke,target,asyncMode) {
  if (types.length<2 || asyncMode) throwBindingError('Unsupported Basis method');
  const instance=types[1]!==null && owner!==null;
  const stacked=usesDestructorStack(types);
  const first=instance?1:2;
  return createNamedFunction(name,function(...args){
    if (args.length!==types.length-2) throwBindingError(name+' has incorrect arity');
    const pending=stacked?[]:null;
    const wired=[];
    for(let i=first;i<types.length;i++) {
      wired.push(types[i].toWireType(pending,i===1?this:args[i-2]));
    }
    const value=invoke(target,...wired);
    if (stacked) runDestructors(pending);
    else for(let i=first;i<types.length;i++) types[i].destructorFunction?.(wired[i-first]);
    if (types[0].name!=='void') return types[0].fromWireType(value);
  });
}
function __emval_get_method_caller(count,ids,kind) {
  const [result,...types]=emval_lookupTypes(count,ids);
  return emval_addMethodCaller((object,method,pending,address)=>{
    const args=[];
    for(const type of types) {
      args.push(type.readValueFromPointer(address));
      address+=type.argPackAdvance;
    }
    const value=kind===1?Reflect.construct(method,args):Reflect.apply(method,object,args);
    if (!result.isVoid) return emval_returnValue(result,pending,value);
  });
}
let cached;
function source() {
  if (cached) return cached;
  const file=require.resolve('three/addons/libs/basis/basis_transcoder.js');
  let text=fs.readFileSync(file,'utf8');
  assert(sha(text)===digest,'Basis 图像库版本已变化，请使用本项目锁定的 Three.js 版本。',409);
  function replaceBlock(start,end,code) {
    const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
    assert(a>=0 && b>a,'无法定位 Basis 接口。',409);
    text=text.slice(0,a)+code+'\n'+text.slice(b);
  }
  replaceBlock('function newFunc(','var __embind_register_class_constructor',craftInvokerFunction.toString());
  replaceBlock('var emval_get_global=','var __emval_get_global=', 'var emval_get_global=()=>globalThis;');
  replaceBlock('var __emval_get_method_caller=','var __emval_get_module_property=',__emval_get_method_caller.toString());
  cached=text;
  return text;
}
module.exports={source};
