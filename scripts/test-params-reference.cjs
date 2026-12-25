'use strict';
// Reproduce the pure modules kept in server/params-reference.cjs. This script
// reads the user-supplied public files as text. No application chunk is executed.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const ts = require('typescript');

function read(name, digest) {
  const source = fs.readFileSync(path.join(process.argv[2], name + '.js'), 'utf8');
  assert.equal(createHash('sha256').update(source).digest('hex'), digest, name);
  return (first, last, from = 0) => {
    const a = source.indexOf(first, from);
    const b = source.indexOf(last, a + first.length);
    assert(a >= 0 && b >= 0, first);
    return source.slice(a, b);
  };
}

if (!process.argv[2]) {
  console.error('node scripts/test-params-reference.cjs <work/webjs> [--generate]');
  process.exit(2);
}
const common = read('873ed46f8496399d', '0ba432b29ea6aebb7239907fd250d69531cb056e59f53a788c40a943e2a7f89b');
const fields = read('95e1dab471d50815', '255be304003d300b21e017b3a99391643313899262a139f2d3835019777ad341');
const source = `
'use strict';
const ej = require('zod'), r1 = ej, nb = ej, i1 = ej, n = ej;
${common('let eT=512,eO=', ',eB=["manual"')};
const oC = {workspaceRelativePathSchema:eP};
const oR = (()=>{
${fields('function r(e){return"object"==typeof e&&null!==e&&!Array.isArray(e)}function n(e)', 'function o(e){return e.xplatform}',35000)}
${fields('function a(e,t){let r=e;for(let e of t){if(!n(r))','function s(e,t)',35000)}
${fields('function m(e,t,n,o){if(!e||0===e.length||!r(n))','function d(e)',36000)}
${fields('function y(e,t,r,n,o){let{path:i,data:s,schema:u}', 'e.s(["collectThemeAssets"',36000)}
return {isFieldVisible:v,resolveSchemaI18nByPath:m};
})();
const oT=oR;
${common('let r2=["en","zh","zh-TW"', ';e.s(["PARAMETER_RUNTIME_LOCALES"').replace('t.z.enum', 'r1.z.enum')};
const o9={PARAMETER_RUNTIME_LOCALES:r2,parameterRuntimeLocaleSchema:r6};
const ${common('r8=r1.z.array(r1.z.string()', ';r1.z.object({status:')};
const ${common('ne=r1.z.union([r1.z.object({fieldPath:r8',',nt=')};
const ${common('nr=r1.z.union([r1.z.object({fieldPath:r8',',nn=')};
const oO={parameterChangeSchema:ne,parameterI18nChangeSchema:nr,parameterFieldPathSchema:r8,parameterPrimitiveSchema:r5},o7=oO;
${common('let oP={"image/png"', 'e.s(["parameterAssetDescriptor"')}
${common('let oU=new Set(["string","number","integer"', 'e.s(["parameterCatalog"')}
${common('function se(e){return null!==e&&"object"==typeof e&&!Array.isArray(e)}function st', 'e.s(["parameterI18nCatalog"', 719940)}

${common('let ng=256,ny=2048,nv=', 'e.s(["LEVEL_EDITOR_MAX_CHANGES"')}
const p = {isLevelEditorJson:nI,LevelEditorError:n$,levelEditorDefinitionSchema:nL,levelEditorCommandInvocationSchema:nU,levelEditorCommandInputSchemas:nO,LEVEL_EDITOR_MAX_NODES:ng,LEVEL_EDITOR_MAX_CHANGES:ny,LEVEL_EDITOR_TRANSACTION_MAX_BYTES:nv};
const iV = p, i2 = p;
const i0 = {isSoundDocumentPath:${common('th=e=>/\\.(pcaudio|pcscore)',',tp=').slice(3)}};
${common('let iK=["type","properties","items"', 'e.s(["LEVEL_EDITOR_SCHEMA_KEYWORDS"')}
${common('let i6={titleKey:i1.z.string()', 'e.s(["applyLevelEditorCommandBatch"')}
${common('let d7=0x46546c67,le=', 'function ld(e,t,i=0)')}
module.exports={
...o9,...oR,...oO,...p,
packModelSource:lc,readModelSourceDocument:ln,resolveModelDependencyPath:la,
parameterAssetDescriptor:oN,parameterAssetFilePath:oq,parameterAssetMimeType:oL,parameterAssetValueError:oD,
parameterCatalog:o8,parameterI18nCatalog:sn,validateParameterChange:o5,validateParameterI18nChange:sa,
parameterRuntimeTranslations:si,resolveParameterRuntimeText:so,applyParameterChange:o2,validatePrimitive:oY,
validateLevelEditorDefinition:i9,validateLevelEditorDataSchema:iJ,validateLevelEditorData:iY,
levelEditorSchemaAtPath:iQ,levelEditorCanonicalJson:iZ,validateLevelEditorDocuments:rm,
applyLevelEditorCommandBatch:rv,applyLevelEditorHistory:rg,applyLevelEditorHistoryBatch:r_,
evaluateLevelEditorCondition:rf,resolveLevelEditorBinding:rl,resolveLevelEditorCollection:ru
};
`;
const ast = ts.createSourceFile('reference.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
assert.deepEqual(ast.parseDiagnostics.map(d => d.messageText), []);
const formatted = ts.createPrinter({newLine:ts.NewLineKind.LineFeed}).printFile(ast);
const expected = [
  '// PlayCraft public web bundle snapshots supplied by the user, 2026-12-14.',
  '// Pure data rules only. Keep local to this project. No live application bootstrap.',
  '// 873ed46f8496399d: 240504, 110045, 577857, 65761, 426409, 983443, 139957, 861802, 668227.',
  '// 873ed46f8496399d: 33200. 95e1dab471d50815: 177993, 888038.',
  '// Extraction and verification instructions: scripts/test-params-reference.cjs.',
  formatted,
].join('\n');
const target = path.resolve(__dirname,'../server/params-reference.cjs');
if (process.argv.includes('--generate')) fs.writeFileSync(target, expected);
assert.equal(fs.readFileSync(target,'utf8').replaceAll('\r\n','\n'), expected);
console.log('Verified selected public code, bytes', Buffer.byteLength(expected));
