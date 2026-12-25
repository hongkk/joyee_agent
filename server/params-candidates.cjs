'use strict';
const ts=require('typescript');
const io=require('./workfiles-io.cjs');
const jelly=require('./params-jelly.cjs');

// Static analysis only: an occurrence is a candidate, not proof that changing a
// value will affect the game. The Agent decides whether a field can be admitted.
function literal(node) {
  if (!node) return;
  if (ts.isStringLiteral(node)) return node.text.length<=100?node.text:undefined;
  if (ts.isNumericLiteral(node) && Number.isFinite(Number(node.text))) return Number(node.text);
  if (node.kind===ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind===ts.SyntaxKind.TrueKeyword) return true;
  if (ts.isPrefixUnaryExpression(node) && node.operator===ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text);
}
function discover(source) {
  const candidates=[], files=[];
  let bytes=0, truncated=false;
  for (const file of source.files) {
    if (!/^(assets\/scripts\/|src\/).+\.(?:ts|tsx|js|jsx)$/.test(file) ||
        /(?:\.d\.ts|\.generated\.[jt]s)$|\/(?:platform|vendor|theme|lib|libs)\//.test(file)) continue;
    const loc=io.location(source.projectId,file,{kind:'file'});
    if (loc.stat.size>500000 || bytes+loc.stat.size>3e6 || files.length>=120 || candidates.length>=80) {
      truncated=true;
      continue;
    }
    bytes+=loc.stat.size;
    const content=io.readProjectFile(source.projectId,file).content;
    if (!content) continue;
    files.push(file);
    const tree=ts.createSourceFile(file,content,ts.ScriptTarget.Latest,true);
    const line=node=>tree.getLineAndCharacterOfPosition(node.getStart(tree)).line+1;
    const declarations=[];
    for (const item of tree.statements) {
      if (ts.isVariableStatement(item) && item.declarationList.flags & ts.NodeFlags.Const) declarations.push(...item.declarationList.declarations);
      if (ts.isClassDeclaration(item)) declarations.push(...item.members.filter(m=>ts.isPropertyDeclaration(m) &&
        (m.modifiers??[]).some(token=>token.kind===ts.SyntaxKind.ReadonlyKeyword || token.kind===ts.SyntaxKind.Decorator)));
    }
    const uses=new Map();
    function visit(node) {
      if (ts.isIdentifier(node)) {
        if (!uses.has(node.text)) uses.set(node.text,new Set());
        uses.get(node.text).add(line(node));
      }
      ts.forEachChild(node,visit);
    }
    visit(tree);
    for (const node of declarations) {
      if (!ts.isIdentifier(node.name)) continue;
      const key=node.name.text, value=literal(node.initializer);
      if (value===undefined || key.length>100 || /token|secret|password|credential|auth|api.?key|^url/i.test(key)) continue;
      if (file===jelly.gameFile && ['GOAL','TURNS'].includes(key)) continue;
      const at=line(node.name), references=[...(uses.get(key)??[])].filter(x=>x!==at);
      if (!references.length) continue;
      candidates.push({key,file,line:at,type:typeof value,value,references:references.slice(0,6)});
      if (candidates.length>=80) {truncated=true;break;}
    }
  }
  return {candidates,files:files.length,truncated};
}
module.exports={discover};
