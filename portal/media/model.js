import * as THREE from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {colorFromText,mix,random,seed,tau} from './art.js'

export async function model({settings:s,prompt,name}){
  const kind=s.mesh!=='auto'?s.mesh:[[/树|杉|tree/i,'tree'],[/药水|瓶|potion/i,'potion'],[/金币|硬币|coin/i,'coin'],[/火箭|飞船|rocket/i,'rocket']].find(([re])=>re.test(prompt))?.[1]||'gem'
  const c=s.customColor?s.color:colorFromText(prompt,{tree:'#42af66',potion:'#8146eb',coin:'#ffba1a',rocket:'#ef5660',gem:'#269de4'}[kind])
  const n=s.detail||12,r=random(seed(prompt+'|'+s.seed))
  const group=new THREE.Group()
  group.name=kind
  const make=(shape,color,x,y,z,label,metalness=.12)=>{
    const mesh=new THREE.Mesh(shape,new THREE.MeshStandardMaterial({color,metalness,roughness:.42,flatShading:true}))
    mesh.position.set(x,y,z);mesh.name=label;group.add(mesh)
    return mesh
  }
  const ring=(radius,tube,color,y,label)=>{
    const mesh=make(new THREE.TorusGeometry(radius,tube,6,n*2),color,0,y,0,label,.55)
    mesh.rotation.x=Math.PI/2
    return mesh
  }
  const cylinder=(top,base,height,color,y,label)=>make(new THREE.CylinderGeometry(top,base,height,n),color,0,y,0,label)
  if(kind==='tree'){
    cylinder(.14,.24,1.3,'#97603f',.65,'Trunk')
    for(let i=0;i<3;i++){
      const mesh=cylinder(0,1.06-i*.21,1.45-i*.12,mix(c,'#eeef95',i*.17),1.36+i*.57,'Foliage'+i)
      mesh.rotation.y=r()*tau
    }
    for(let i=0;i<14;i++){
      const a=(i+r()*.25)*tau/14
      const mesh=make(new THREE.IcosahedronGeometry(.16,0),'#efbc57',.77*Math.cos(a),.97+r()*.08,.77*Math.sin(a),'Seed'+i)
      mesh.scale.multiplyScalar(.45+r()*.48)
    }
  }else if(kind==='coin'){
    const center=cylinder(1,1,.22,c,1,'Coin')
    center.rotation.x=Math.PI/2
    for(const sign of [-1,1]){
      const border=ring(.88,.07,mix(c,'#ffffff',.32),1,'Rim'+sign)
      border.rotation.x=0;border.position.z=sign*.12
      const star=new THREE.Shape()
      for(let i=0;i<10;i++){
        const a=tau*i/10,rad=i%2?.32:.66
        star[i?'lineTo':'moveTo'](Math.sin(a)*rad,Math.cos(a)*rad)
      }
      star.closePath()
      const mesh=make(new THREE.ExtrudeGeometry(star,{depth:.04,bevelSize:.03,bevelThickness:.024,bevelSegments:1}),mix(c,'#fff3ac',.59),0,1,sign*.12,'Star'+sign,.45)
      if(sign<0)mesh.rotation.y=Math.PI
    }
  }else if(kind==='potion'){
    const shape=[[0,.08],[.42,.09],[.72,.25],[.92,.78],[.86,1.05],[.35,1.48],[.31,1.76],[.37,1.78],[.37,1.94],[0,1.94]]
    make(new THREE.LatheGeometry(shape.map(([x,y])=>new THREE.Vector2(x,y)),n),c,0,0,0,'Bottle')
    cylinder(.27,.22,.32,'#b47c4e',2.05,'Stopper')
    ring(.36,.035,'#f2c468',1.62,'Gold')
    ring(.76,.048,'#ffe6a3',.32,'Foot')
    const label=cylinder(.21,.21,.04,'#ffeac7',.83,'Seal')
    label.rotation.x=Math.PI/2;label.position.z=.89
  }else if(kind==='rocket'){
    cylinder(.57,.63,1.63,'#e9f2fb',1.45,'Cabin')
    cylinder(.04,.57,.95,c,2.74,'Nose')
    cylinder(.45,.51,.3,'#3a4d75',.5,'Engine')
    ring(.59,.045,c,1.06,'Stripe')
    const windowFrame=cylinder(.36,.36,.08,c,1.67,'Window frame')
    windowFrame.rotation.x=Math.PI/2;windowFrame.position.z=.56
    const window=make(new THREE.SphereGeometry(.29,n,8),'#315997',0,1.67,.60,'Window')
    window.scale.z=.3
    for(const sign of [-1,1]){
      const fin=make(new THREE.ConeGeometry(.45,1.25,4),c,sign*.63,.78,0,'Fin'+sign)
      fin.rotation.z=sign*.46
    }
  }else{
    const points=[[0,0],[.98,.92],[1,1.08],[.62,1.53],[0,1.53]].map(([x,y])=>new THREE.Vector2(x,y))
    const mesh=make(new THREE.LatheGeometry(points,n),c,0,0,0,'Crystal',.21)
    mesh.rotation.y=r()*Math.PI
  }
  group.scale.setScalar(s.scale||1)
  group.updateMatrixWorld(true)
  const bounds=new THREE.Box3().setFromObject(group),size=new THREE.Vector3()
  bounds.getSize(size)
  let triangles=0
  for(const obj of group.children){
    const area=obj.geometry
    triangles+=(area.index?.count||area.getAttribute('position').count)/3
    // Preserve low-poly normals even in viewers without flatShading material support.
    if(area.index){obj.geometry=area.toNonIndexed();area.dispose()}
    obj.geometry.computeVertexNormals()
  }
  let binary
  try{binary=await new GLTFExporter().parseAsync(group,{binary:true})}
  finally{for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose()}}
  return {files:[{name:name+'.glb',blob:new Blob([binary],{type:'model/gltf-binary'}),category:'model3d',subcategory:'static'}],
    caption:Math.round(triangles)+' 个三角面 · '+size.toArray().map(x=>x.toFixed(2)).join(' × ')}
}
