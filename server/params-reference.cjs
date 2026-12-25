// PlayCraft public web bundle snapshots supplied by the user, 2026-12-14.
// Pure data rules only. Keep local to this project. No live application bootstrap.
// 873ed46f8496399d: 240504, 110045, 577857, 65761, 426409, 983443, 139957, 861802, 668227.
// 873ed46f8496399d: 33200. 95e1dab471d50815: 177993, 888038.
// Extraction and verification instructions: scripts/test-params-reference.cjs.
'use strict';
const ej = require('zod'), r1 = ej, nb = ej, i1 = ej, n = ej;
let eT = 512, eO = 1048576, eC = 0x2000000, eP = ej.z.string().trim().min(1).max(eT).superRefine((e, t) => { e.includes("\0") || e.includes("\\") || e.startsWith("/") || e.includes(":") ? t.addIssue({ code: ej.z.ZodIssueCode.custom, message: "invalid_workspace_path" }) : e.split("/").some(e => "" === e || "." === e || ".." === e) && t.addIssue({ code: ej.z.ZodIssueCode.custom, message: "invalid_workspace_path" }); });
const oC = { workspaceRelativePathSchema: eP };
const oR = (() => {
    function r(e) { return "object" == typeof e && null !== e && !Array.isArray(e); }
    function n(e) { return "object" == typeof e && null !== e; }
    function a(e, t) { let r = e; for (let e of t) {
        if (!n(r))
            return;
        r = r[e];
    } return r; }
    function m(e, t, n, o) { if (!e || 0 === e.length || !r(n))
        return; let i = n; for (let t of e) {
        if (!r(i))
            return;
        i = i[t];
    } if (!r(i))
        return; let a = i._self; if (!r(a))
        return; let s = a[t]; if (!r(s))
        return; let u = e => { let t = s[e]; return "string" == typeof t && t ? t : void 0; }; return u(o) ?? ("en" !== o ? u("en") : void 0); }
    function y(e, t, r, n, o) { let { path: i, data: s, schema: u } = function (e, t, r, n, o) { let i = 0, a = e; for (; a.startsWith("^");)
        i++, a = a.slice(1); a.startsWith(".") && (a = a.slice(1)); let s = a.split("."), u = 0 === i ? t : n?.[i - 1] ?? t, f = 0 === i ? r : o?.[i - 1] ?? r; return f = ((e, t) => { let r = e; for (let e of t) {
        if (!r)
            return;
        let t = r.properties;
        if (!t || "object" != typeof t || Array.isArray(t) || !(e in t))
            return;
        r = t[e];
    } return r; })(f, s), { path: s, data: u, schema: f }; }(e.field, t, r, n, o), f = a(s, i); switch (void 0 === f && (f = u?.default), e.op) {
        case "eq": return f === e.value;
        case "neq": return f !== e.value;
        case "in": return Array.isArray(e.value) && e.value.includes(f);
        case "notIn": return !(Array.isArray(e.value) && e.value.includes(f));
        case "gt": return Number(f) > Number(e.value);
        case "gte": return Number(f) >= Number(e.value);
        case "lt": return Number(f) < Number(e.value);
        case "lte": return Number(f) <= Number(e.value);
        default: return !0;
    } }
    function v(e, t, r, n, o) { let i = e.xplatform; if (!i || "object" != typeof i)
        return !0; let a = i.showIf, s = i.showIfAny; return !a && !s || (!a || !!(Array.isArray(a) ? a : [a]).every(e => y(e, t, r, n, o))) && (!s || !(s.length > 0) || !!s.some(e => y(e, t, r, n, o))); }
    return { isFieldVisible: v, resolveSchemaI18nByPath: m };
})();
const oT = oR;
let r2 = ["en", "zh", "zh-TW", "de", "fr", "es", "ja", "ko", "pt", "it", "hi", "bn", "ur", "ar", "tr", "ru", "ms", "id"], r6 = r1.z.enum(r2);
const o9 = { PARAMETER_RUNTIME_LOCALES: r2, parameterRuntimeLocaleSchema: r6 };
const r8 = r1.z.array(r1.z.string().trim().min(1).max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).min(1).max(16).refine(e => !e.some(e => ["__proto__", "prototype", "constructor"].includes(e)), "parameter_path_invalid"), r5 = r1.z.union([r1.z.string().max(4096), r1.z.number().finite(), r1.z.boolean(), r1.z.null()]);
const ne = r1.z.union([r1.z.object({ fieldPath: r8, value: r5, op: r1.z.literal("set").optional() }).strict(), r1.z.object({ fieldPath: r8, op: r1.z.literal("remove") }).strict()]);
const nr = r1.z.union([r1.z.object({ fieldPath: r8, locale: r6, value: r1.z.string().max(4096), op: r1.z.literal("set").optional() }).strict(), r1.z.object({ fieldPath: r8, locale: r6, op: r1.z.literal("remove") }).strict()]);
const oO = { parameterChangeSchema: ne, parameterI18nChangeSchema: nr, parameterFieldPathSchema: r8, parameterPrimitiveSchema: r5 }, o7 = oO;
let oP = { "image/png": { kind: "image", extensions: [".png"] }, "image/jpeg": { kind: "image", extensions: [".jpg", ".jpeg"] }, "image/gif": { kind: "image", extensions: [".gif"] }, "image/webp": { kind: "image", extensions: [".webp"] }, "video/mp4": { kind: "video", extensions: [".mp4"] } }, oB = e => null === e || "object" != typeof e || Array.isArray(e) ? void 0 : e;
function oN(e) { let t = oB(e), i = oB(t?.xplatform), r = oB(i?.ext); if (t?.type !== "string" || i?.value_type !== "path" || r?.upload_only === !0)
    return; let n = i.mime_type ?? r?.mime_type; if ("string" != typeof n)
    return; let a = [...new Set(n.split(",").map(e => e.trim().toLowerCase()))]; if (!a.length || a.some(e => !oP[e]) || 1 !== new Set(a.map(e => oP[e].kind)).size)
    return; let o = oP[a[0]].kind; return { kind: o, mimeTypes: a, extensions: [...new Set(a.flatMap(e => oP[e].extensions))], maxBytes: ("image" === o ? 32 : 512) * 1048576 }; }
function oL(e) { let t = /\.[^.\/]+$/.exec(e)?.[0].toLowerCase(); return Object.entries(oP).find(([, e]) => e.extensions.includes(t ?? ""))?.[0]; }
function oD(e, t) { if ("string" != typeof t)
    return "parameter_type_mismatch"; if ("" === t)
    return; if (!(t.startsWith("./assets/") || t.startsWith("src/assets/")) || /[%?#'"`\x00-\x1f\x7f]/.test(t))
    return "parameter_asset_path_invalid"; let i = t.startsWith("./") ? t.slice(2) : t; if (!oC.workspaceRelativePathSchema.safeParse(i).success || i.split("/").some(e => e.startsWith(".")))
    return "parameter_asset_path_invalid"; let r = oL(t); return r && e.mimeTypes.includes(r) ? void 0 : "parameter_asset_type_mismatch"; }
function oq(e, t) { if (!/^src\/theme\/[A-Za-z0-9_-]+\/theme\.data\.json5$/.test(e) || "" === t)
    return; let i = t.startsWith("./assets/") ? e.slice(0, e.lastIndexOf("/") + 1) + t.slice(2) : t.startsWith("src/assets/") ? t : void 0; return i && oC.workspaceRelativePathSchema.safeParse(i).success ? i : void 0; }
let oU = new Set(["string", "number", "integer", "boolean", "null"]), oH = ["$ref", "$dynamicRef", "$recursiveRef", "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "dependencies", "dependentRequired", "dependentSchemas", "patternProperties", "propertyNames", "unevaluatedProperties", "minProperties", "maxProperties", "contentEncoding", "contentMediaType", "contentSchema", "contains", "minContains", "maxContains", "unevaluatedItems"], oF = ["min", "max", "minimum", "maximum", "step", "multipleOf"];
function o$(e) { return null !== e && "object" == typeof e && !Array.isArray(e); }
function oW(e, t) { return Object.prototype.hasOwnProperty.call(e, t); }
function oV(e) { return "string" == typeof e.type ? [e.type] : Array.isArray(e.type) ? e.type.filter(e => "string" == typeof e) : []; }
function oK(e) { return ("object" === e.type || void 0 === e.type) && o$(e.properties); }
function oG(e) { return o$(e.xplatform) ? e.xplatform : {}; }
function oZ(e) { let t = oG(e); return !0 === e.readOnly || o$(t.ext) && !0 === t.ext.readonly; }
function oX(e) { let t = oG(e).value_type; if ("path" === t)
    return "asset"; if ("i18n" === t)
    return "i18n"; if (void 0 !== t)
    return "complex"; let i = oV(e); return i.length > 0 && i.every(e => oU.has(e)) ? "primitive" : "complex"; }
function oJ(e) { if (oW(e, "required") && (!Array.isArray(e.required) || e.required.some(e => "string" != typeof e) || new Set(e.required).size !== e.required.length))
    return "parameter_schema_invalid"; if (oH.some(t => oW(e, t)) || oW(e, "format") && "color" !== e.format || oK(e) && oW(e, "default"))
    return "parameter_schema_unsupported"; let t = oG(e); if (void 0 !== t.switchEnum || void 0 !== t.postSaveScript || oW(e, "additionalProperties") && "boolean" != typeof e.additionalProperties)
    return "parameter_schema_unsupported"; if (oW(e, "readOnly") && "boolean" != typeof e.readOnly || o$(t.ext) && oW(t.ext, "readonly") && "boolean" != typeof t.ext.readonly || oW(e, "enum") && (!Array.isArray(e.enum) || 0 === e.enum.length || e.enum.some(e => !oO.parameterPrimitiveSchema.safeParse(e).success)) || oW(e, "const") && !oO.parameterPrimitiveSchema.safeParse(e.const).success)
    return "parameter_schema_invalid"; for (let t of oF)
    if (oW(e, t) && ("number" != typeof e[t] || !Number.isFinite(e[t]) || ("step" === t || "multipleOf" === t) && e[t] <= 0))
        return "parameter_schema_invalid"; for (let t of ["exclusiveMinimum", "exclusiveMaximum"]) {
    let i = e[t];
    if (oW(e, t) && !("number" == typeof i && Number.isFinite(i)) && "boolean" != typeof i || !0 === i && void 0 === e["exclusiveMinimum" === t ? "minimum" : "maximum"] && void 0 === e["exclusiveMinimum" === t ? "min" : "max"])
        return "parameter_schema_invalid";
} for (let t of ["minLength", "maxLength"])
    if (oW(e, t) && ("number" != typeof e[t] || !Number.isSafeInteger(e[t]) || e[t] < 0))
        return "parameter_schema_invalid"; let i = [e.min, e.minimum].filter(e => "number" == typeof e), r = [e.max, e.maximum].filter(e => "number" == typeof e); if (i.length && r.length && Math.max(...i) > Math.min(...r) || "number" == typeof e.minLength && "number" == typeof e.maxLength && e.minLength > e.maxLength)
    return "parameter_schema_invalid"; if (oW(e, "pattern")) {
    if ("string" != typeof e.pattern)
        return "parameter_schema_invalid";
    try {
        RegExp(e.pattern, "u");
    }
    catch {
        return "parameter_schema_invalid";
    }
} if (Array.isArray(e.type) && (0 === e.type.length || e.type.some(e => "string" != typeof e) || new Set(e.type).size !== e.type.length))
    return "parameter_schema_invalid"; }
function oY(e, t) { if (!oO.parameterPrimitiveSchema.safeParse(t).success || !oV(e).some(e => "null" === e ? null === t : "integer" === e ? "number" == typeof t && Number.isInteger(t) : typeof t === e))
    return "parameter_type_mismatch"; if (Array.isArray(e.enum) && !e.enum.includes(t))
    return "parameter_enum_invalid"; if (oW(e, "const") && e.const !== t)
    return "parameter_const_invalid"; if ("number" == typeof t) {
    let i = [e.minimum, e.min].filter(e => "number" == typeof e), r = [e.maximum, e.max].filter(e => "number" == typeof e);
    if (i.some(e => t < e) || r.some(e => t > e) || "number" == typeof e.exclusiveMinimum && t <= e.exclusiveMinimum || "number" == typeof e.exclusiveMaximum && t >= e.exclusiveMaximum || !0 === e.exclusiveMinimum && i.some(e => t <= e) || !0 === e.exclusiveMaximum && r.some(e => t >= e))
        return "parameter_value_out_of_range";
    for (let r of ["step", "multipleOf"]) {
        if ("number" != typeof e[r])
            continue;
        let n = (t - ("step" === r && i.length > 0 ? Math.max(...i) : 0)) / e[r], a = Math.min(1e-7, 8 * Number.EPSILON * Math.max(1, Math.abs(n)));
        if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > a)
            return "parameter_value_step";
    }
} if ("string" == typeof t) {
    let i = Array.from(t).length;
    if ("number" == typeof e.minLength && i < e.minLength || "number" == typeof e.maxLength && i > e.maxLength)
        return "parameter_string_length";
    if ("string" == typeof e.pattern && !RegExp(e.pattern, "u").test(t))
        return "parameter_string_pattern";
} }
function oQ(e, t) { let i = e; for (let e = 0; e < t.length; e++) {
    if (!o$(i))
        return { present: !1, value: void 0, blocked: void 0 !== i };
    let r = t[e];
    if (!oW(i, r))
        return { present: !1, value: void 0, blocked: !1 };
    i = i[r];
} return { present: !0, value: i, blocked: !1 }; }
function o0(e, t) { let i = e; for (let e of t) {
    if (!o$(i) || !oK(i) || !o$(i.properties) || !oW(i.properties, e))
        return;
    i = i.properties[e];
} return o$(i) ? i : void 0; }
function o1(e, t, i = 0) { if (t.present && void 0 !== t.value)
    return !0; if (!o$(e))
    return !1; if (i > 16 || oJ(e))
    return; if (oK(e)) {
    let t = !1;
    for (let r of Object.values(e.properties)) {
        let e = o1(r, { present: !1, value: void 0, blocked: !1 }, i + 1);
        if (!0 === e)
            return !0;
        void 0 === e && (t = !0);
    }
    return !!t && void 0;
} if (!oW(e, "default"))
    return !1; let r = oV(e); if (r.length && r.every(e => oU.has(e)))
    return void 0 === oY(e, e.default); }
function o2(e, t) { let i = (e, r) => { let n = o$(e) ? e : {}, a = t.fieldPath[r]; if ("remove" === t.op && !oW(n, a))
    return e; let o = { ...n }; return r < t.fieldPath.length - 1 ? o[a] = i(n[a], r + 1) : "remove" === t.op ? delete o[a] : o[a] = t.value, o; }; return i(e, 0); }
function o6(e, t, i) { let r = o2(t, i), n = e; for (let e = 0; e < i.fieldPath.length; e++) {
    if (!o$(n) || !oK(n))
        return "parameter_schema_unsupported";
    let t = i.fieldPath[e], a = n.properties[t];
    if (Array.isArray(n.required) && n.required.includes(t)) {
        let t = o1(a, oQ(r, i.fieldPath.slice(0, e + 1)));
        if (!0 !== t)
            return void 0 === t ? "parameter_schema_unsupported" : "parameter_required_missing";
    }
    n = a;
} }
function o3(e) { return "gamePlay" === e[0] && e.length > 2 ? e.slice(0, "sections" === e[1] && e.length > 3 ? 3 : 2) : e.length > 1 ? e.slice(0, 1) : []; }
function o4(e, t, i, r, n) { try {
    return (0, oR.isFieldVisible)(e, t, i, r, n);
}
catch {
    return !1;
} }
function o8(e, t, i = {}) { if (!o$(e))
    return []; let r = [], n = i.locale?.startsWith("zh") ? "zh" : "en", a = o$(i.platformI18n) ? i.platformI18n : void 0, o = (e, t, i) => (0, oT.resolveSchemaI18nByPath)(e, i, a, n) ?? ("string" == typeof t[i] ? t[i] : void 0), s = (i, n, a, c, d, l = [], u = [], f = !1) => { let h = a ?? (oZ(i) ? "parameter_field_readonly" : oJ(i)), p = oQ(t, n.slice(0, -1)).value, m = o$(p) ? p : {}, b = c && (!d || o4(i, m, d, l, u)), g = oX(i), y = f || oK(i) && oW(i, "default"); if (oK(i) && void 0 === oG(i).value_type && n.length < 16) {
    let e = d ? [m, ...l] : l, t = d ? [d, ...u] : u;
    for (let [r, a] of Object.entries(i.properties))
        o$(a) && s(a, [...n, r], h, b, i, e, t, y);
    return;
} if (0 === n.length)
    return; let v = oQ(t, n), _ = oO.parameterFieldPathSchema.safeParse(n).success ? void 0 : "parameter_path_invalid", z = v.present && null !== v.value && "object" == typeof v.value, x = "asset" === g ? oN(i) : void 0, w = "primitive" === g || !!x, S = h ?? _ ?? (v.blocked ? "parameter_parent_invalid" : void 0) ?? ("asset" !== g || x ? void 0 : "parameter_asset_unsupported") ?? (!w || z ? "parameter_field_unsupported" : void 0), I = !y && w && !oJ(i) && oW(i, "default") && !oY(i, i.default) && (!x || !oD(x, i.default)), k = I ? i.default : void 0, E = v.present ? v.value : k, A = o3(n), M = o0(e, A) ?? {}; r.push({ fieldPath: n, key: n.join("."), group: A.join(".") || "general", groupLabel: o(A, M, "title") ?? A.at(-1) ?? "", label: o(n, i, "title") ?? n.at(-1), description: o(n, i, "description"), schema: i, kind: g, ...x ? { asset: x } : {}, value: oO.parameterPrimitiveSchema.safeParse(E).success ? E : void 0, hasOverride: v.present, defaultValue: k, canReset: !S && I, editable: !S, visible: b, reason: S }); }; return s(e, [], void 0, !0), r; }
function o5(e, t, i) { if (!oO.parameterChangeSchema.safeParse(i).success)
    return "parameter_change_invalid"; let r = o8(e, t).find(e => e.key === i.fieldPath.join(".")); return r ? r.editable ? ("remove" === i.op ? r.canReset ? void 0 : "parameter_default_unavailable" : oY(r.schema, i.value) ?? (r.asset ? oD(r.asset, i.value) : void 0)) ?? o6(e, t, i) : r.reason ?? "parameter_field_unsupported" : "parameter_field_undeclared"; }
function se(e) { return null !== e && "object" == typeof e && !Array.isArray(e); }
function st(e, t) { return Object.prototype.hasOwnProperty.call(e, t); }
function si(e) { if (se(e) && Object.keys(e).length === o9.PARAMETER_RUNTIME_LOCALES.length && o9.PARAMETER_RUNTIME_LOCALES.every(t => st(e, t) && "string" == typeof e[t] && e[t].length <= 4096))
    return Object.fromEntries(o9.PARAMETER_RUNTIME_LOCALES.map(t => [t, e[t]])); }
function sr(e) { if ("string" != typeof e || !e.startsWith("i18n.runtime."))
    return; let t = e.slice(13); if (!(!t || t.length > 128 || ["__proto__", "prototype", "constructor"].includes(t) || /[\u0000-\u001f]/u.test(t)))
    return t; }
function sn(e, t, i = {}) { return o8(e.schema, e.data, i).map(i => { if ("i18n" !== i.kind)
    return i; let r = sr(i.hasOverride ? i.value : i.schema.default), n = e.runtimeI18n?.global, a = e.runtimeI18n?.theme, o = r && se(n) && st(n, r) ? si(n[r]) : void 0, s = !!r && se(a) && st(a, r), c = s && r && se(a) ? si(a[r]) : o, d = i.reason && "parameter_field_unsupported" !== i.reason ? i.reason : "string" === i.schema.type && r && sr(i.schema.default) ? o ? se(a) && c ? void 0 : "parameter_i18n_theme_invalid" : "parameter_i18n_global_invalid" : "parameter_i18n_reference_invalid", l = c?.[t] ?? "", u = o?.[t] ?? ""; return { ...i, ...r ? { runtimeI18nKey: r } : {}, value: l, defaultValue: u, hasOverride: s && l !== u, canReset: !d, editable: !d, reason: d }; }); }
function sa(e, t) { if (!o7.parameterI18nChangeSchema.safeParse(t).success)
    return "parameter_change_invalid"; let i = sn(e, t.locale).find(e => e.key === t.fieldPath.join(".")); return i ? "i18n" !== i.kind ? "parameter_field_unsupported" : i.editable ? void 0 : i.reason ?? "parameter_field_unsupported" : "parameter_field_undeclared"; }
function so(e, t, i, r) { if (!o9.parameterRuntimeLocaleSchema.safeParse(r).success)
    return ""; let n = se(t) && st(t, i) ? t : e, a = se(n) && st(n, i) ? n[i] : void 0; return se(a) && st(a, r) && "string" == typeof a[r] ? a[r] : ""; }
let ng = 256, ny = 2048, nv = 262144, n_ = nb.z.string().regex(/^[a-f0-9]{64}$/), nz = nb.z.string().min(1).max(128).refine(e => !["__proto__", "prototype", "constructor"].includes(e), "level_editor_unsafe_key"), nx = nz, nw = nb.z.union([nb.z.string().min(1).max(128), nb.z.number().finite()]), nS = nb.z.number().int().nonnegative();
function nI(e) { let t = [{ value: e, depth: 0 }], i = new Set, r = 0; for (; t.length;) {
    let e = t.pop();
    if (e.exit) {
        i.delete(e.value);
        continue;
    }
    if (++r > 1e5 || e.depth > 32)
        return !1;
    let n = e.value;
    if (null !== n && "boolean" != typeof n && "string" != typeof n) {
        if ("number" == typeof n) {
            if (!Number.isFinite(n))
                return !1;
            continue;
        }
        if ("object" != typeof n || i.has(n) || (i.add(n), !Array.isArray(n) && Object.getPrototypeOf(n) !== Object.prototype && null !== Object.getPrototypeOf(n) || Array.isArray(n) && (Object.keys(n).length !== n.length || Object.keys(n).some((e, t) => e !== String(t)))))
            return !1;
        for (let [i, r] of (t.push({ value: n, depth: e.depth, exit: !0 }), Object.entries(n))) {
            if (["__proto__", "prototype", "constructor"].includes(i))
                return !1;
            t.push({ value: r, depth: e.depth + 1 });
        }
    }
} return !0; }
let nk = nb.z.custom(nI, "level_editor_invalid_json"), nE = nb.z.record(nx, nw), nA = nb.z.union([nb.z.object({ field: nx }).strict(), nb.z.object({ item: nb.z.object({ key: nx, selection: nx }).strict() }).strict()]), nM = nb.z.object({ documentId: nx, segments: nb.z.array(nA).min(1).max(32) }).strict(), nj = nM.extend({ idField: nx }).strict(), nR = nb.z.discriminatedUnion("operation", [nb.z.object({ operation: nb.z.literal("field.set"), target: nx }).strict(), nb.z.object({ operation: nb.z.literal("grid.paint"), target: nx, dimensions: nb.z.object({ rows: nx, columns: nx }).strict(), values: nb.z.array(nk).min(1).max(256) }).strict(), ...["collection.insert", "collection.duplicate", "collection.delete", "collection.reorder"].map(e => nb.z.object({ operation: nb.z.literal(e), collection: nx, selection: nx.optional() }).strict()), nb.z.object({ operation: nb.z.literal("object.transform"), bindings: nb.z.object({ x: nx.optional(), y: nx.optional(), z: nx.optional(), rotationX: nx.optional(), rotationY: nx.optional(), rotationZ: nx.optional(), scaleZ: nx.optional(), rotation: nx.optional(), scaleX: nx.optional(), scaleY: nx.optional() }).strict().refine(e => Object.keys(e).length > 0, "level_editor_empty_transform") }).strict(), nb.z.object({ operation: nb.z.literal("path.edit"), collection: nx, selection: nx, xField: nx, yField: nx, edges: nx, edgeIdField: nx, fromField: nx, toField: nx, directed: nb.z.boolean().optional(), allowSelfLoops: nb.z.boolean().optional(), allowParallelEdges: nb.z.boolean().optional(), acyclic: nb.z.boolean().optional(), deletePolicy: nb.z.enum(["reject", "cascade"]).optional() }).strict(), nb.z.object({ operation: nb.z.literal("command.batch"), inputSchema: nk, steps: nb.z.array(nb.z.object({ commandId: nx, input: nb.z.record(nx, nb.z.union([nb.z.object({ input: nx }).strict(), nb.z.object({ value: nk }).strict()])) }).strict()).min(1).max(64) }).strict()]), nT = nb.z.number().finite().optional(), nO = { "field.set": nb.z.object({ value: nb.z.union([nb.z.string(), nb.z.number().finite(), nb.z.boolean(), nb.z.null()]) }).strict(), "grid.paint": nb.z.object({ cells: nb.z.array(nb.z.object({ row: nb.z.number().int().nonnegative(), column: nb.z.number().int().nonnegative(), value: nk }).strict()).min(1).max(ny) }).strict(), "command.batch": nb.z.record(nx, nk), "path.edit": nb.z.discriminatedUnion("action", [nb.z.object({ action: nb.z.literal("insert"), item: nb.z.record(nx, nk) }).strict(), nb.z.object({ action: nb.z.literal("move"), x: nb.z.number().finite(), y: nb.z.number().finite() }).strict(), nb.z.object({ action: nb.z.literal("delete") }).strict(), nb.z.object({ action: nb.z.literal("connect"), item: nb.z.record(nx, nk) }).strict(), nb.z.object({ action: nb.z.literal("disconnect"), edgeId: nw }).strict()]), "collection.insert": nb.z.object({ item: nb.z.record(nx, nk), beforeId: nw.optional() }).strict(), "collection.duplicate": nb.z.object({ newId: nw }).strict(), "collection.delete": nb.z.object({}).strict(), "collection.reorder": nb.z.object({ beforeId: nw.nullable().optional() }).strict(), "object.transform": nb.z.object({ x: nT, y: nT, z: nT, rotationX: nT, rotationY: nT, rotationZ: nT, scaleZ: nT, rotation: nT, scaleX: nT, scaleY: nT }).strict().refine(e => Object.keys(e).length > 0, "level_editor_empty_transform") }, nC = nb.z.union([nb.z.object({ binding: nx }).strict(), nb.z.object({ selection: nx }).strict()]), nP = nb.z.union([nb.z.string().max(4096), nb.z.number().finite(), nb.z.boolean(), nb.z.null()]), nB = nb.z.lazy(() => nb.z.union([nb.z.object({ op: nb.z.literal("eq"), source: nC, value: nP }).strict(), nb.z.object({ op: nb.z.literal("in"), source: nC, values: nb.z.array(nP).max(256) }).strict(), nb.z.object({ op: nb.z.literal("exists"), source: nC }).strict(), nb.z.object({ op: nb.z.enum(["all", "any"]), conditions: nb.z.array(nB).min(1).max(32) }).strict(), nb.z.object({ op: nb.z.literal("not"), condition: nB }).strict()])), nN = nb.z.lazy(() => nb.z.object({ id: nx, component: nb.z.string().min(1).max(128), props: nb.z.record(nx, nk).optional(), bind: nb.z.record(nx, nx).optional(), actions: nb.z.record(nx, nx).optional(), when: nB.optional(), enabledWhen: nB.optional(), children: nb.z.array(nN).max(ng).optional() }).strict()), nL = nb.z.object({ protocolVersion: nb.z.literal(1), editorId: nx, dataContractVersion: nb.z.number().int().positive(), documents: nb.z.record(nx, nb.z.object({ path: eP, schema: eP, format: nb.z.enum(["json", "json5", "yaml"]).optional(), provider: nb.z.object({ module: eP, timeoutMs: nb.z.number().int().min(10).max(1e4).optional() }).strict().optional() }).strict()), collections: nb.z.record(nx, nj), selections: nb.z.record(nx, nb.z.object({ collection: nx, mode: nb.z.literal("single") }).strict()), bindings: nb.z.record(nx, nM), commands: nb.z.record(nx, nR), view: nN, extensions: nb.z.object({ validators: nb.z.array(nb.z.object({ id: nx, module: eP, timeoutMs: nb.z.number().int().min(10).max(1e4).optional() }).strict()).max(32).optional(), views: nb.z.record(nx, nb.z.object({ entry: eP, documents: nb.z.array(nx).min(1).max(32), commands: nb.z.array(nx).max(256), mode: nb.z.enum(["view", "projection2d"]).optional() }).strict()).optional() }).strict().optional(), preview: nb.z.object({ entry: eP, adapter: eP }).strict().optional(), labels: nb.z.record(nx, nb.z.record(nx, nb.z.string().max(4096))).optional() }).strict(), nD = nb.z.object({ code: nb.z.string().min(1).max(128), message: nb.z.string().min(1).max(4096), severity: nb.z.enum(["error", "warning"]), path: nb.z.array(nb.z.union([nb.z.string(), nb.z.number().int().nonnegative()])).max(64).optional(), documentId: nx.optional(), bindingId: nx.optional(), componentId: nx.optional() }).strict(), nq = nb.z.object({ status: nb.z.enum(["absent", "ready", "invalid"]), definitionPath: eP.optional(), definition: nL.optional(), documents: nb.z.record(nx, nk), schemas: nb.z.record(nx, nk), revisions: nb.z.record(nx, nS), documentHashes: nb.z.record(nx, n_), sourceFingerprint: n_.optional(), definitionHash: n_.optional(), bindingContractHash: n_.optional(), schemaHash: n_.optional(), executionContractHash: n_.optional(), diagnostics: nb.z.array(nD).max(256) }).strict().superRefine((e, t) => { if ("ready" === e.status) {
    for (let i of ["definitionPath", "definition", "sourceFingerprint", "definitionHash", "bindingContractHash", "schemaHash", "executionContractHash"])
        void 0 === e[i] && t.addIssue({ code: "custom", message: `level_editor_missing_${i}`, path: [i] });
    for (let i of Object.keys(e.definition?.documents ?? {}))
        for (let r of ["documents", "schemas", "revisions", "documentHashes"])
            Object.hasOwn(e[r], i) || t.addIssue({ code: "custom", message: "level_editor_missing_document", path: [r, i] });
    e.diagnostics.some(e => "error" === e.severity) && t.addIssue({ code: "custom", message: "level_editor_ready_with_errors" });
} }), nU = nb.z.object({ commandId: nx, selection: nE, input: nb.z.record(nx, nk) }).strict(), nH = nU.extend({ version: nb.z.literal(1), requestId: nb.z.string().min(1).max(128), editorId: nx, dataContractVersion: nb.z.number().int().positive(), documentId: nx, expectedRevision: nS, expectedDocumentHash: n_, sourceFingerprint: n_, bindingContractHash: n_, schemaHash: n_, executionContractHash: n_, history: nb.z.object({ requestId: nb.z.string().min(1).max(128), direction: nb.z.enum(["undo", "redo"]) }).strict().optional() }).strict().refine(e => new TextEncoder().encode(JSON.stringify(e)).byteLength <= nv, "level_editor_transaction_budget"), nF = nb.z.object({ version: nb.z.literal(2), requestId: nb.z.string().min(1).max(128), editorId: nx, dataContractVersion: nb.z.number().int().positive(), sourceFingerprint: n_, bindingContractHash: n_, schemaHash: n_, executionContractHash: n_, commands: nb.z.array(nU).min(1).max(64), expectedDocuments: nb.z.record(nx, nb.z.object({ revision: nS, contentHash: n_ }).strict()), history: nb.z.object({ requestId: nb.z.string().min(1).max(128), direction: nb.z.enum(["undo", "redo"]) }).strict().optional() }).strict().refine(e => new TextEncoder().encode(JSON.stringify(e)).byteLength <= nv, "level_editor_transaction_budget");
nb.z.union([nH, nF]);
class n$ extends Error {
    code;
    path;
    constructor(e, t) { super(e), this.code = e, this.path = t, this.name = "LevelEditorError"; }
}
const p = { isLevelEditorJson: nI, LevelEditorError: n$, levelEditorDefinitionSchema: nL, levelEditorCommandInvocationSchema: nU, levelEditorCommandInputSchemas: nO, LEVEL_EDITOR_MAX_NODES: ng, LEVEL_EDITOR_MAX_CHANGES: ny, LEVEL_EDITOR_TRANSACTION_MAX_BYTES: nv };
const iV = p, i2 = p;
const i0 = { isSoundDocumentPath: e => /\.(pcaudio|pcscore)\.json$/i.test(e) };
let iK = ["type", "properties", "items", "required", "enum", "const", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "additionalProperties", "readOnly", "title", "description", "default", "$schema", "$id", "$comment", "examples"], iG = ["object", "array", "string", "number", "integer", "boolean", "null"];
function iZ(e) { return null === e || "object" != typeof e ? JSON.stringify(e) : Array.isArray(e) ? `[${e.map(iZ).join(",")}]` : `{${Object.keys(e).sort().map(t => `${JSON.stringify(t)}:${iZ(e[t])}`).join(",")}}`; }
function iX(e) { return !!e && "object" == typeof e && !Array.isArray(e); }
function iJ(e, t) { let i = [], r = (e, r) => i.push({ code: e, message: e, severity: "error", path: r, documentId: t }); if (!(0, iV.isLevelEditorJson)(e))
    return r("level_editor_invalid_schema_json", []), i; let n = (e, t, a) => { if (!(i.length >= 128)) {
    if (!iX(e) || a > 32)
        return void r("level_editor_invalid_schema", t);
    for (let i of Object.keys(e))
        iK.includes(i) || r("level_editor_unsupported_schema_keyword", [...t, i]);
    for (let i of (void 0 === e.type || "string" == typeof e.type && iG.includes(e.type) || r("level_editor_unsupported_schema_type", [...t, "type"]), void 0 === e.type && void 0 === e.enum && void 0 === e.const && r("level_editor_schema_type_required", t), ["minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"])) {
        let n = e[i];
        void 0 !== n && ("number" != typeof n || !Number.isFinite(n) || (i.includes("Length") || i.includes("Items")) && (!Number.isInteger(n) || n < 0)) && r("level_editor_invalid_schema_bound", [...t, i]);
    }
    for (let [i, n] of [["minimum", "maximum"], ["minLength", "maxLength"], ["minItems", "maxItems"]])
        "number" == typeof e[i] && "number" == typeof e[n] && e[i] > e[n] && r("level_editor_invalid_schema_bounds", t);
    if (void 0 !== e.readOnly && "boolean" != typeof e.readOnly && r("level_editor_invalid_schema_readonly", [...t, "readOnly"]), void 0 !== e.enum && (!Array.isArray(e.enum) || 0 === e.enum.length || e.enum.length > 256) && r("level_editor_invalid_schema_enum", [...t, "enum"]), void 0 !== e.required && (!Array.isArray(e.required) || e.required.some(e => "string" != typeof e)) && r("level_editor_invalid_schema_required", [...t, "required"]), void 0 !== e.properties)
        if (iX(e.properties))
            for (let [i, r] of Object.entries(e.properties))
                n(r, [...t, "properties", i], a + 1);
        else
            r("level_editor_invalid_schema_properties", [...t, "properties"]);
    void 0 !== e.items && n(e.items, [...t, "items"], a + 1), void 0 !== e.additionalProperties && "boolean" != typeof e.additionalProperties && n(e.additionalProperties, [...t, "additionalProperties"], a + 1);
} }; return n(e, [], 0), i; }
function iY(e, t, i) { let r = iJ(e, i); if (r.length)
    return r; if (!(0, iV.isLevelEditorJson)(t))
    return [{ code: "level_editor_invalid_data_json", message: "level_editor_invalid_data_json", severity: "error", documentId: i }]; let n = (e, t) => r.push({ code: e, message: e, severity: "error", path: t, documentId: i }), a = (e, t, i) => { if (r.length >= 128)
    return; let o = e.type; if (!(void 0 === o || ("null" === o ? null === t : "array" === o ? Array.isArray(t) : "object" === o ? iX(t) : "integer" === o ? "number" == typeof t && Number.isInteger(t) : typeof t === o)))
    return void n("level_editor_data_type", i); if (Array.isArray(e.enum) && !e.enum.some(e => iZ(e) === iZ(t)) && n("level_editor_data_enum", i), Object.hasOwn(e, "const") && iZ(e.const) !== iZ(t) && n("level_editor_data_const", i), "number" == typeof t && ("number" == typeof e.minimum && t < e.minimum || "number" == typeof e.maximum && t > e.maximum) && n("level_editor_data_range", i), "string" == typeof t && ("number" == typeof e.minLength && [...t].length < e.minLength || "number" == typeof e.maxLength && [...t].length > e.maxLength) && n("level_editor_data_length", i), Array.isArray(t))
    ("number" == typeof e.minItems && t.length < e.minItems || "number" == typeof e.maxItems && t.length > e.maxItems) && n("level_editor_data_items", i), iX(e.items) && t.forEach((t, r) => a(e.items, t, [...i, r]));
else if (iX(t)) {
    for (let r of Array.isArray(e.required) ? e.required : [])
        Object.hasOwn(t, r) || n("level_editor_data_required", [...i, r]);
    let r = iX(e.properties) ? e.properties : {};
    for (let [o, s] of Object.entries(t))
        iX(r[o]) ? a(r[o], s, [...i, o]) : !1 === e.additionalProperties ? n("level_editor_data_additional_property", [...i, o]) : iX(e.additionalProperties) && a(e.additionalProperties, s, [...i, o]);
} }; return a(e, t, []), r; }
function iQ(e, t) { let i = e, r = !1; for (let e of t) {
    if (!iX(i))
        return { readOnly: r };
    r ||= !0 === i.readOnly, i = "number" == typeof e ? i.items : iX(i.properties) && Object.hasOwn(i.properties, e) ? i.properties[e] : iX(i.additionalProperties) ? i.additionalProperties : void 0;
} return iX(i) ? { schema: i, readOnly: r || !0 === i.readOnly } : { readOnly: r }; }
let i6 = { titleKey: i1.z.string().optional(), descriptionKey: i1.z.string().optional(), minWidth: i1.z.number().positive().optional() }, i3 = i1.z.object({ kind: i1.z.enum(["circle", "rect", "diamond", "polygon"]), color: i1.z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/).optional(), width: i1.z.number().positive().max(4096).optional(), height: i1.z.number().positive().max(4096).optional(), points: i1.z.array(i1.z.tuple([i1.z.number().finite().min(-4096).max(4096), i1.z.number().finite().min(-4096).max(4096)])).min(3).max(128).optional() }).strict().refine(e => "polygon" !== e.kind || !!e.points, "level_editor_polygon_points"), i4 = i1.z.union([i1.z.string(), i1.z.object({ value: i1.z.union([i1.z.string(), i1.z.number().finite(), i1.z.boolean(), i1.z.null()]), titleKey: i1.z.string().optional() }).strict()]), i8 = { "split@1": i1.z.object({ ...i6, axis: i1.z.enum(["horizontal", "vertical"]).optional(), weights: i1.z.array(i1.z.number().positive()).max(256).optional() }).strict(), "stack@1": i1.z.object(i6).strict(), "tabs@1": i1.z.object(i6).strict(), "group@1": i1.z.object({ ...i6, collapsed: i1.z.boolean().optional() }).strict(), "toolbar@1": i1.z.object(i6).strict(), "collection@1": i1.z.object({ ...i6, collection: i1.z.string(), selection: i1.z.string(), labelField: i1.z.string().optional() }).strict(), "inspector@1": i1.z.object({ ...i6, fields: i1.z.array(i1.z.object({ binding: i1.z.string(), titleKey: i1.z.string().optional(), command: i1.z.string().optional() }).strict()).max(256) }).strict(), "palette@1": i1.z.object({ ...i6, brushes: i1.z.array(i4).min(1).max(256), tool: i1.z.string().optional() }).strict(), "grid2d@1": i1.z.object({ ...i6, origin: i1.z.literal("top-left").optional(), brushes: i1.z.array(i4).min(1).max(256).optional(), tool: i1.z.string().optional(), cellSize: i1.z.number().positive().max(256).optional() }).strict(), "objects2d@1": i1.z.object({ ...i6, collection: i1.z.string(), selection: i1.z.string(), labelField: i1.z.string().optional(), width: i1.z.number().positive().max(1e5).optional(), height: i1.z.number().positive().max(1e5).optional(), shape: i3.optional(), shapeVariants: i1.z.object({ field: i1.z.string(), values: i1.z.record(i1.z.string(), i3) }).strict().optional(), origin: i1.z.literal("top-left").optional(), unit: i1.z.string().optional() }).strict(), "paths2d@1": i1.z.object({ ...i6, collection: i1.z.string(), selection: i1.z.string(), width: i1.z.number().positive().max(1e5).optional(), height: i1.z.number().positive().max(1e5).optional(), labelField: i1.z.string().optional(), defaultNode: i1.z.record(i1.z.string(), i1.z.unknown()).optional(), defaultEdge: i1.z.record(i1.z.string(), i1.z.unknown()).optional() }).strict(), "objects3d@1": i1.z.object({ ...i6, collection: i1.z.string(), selection: i1.z.string(), labelField: i1.z.string().optional(), width: i1.z.number().positive().max(1e5).optional(), height: i1.z.number().positive().max(1e5).optional(), depth: i1.z.number().positive().max(1e5).optional(), plane: i1.z.enum(["xy", "xz", "yz"]).optional(), step: i1.z.number().positive().optional() }).strict(), "command@1": i1.z.object({ ...i6, command: i1.z.string(), input: i1.z.record(i1.z.string(), i1.z.unknown()).optional(), editInput: i1.z.boolean().optional() }).strict(), "extension-view@1": i1.z.object({ ...i6, extension: i1.z.string() }).strict(), "asset-picker@1": i1.z.object({ ...i6, mimeType: i1.z.string().optional(), resourceType: i1.z.string().optional() }).strict(), "preview@1": i1.z.object(i6).strict() }, i5 = [{ component: "split@1", children: !0, bindings: [], actions: [] }, { component: "stack@1", children: !0, bindings: [], actions: [] }, { component: "tabs@1", children: !0, bindings: [], actions: [] }, { component: "group@1", children: !0, bindings: [], actions: [] }, { component: "toolbar@1", children: !0, bindings: [], actions: [] }, { component: "collection@1", children: !1, bindings: [], actions: ["insert", "duplicate", "delete", "reorder"] }, { component: "inspector@1", children: !1, bindings: [], actions: [] }, { component: "palette@1", children: !1, bindings: [], actions: [] }, { component: "grid2d@1", children: !1, bindings: ["rows", "columns", "cells"], actions: ["paint"] }, { component: "objects2d@1", children: !1, bindings: ["x", "y", "rotation", "scaleX", "scaleY", "asset"], actions: ["transform", "duplicate", "delete"] }, { component: "paths2d@1", children: !1, bindings: [], actions: ["edit"] }, { component: "objects3d@1", children: !1, bindings: ["x", "y", "z", "rotationX", "rotationY", "rotationZ", "scaleX", "scaleY", "scaleZ", "asset"], actions: ["transform", "duplicate", "delete"] }, { component: "command@1", children: !1, bindings: [], actions: [] }, { component: "extension-view@1", children: !1, bindings: [], actions: [] }, { component: "asset-picker@1", children: !1, bindings: ["value"], actions: ["change"] }, { component: "preview@1", children: !1, bindings: [], actions: [] }];
function i9(e, t) { let i = [], r = (e, t) => i.push({ code: e, message: e, severity: "error", path: t }); if (!(0, i2.isLevelEditorJson)(e) || JSON.stringify(e).length > 1048576)
    return { ok: !1, diagnostics: [{ code: "level_editor_definition_budget", message: "level_editor_definition_budget", severity: "error" }] }; let n = i2.levelEditorDefinitionSchema.safeParse(e); if (!n.success)
    return { ok: !1, diagnostics: n.error.issues.slice(0, 128).map(e => ({ code: "level_editor_invalid_definition", message: e.message, severity: "error", path: e.path.map(e => "number" == typeof e ? e : String(e)) })) }; let a = n.data, o = (e, t) => "string" == typeof t && Object.hasOwn(e, t); for (let e of ["collections", "selections", "bindings", "commands"])
    Object.keys(a[e]).length > 2048 && r("level_editor_declaration_count", [e]); (!Object.keys(a.documents).length || Object.keys(a.documents).length > 32) && r("level_editor_document_count"); let s = Object.values(a.documents).map(e => e.path); for (let [e, n] of (new Set(s).size !== s.length && r("level_editor_duplicate_document_path"), Object.entries(a.documents)))
    (0, i0.isSoundDocumentPath)(n.path) && r("level_editor_reserved_document_protocol", ["documents", e]), (n.provider || ("yaml" === n.format ? /\.ya?ml$/.test(n.path) : /\.json5?$/.test(n.path))) && /\.json5?$/.test(n.schema) && (!n.provider || !n.format) || r("level_editor_unsupported_file_format", ["documents", e]), t && (Object.hasOwn(t, e) ? i.push(...iJ(t[e], e)) : r("level_editor_missing_schema", ["documents", e])); for (let [e, t] of Object.entries(a.selections))
    o(a.collections, t.collection) || r("level_editor_unknown_collection", ["selections", e]); let c = (e, i, n) => { if (o(a.documents, e.documentId) || r("level_editor_unknown_document", i), e.segments.forEach((t, o) => { if (!("item" in t))
    return; let s = a.selections[t.item.selection], c = s && a.collections[s.collection]; c ? ((c.idField !== t.item.key || c.documentId !== e.documentId || iZ(c.segments) !== iZ(e.segments.slice(0, o))) && r("level_editor_selection_scope_mismatch", [...i, o]), s.collection === n && r("level_editor_circular_selection", i)) : r("level_editor_unknown_selection", [...i, o]); }), t && Object.hasOwn(t, e.documentId)) {
    let a = iQ(t[e.documentId], e.segments.map(e => "field" in e ? e.field : 0));
    a.schema || r("level_editor_binding_schema_missing", i), n && a.schema?.type !== "array" && r("level_editor_collection_schema_type", i);
} }; for (let [e, t] of Object.entries(a.bindings))
    c(t, ["bindings", e]); for (let [e, t] of Object.entries(a.collections))
    c(t, ["collections", e], e); for (let [e, n] of Object.entries(a.commands)) {
    let s = ["commands", e];
    if ("target" in n && !o(a.bindings, n.target) && r("level_editor_unknown_binding", s), "collection" in n && !o(a.collections, n.collection) && r("level_editor_unknown_collection", s), "collection" in n && "collection.insert" !== n.operation) {
        let e = Object.entries(a.selections).filter(([, e]) => e.collection === n.collection);
        (n.selection ? a.selections[n.selection]?.collection !== n.collection : 1 !== e.length) && r("level_editor_command_selection_required", s);
    }
    if ("command.batch" === n.operation)
        for (let e of (i.push(...iJ(n.inputSchema)), n.steps))
            o(a.commands, e.commandId) || r("level_editor_unknown_command", s);
    if ("path.edit" === n.operation && (a.selections[n.selection]?.collection === n.collection && o(a.bindings, n.edges) || r("level_editor_path_binding", s), (3 !== new Set([n.edgeIdField, n.fromField, n.toField]).size || n.xField === n.yField || [n.xField, n.yField].includes(a.collections[n.collection]?.idField ?? "")) && r("level_editor_path_fields", s), a.bindings[n.edges]?.documentId !== a.collections[n.collection]?.documentId && r("level_editor_cross_document_command", s)), "grid.paint" === n.operation)
        for (let e of Object.values(n.dimensions))
            o(a.bindings, e) || r("level_editor_unknown_binding", s);
    if ("object.transform" === n.operation)
        for (let e of Object.values(n.bindings))
            o(a.bindings, e) || r("level_editor_unknown_binding", s);
    let c = "target" in n ? [n.target, ..."grid.paint" === n.operation ? Object.values(n.dimensions) : []] : "object.transform" === n.operation ? Object.values(n.bindings) : [];
    if (new Set(c.map(e => a.bindings[e]?.documentId).filter(Boolean)).size > 1 && r("level_editor_cross_document_command", s), "object.transform" === n.operation && new Set(c.map(e => iZ(a.bindings[e]))).size !== c.length && r("level_editor_overlapping_transform", s), t)
        for (let e of c) {
            let i = a.bindings[e];
            if (!i)
                continue;
            let o = iQ(t[i.documentId], i.segments.map(e => "field" in e ? e.field : 0)).schema, c = "field.set" === n.operation ? ["number", "integer", "string", "boolean", "null"] : "grid.paint" === n.operation && e === n.target ? ["array"] : ["number", "integer"];
            o && !c.includes(o.type) && r("level_editor_command_binding_type", s);
        }
} let d = new Map, l = new Set, u = e => { let t = d.get(e); if (t)
    return t; if (l.has(e))
    return r("level_editor_command_cycle", ["commands", e]), { depth: 9, cost: 65 }; if (l.size > 8)
    return r("level_editor_batch_budget", ["commands", e]), { depth: 9, cost: 65 }; l.add(e); let i = a.commands[e], n = 0, o = 1; if (i?.operation === "command.batch") {
    for (let e of (o = 0, i.steps)) {
        let t = u(e.commandId);
        n = Math.max(n, t.depth + 1), o = Math.min(65, o + t.cost);
    }
    (n > 8 || o > 64) && r("level_editor_batch_budget", ["commands", e]);
} l.delete(e); let s = { depth: n, cost: o }; return d.set(e, s), s; }; for (let e of Object.keys(a.commands))
    u(e); for (let [e, t] of Object.entries(a.extensions?.views ?? {}))
    (!/\.html?$/.test(t.entry) || t.documents.some(e => !o(a.documents, e)) || t.commands.some(e => !o(a.commands, e))) && r("level_editor_extension_contract", ["extensions", "views", e]); new Set(a.extensions?.validators?.map(e => e.id)).size !== (a.extensions?.validators?.length ?? 0) && r("level_editor_duplicate_validator"); let f = new Set, h = 0, p = (e, t = 0) => { t > 16 ? r("level_editor_condition_budget") : "conditions" in e ? e.conditions.forEach(e => p(e, t + 1)) : "condition" in e ? p(e.condition, t + 1) : ("binding" in e.source ? o(a.bindings, e.source.binding) : o(a.selections, e.source.selection)) || r("level_editor_condition_source"); }, m = (e, t) => { if (++h > 256 || t > 16)
    return void r("level_editor_view_budget"); f.has(e.id) && r("level_editor_duplicate_component_id", ["view", e.id]), f.add(e.id), e.when && p(e.when), e.enabledWhen && p(e.enabledWhen); let i = i5.find(t => t.component === e.component); if (!i)
    return void r("level_editor_unknown_component", ["view", e.id]); for (let [t, n] of (e.children?.length && !i.children && r("level_editor_component_children", ["view", e.id]), i8[e.component].safeParse(e.props ?? {}).success || r("level_editor_component_props", ["view", e.id]), "split@1" === e.component && Array.isArray(e.props?.weights) && e.props.weights.length !== (e.children?.length ?? 0) && r("level_editor_split_weights", ["view", e.id]), Object.entries(e.bind ?? {})))
    i.bindings.includes(t) || r("level_editor_unknown_binding_slot", ["view", e.id, t]), o(a.bindings, n) || r("level_editor_unknown_binding", ["view", e.id, t]); for (let [t, n] of Object.entries(e.actions ?? {})) {
    i.actions.includes(t) || r("level_editor_unknown_component_event", ["view", e.id, t]), o(a.commands, n) || r("level_editor_unknown_command", ["view", e.id, t]);
    let s = a.commands[n], c = "edit" === t ? "path.edit" : "paint" === t ? "grid.paint" : "transform" === t ? "object.transform" : "change" === t ? "field.set" : `collection.${t}`;
    s && s.operation !== c && r("level_editor_component_command_type", ["view", e.id, t]), s && "collection" in s && s.collection !== e.props?.collection && r("level_editor_component_command_target", ["view", e.id, t]), s && "collection" in s && "collection.insert" !== s.operation && (s.selection ?? Object.entries(a.selections).find(([, e]) => e.collection === s.collection)?.[0]) !== e.props?.selection && r("level_editor_component_command_selection", ["view", e.id, t]), s?.operation === "grid.paint" && (s.target !== e.bind?.cells || s.dimensions.rows !== e.bind?.rows || s.dimensions.columns !== e.bind?.columns) && r("level_editor_component_command_target", ["view", e.id, t]), s?.operation === "field.set" && s.target !== e.bind?.value && r("level_editor_component_command_target", ["view", e.id, t]), s?.operation === "object.transform" && Object.entries(s.bindings).some(([t, i]) => e.bind?.[t] !== i) && r("level_editor_component_command_target", ["view", e.id, t]);
} if (["collection@1", "objects2d@1", "objects3d@1", "paths2d@1"].includes(e.component) && (o(a.collections, e.props?.collection) && o(a.selections, e.props?.selection) ? a.selections[e.props.selection].collection !== e.props.collection && r("level_editor_selection_scope_mismatch", ["view", e.id]) : r("level_editor_component_collection_required", ["view", e.id])), "command@1" !== e.component || o(a.commands, e.props?.command) || r("level_editor_unknown_command", ["view", e.id]), "extension-view@1" !== e.component || o(a.extensions?.views ?? {}, e.props?.extension) || r("level_editor_extension_missing", ["view", e.id]), "paths2d@1" !== e.component || e.actions?.edit || r("level_editor_path_command_required", ["view", e.id]), "objects3d@1" === e.component)
    for (let t of ["x", "y", "z"])
        e.bind?.[t] || r("level_editor_object_binding_required", ["view", e.id, t]); if ("grid2d@1" === e.component)
    for (let t of ["rows", "columns", "cells"])
        e.bind?.[t] || r("level_editor_grid_binding_required", ["view", e.id, t]); if ("inspector@1" === e.component)
    if (Array.isArray(e.props?.fields)) {
        for (let t of e.props.fields)
            if (!t || "object" != typeof t || Array.isArray(t) || !o(a.bindings, t.binding) || void 0 !== t.command && !o(a.commands, t.command))
                r("level_editor_invalid_inspector_field", ["view", e.id]);
            else if ("string" == typeof t.command) {
                let i = a.commands[t.command];
                (i?.operation !== "field.set" || i.target !== t.binding) && r("level_editor_component_command_target", ["view", e.id]);
            }
    }
    else
        r("level_editor_inspector_fields_required", ["view", e.id]); for (let i of e.children ?? [])
    m(i, t + 1); }; return m(a.view, 0), i.length ? { ok: !1, diagnostics: i } : { ok: !0, definition: a, diagnostics: i }; }
var i7 = p;
let re = e => "string" == typeof e ? e.length > 0 && e.length <= 128 : "number" == typeof e && Number.isFinite(e), rt = iZ;
function ri(e, t, i, r) { if (!Array.isArray(t))
    throw new i7.LevelEditorError("level_editor_path_edges"); let n = new Set(e.map(e => rt(e[i]))), a = new Set, o = new Set; for (let t of e)
    if ("number" != typeof t[r.xField] || "number" != typeof t[r.yField] || !Number.isFinite(t[r.xField]) || !Number.isFinite(t[r.yField]))
        throw new i7.LevelEditorError("level_editor_path_coordinate"); for (let e of t) {
    if (!(0, i7.isLevelEditorJson)(e) || !e || Array.isArray(e) || "object" != typeof e || !re(e[r.edgeIdField]))
        throw new i7.LevelEditorError("level_editor_path_edge_identity");
    let t = rt(e[r.fromField]), i = rt(e[r.toField]), s = rt(e[r.edgeIdField]);
    if (!n.has(t) || !n.has(i))
        throw new i7.LevelEditorError("level_editor_path_dangling_edge");
    if (t === i && !r.allowSelfLoops)
        throw new i7.LevelEditorError("level_editor_path_self_loop");
    let c = JSON.stringify(!1 === r.directed ? [t, i].sort() : [t, i]);
    if (a.has(s) || !r.allowParallelEdges && o.has(c))
        throw new i7.LevelEditorError("level_editor_path_duplicate_edge");
    a.add(s), o.add(c);
} if (r.acyclic) {
    let e = new Map;
    t.forEach((t, i) => { let n = rt(t[r.fromField]), a = rt(t[r.toField]); e.set(n, [...e.get(n) ?? [], { to: a, edge: i }]), !1 === r.directed && e.set(a, [...e.get(a) ?? [], { to: n, edge: i }]); });
    let i = new Set, a = new Set;
    for (let t of n) {
        if (i.has(t))
            continue;
        let n = [{ id: t, parentEdge: -1, exit: !1 }];
        for (; n.length;) {
            let t = n.pop();
            if (t.exit) {
                a.delete(t.id), i.add(t.id);
                continue;
            }
            if (a.has(t.id))
                throw new i7.LevelEditorError("level_editor_path_cycle");
            if (!i.has(t.id)) {
                for (let o of (a.add(t.id), n.push({ ...t, exit: !0 }), e.get(t.id) ?? []))
                    if (!1 !== r.directed || o.edge !== t.parentEdge) {
                        if (a.has(o.to) || !1 === r.directed && i.has(o.to))
                            throw new i7.LevelEditorError("level_editor_path_cycle");
                        i.has(o.to) || n.push({ id: o.to, parentEdge: o.edge, exit: !1 });
                    }
            }
        }
    }
} }
function rr(e, t, i, r, n, a) { ri(e, t, i, r); let o = structuredClone(e), s = structuredClone(t), c = o.findIndex(e => e[i] === a); if ("insert" === n.action)
    o.push(structuredClone(n.item));
else if ("connect" === n.action)
    s.push(structuredClone(n.item));
else if ("disconnect" === n.action) {
    let e = s.findIndex(e => e[r.edgeIdField] === n.edgeId);
    if (e < 0)
        throw new i7.LevelEditorError("level_editor_target_missing");
    s.splice(e, 1);
}
else {
    if (c < 0)
        throw new i7.LevelEditorError("level_editor_target_missing");
    if ("move" === n.action)
        o[c][r.xField] = n.x, o[c][r.yField] = n.y;
    else {
        if (s.filter(e => e[r.fromField] === a || e[r.toField] === a).length && "cascade" !== r.deletePolicy)
            throw new i7.LevelEditorError("level_editor_path_node_connected");
        o.splice(c, 1);
        for (let e = s.length - 1; e >= 0; e--)
            (s[e][r.fromField] === a || s[e][r.toField] === a) && s.splice(e, 1);
    }
} let d = o.map(e => e[i]); if (d.some(e => !re(e)) || new Set(d.map(rt)).size !== d.length)
    throw new i7.LevelEditorError("level_editor_duplicate_item_identity"); return ri(o, s, i, r), { nodes: o, edges: s }; }
var rn = n, ra = p;
let ro = (e, t) => !!e && "object" == typeof e && Object.hasOwn(e, t), rs = rn.z.union([rn.z.string().min(1).max(128), rn.z.number().finite()]);
function rc(e, t) { if (!Array.isArray(e))
    throw new ra.LevelEditorError("level_editor_collection_not_array"); let i = new Set; for (let r of e) {
    if (!r || "object" != typeof r || Array.isArray(r) || !rs.safeParse(r[t]).success)
        throw new ra.LevelEditorError("level_editor_invalid_item_identity");
    let e = iZ(r[t]);
    if (i.has(e))
        throw new ra.LevelEditorError("level_editor_duplicate_item_identity");
    i.add(e);
} return e; }
function rd(e, t, i, r) { if (!Object.hasOwn(t, i.documentId) || !(0, ra.isLevelEditorJson)(t[i.documentId]))
    throw new ra.LevelEditorError("level_editor_document_missing"); let n = t[i.documentId], a = []; for (let t of i.segments)
    if ("field" in t) {
        if (["__proto__", "prototype", "constructor"].includes(t.field) || !ro(n, t.field) || Array.isArray(n))
            throw new ra.LevelEditorError("level_editor_binding_missing", [...a, t.field]);
        n = n[t.field], a.push(t.field);
    }
    else {
        let i = Object.hasOwn(e.selections, t.item.selection) ? e.selections[t.item.selection] : void 0, o = i && Object.hasOwn(e.collections, i.collection) ? e.collections[i.collection] : void 0;
        if (!o || o.idField !== t.item.key)
            throw new ra.LevelEditorError("level_editor_selection_scope_mismatch", a);
        let s = Object.hasOwn(r, t.item.selection) ? r[t.item.selection] : void 0;
        if (void 0 === s)
            throw new ra.LevelEditorError("level_editor_selection_empty", a);
        let c = rc(n, t.item.key), d = c.findIndex(e => e[t.item.key] === s);
        if (-1 === d)
            throw new ra.LevelEditorError("level_editor_target_missing", a);
        n = c[d], a.push(d);
    } return { documentId: i.documentId, path: a, value: n }; }
function rl(e, t, i, r) { let n = Object.hasOwn(e.bindings, i) ? e.bindings[i] : void 0; if (!n)
    throw new ra.LevelEditorError("level_editor_unknown_binding"); return rd(e, t, n, r); }
function ru(e, t, i, r) { let n = Object.hasOwn(e.collections, i) ? e.collections[i] : void 0; if (!n)
    throw new ra.LevelEditorError("level_editor_unknown_collection"); let a = rd(e, t, n, r); return { ...a, value: rc(a.value, n.idField) }; }
function rf(e, t, i, r) { let n; if ("conditions" in e)
    return "all" === e.op ? e.conditions.every(e => rf(e, t, i, r)) : e.conditions.some(e => rf(e, t, i, r)); if ("condition" in e)
    return !rf(e.condition, t, i, r); try {
    n = "binding" in e.source ? rl(t, i, e.source.binding, r).value : r[e.source.selection];
}
catch (e) {
    if (!(e instanceof ra.LevelEditorError))
        throw e;
    n = void 0;
} return "exists" === e.op ? void 0 !== n : "eq" === e.op ? n === e.value : e.values.some(e => e === n); }
function rh(e, t) { let i = []; for (let r of Object.values(e.collections)) {
    let e = [{ value: t[r.documentId], path: [] }];
    for (let t of r.segments)
        e = e.flatMap(e => { if ("field" in t) {
            if (!ro(e.value, t.field) || Array.isArray(e.value))
                throw new ra.LevelEditorError("level_editor_binding_missing", [...e.path, t.field]);
            return [{ value: e.value[t.field], path: [...e.path, t.field] }];
        } return rc(e.value, t.item.key).map((t, i) => ({ value: t, path: [...e.path, i] })); });
    for (let t of e)
        rc(t.value, r.idField), i.push({ documentId: r.documentId, path: t.path, idField: r.idField });
} return i; }
function rp(e, t, i, r, n, a = []) { if (!e || "object" != typeof e || Array.isArray(e) || void 0 === t)
    return; let o = e; if (!0 === o.readOnly) {
    if (iZ(t) !== iZ(i))
        throw new ra.LevelEditorError("level_editor_readonly", a);
    return;
} if (Array.isArray(t)) {
    let e = Array.isArray(i) ? i : [], s = n.find(e => e.documentId === r && e.path.length === a.length && e.path.every((e, t) => a[t] === e));
    if (s) {
        let i = new Map(rc(t, s.idField).map(e => [iZ(e[s.idField]), e]));
        rc(e, s.idField).forEach((e, t) => { let c = i.get(iZ(e[s.idField])); c && rp(o.items, c, e, r, n, [...a, t]); });
    }
    else
        t.forEach((t, i) => rp(o.items, t, e[i], r, n, [...a, i]));
    return;
} if (!t || "object" != typeof t)
    return; let s = t, c = i && "object" == typeof i && !Array.isArray(i) ? i : {}, d = o.properties && "object" == typeof o.properties && !Array.isArray(o.properties) ? o.properties : {}; for (let e of Object.keys(s))
    rp(Object.hasOwn(d, e) ? d[e] : o.additionalProperties, s[e], Object.hasOwn(c, e) ? c[e] : void 0, r, n, [...a, e]); }
function rm(e, t, i) { let r = []; for (let n of Object.keys(e.documents))
    (0, ra.isLevelEditorJson)(t[n]) ? i && r.push(...iY(i[n], t[n], n)) : r.push({ code: "level_editor_invalid_data_json", message: "level_editor_invalid_data_json", severity: "error", documentId: n }); if (r.length)
    return r; try {
    for (let i of (rh(e, t), Object.values(e.commands))) {
        if ("grid.paint" !== i.operation && "path.edit" !== i.operation)
            continue;
        let r = "grid.paint" === i.operation ? e.bindings[i.target] : e.collections[i.collection], n = [{ value: t[r.documentId], selection: {} }];
        for (let e of r.segments)
            n = n.flatMap(t => { if ("field" in e) {
                if (!ro(t.value, e.field))
                    throw new ra.LevelEditorError("level_editor_binding_missing");
                return [{ value: t.value[e.field], selection: t.selection }];
            } return rc(t.value, e.item.key).map(i => ({ value: i, selection: { ...t.selection, [e.item.selection]: i[e.item.key] } })); });
        for (let r of n) {
            if ("path.edit" === i.operation) {
                let n = e.collections[i.collection], a = rc(r.value, n.idField), o = rl(e, t, i.edges, r.selection).value;
                ri(a, o, n.idField, i);
                continue;
            }
            let n = rl(e, t, i.dimensions.rows, r.selection).value, a = rl(e, t, i.dimensions.columns, r.selection).value;
            if ("number" != typeof n || !Number.isInteger(n) || n < 1 || "number" != typeof a || !Number.isInteger(a) || a < 1 || !Array.isArray(r.value) || r.value.length !== n || r.value.some(e => !Array.isArray(e) || e.length !== a))
                throw new ra.LevelEditorError("level_editor_grid_dimensions");
        }
    }
}
catch (e) {
    if (!(e instanceof ra.LevelEditorError))
        throw e;
    r.push({ code: e.code, message: e.code, severity: "error", path: e.path });
} return r; }
function rb(e, t, i, r) { try {
    return ry(e, t, i, r);
}
catch (e) {
    if (e instanceof rn.z.ZodError)
        throw new ra.LevelEditorError("level_editor_invalid_command_input", e.issues[0]?.path.map(e => "number" == typeof e ? e : String(e)));
    throw e;
} }
function rg(e, t, i, r, n) { if (!(0, ra.isLevelEditorJson)(i.before) || !(0, ra.isLevelEditorJson)(i.after))
    throw new ra.LevelEditorError("level_editor_history_invalid"); let a = rb(e, { ...t, [i.documentId]: i.before }, i.command, n); if (a.documentId !== i.documentId || iZ(a.data) !== iZ(i.after))
    throw new ra.LevelEditorError("level_editor_history_invalid"); let o = "undo" === r ? i.after : i.before, s = structuredClone("undo" === r ? i.before : i.after); if (iZ(t[i.documentId]) !== iZ(o))
    throw new ra.LevelEditorError("level_editor_history_conflict"); let c = { ...t, [i.documentId]: s }, d = rm(e, c, n); if (d.length)
    throw new ra.LevelEditorError(d[0].code, d[0].path); n && rp(n[i.documentId], t[i.documentId], s, i.documentId, rh(e, c)); let l = a.changes.map(e => { let t = s; for (let i of e.path) {
    if (!ro(t, i))
        throw new ra.LevelEditorError("level_editor_history_invalid");
    t = t[i];
} if (!(0, ra.isLevelEditorJson)(t))
    throw new ra.LevelEditorError("level_editor_history_invalid"); return { path: [...e.path], op: "set", value: structuredClone(t) }; }); return { documentId: i.documentId, data: s, changes: l }; }
function ry(e, t, i, r) { let n, a, o = i9(e, r); if (!o.ok)
    throw new ra.LevelEditorError(o.diagnostics[0].code, o.diagnostics[0].path); let s = o.definition; if (!(0, ra.isLevelEditorJson)(i) || new TextEncoder().encode(JSON.stringify(i)).byteLength > ra.LEVEL_EDITOR_TRANSACTION_MAX_BYTES)
    throw new ra.LevelEditorError("level_editor_transaction_budget"); let c = ra.levelEditorCommandInvocationSchema.parse(i), d = Object.hasOwn(s.commands, c.commandId) ? s.commands[c.commandId] : void 0; if (!d)
    throw new ra.LevelEditorError("level_editor_unknown_command"); for (let e of Object.keys(s.documents)) {
    if (!(0, ra.isLevelEditorJson)(t[e]))
        throw new ra.LevelEditorError("level_editor_invalid_data_json");
    if (r) {
        let i = iY(r[e], t[e], e);
        if (i.length)
            throw new ra.LevelEditorError(i[0].code, i[0].path);
    }
} let l = rh(s, t), u = [], f = (e, i = !1) => { if (n && e.documentId !== n)
    throw new ra.LevelEditorError("level_editor_cross_document_command"); if (r && iQ(r[e.documentId], e.path).readOnly)
    throw new ra.LevelEditorError("level_editor_readonly", e.path); if (!i && l.some(t => t.documentId === e.documentId && e.path.length === t.path.length + 2 && t.path.every((t, i) => e.path[i] === t) && e.path.at(-1) === t.idField))
    throw new ra.LevelEditorError("level_editor_identity_immutable", e.path); n || (a = structuredClone(t[n = e.documentId])); }, h = (e, t, i = !1) => { f(e, i); let r = a; for (let t of e.path.slice(0, -1)) {
    if (!ro(r, t))
        throw new ra.LevelEditorError("level_editor_target_missing", e.path);
    r = r[t];
} let n = e.path.at(-1); if (!ro(r, n))
    throw new ra.LevelEditorError("level_editor_target_missing", e.path); r[n] = structuredClone(t), u.push({ path: e.path, op: "set", value: structuredClone(t) }); }, p = e => rl(s, t, e, c.selection); if ("field.set" === d.operation) {
    let e = ra.levelEditorCommandInputSchemas["field.set"].parse(c.input);
    if (!(0, ra.isLevelEditorJson)(e.value) || null !== e.value && "object" == typeof e.value)
        throw new ra.LevelEditorError("level_editor_field_requires_primitive");
    h(p(d.target), e.value);
}
else if ("grid.paint" === d.operation) {
    let e = ra.levelEditorCommandInputSchemas["grid.paint"].parse(c.input), t = p(d.target), i = p(d.dimensions.rows).value, r = p(d.dimensions.columns).value;
    if ("number" != typeof i || "number" != typeof r || !Number.isInteger(i) || !Number.isInteger(r) || i < 1 || r < 1 || !Array.isArray(t.value) || t.value.length !== i || t.value.some(e => !Array.isArray(e) || e.length !== r))
        throw new ra.LevelEditorError("level_editor_grid_dimensions");
    let n = new Set;
    for (let a of e.cells) {
        if (a.row >= i || a.column >= r)
            throw new ra.LevelEditorError("level_editor_grid_out_of_bounds");
        if (!(0, ra.isLevelEditorJson)(a.value) || !d.values.some(e => iZ(e) === iZ(a.value)))
            throw new ra.LevelEditorError("level_editor_grid_value");
        let e = `${a.row}:${a.column}`;
        if (n.has(e))
            throw new ra.LevelEditorError("level_editor_duplicate_cell");
        n.add(e), h({ ...t, path: [...t.path, a.row, a.column] }, a.value);
    }
}
else if ("path.edit" === d.operation) {
    let e = ra.levelEditorCommandInputSchemas["path.edit"].parse(c.input), i = s.collections[d.collection], r = ru(s, t, d.collection, c.selection), n = p(d.edges), a = rr(r.value, n.value, i.idField, d, e, c.selection[d.selection]);
    iZ(r.value) !== iZ(a.nodes) && h(r, a.nodes, !0), iZ(n.value) !== iZ(a.edges) && h(n, a.edges);
}
else if ("command.batch" === d.operation) {
    if (iY(d.inputSchema, c.input).length)
        throw new ra.LevelEditorError("level_editor_invalid_command_input");
    let e = rv(s, t, d.steps.map(e => ({ commandId: e.commandId, selection: c.selection, input: Object.fromEntries(Object.entries(e.input).map(([e, t]) => { if ("input" in t && !Object.hasOwn(c.input, t.input))
            throw new ra.LevelEditorError("level_editor_command_input_missing"); return [e, "input" in t ? c.input[t.input] : t.value]; })) })), r);
    if (1 !== e.results.length)
        throw new ra.LevelEditorError("level_editor_cross_document_command");
    return e.results[0];
}
else if ("object.transform" === d.operation) {
    let e = ra.levelEditorCommandInputSchemas["object.transform"].parse(c.input);
    if (!Object.keys(e).length)
        throw new ra.LevelEditorError("level_editor_empty_transform");
    for (let [t, i] of Object.entries(e)) {
        let e = d.bindings[t];
        if (!e)
            throw new ra.LevelEditorError("level_editor_unsupported_transform");
        let r = p(e);
        if ("number" != typeof r.value)
            throw new ra.LevelEditorError("level_editor_transform_type");
        h(r, i);
    }
}
else {
    let e = s.collections[d.collection], i = ru(s, t, d.collection, c.selection), r = structuredClone(rc(i.value, e.idField)), n = d.selection ?? Object.entries(s.selections).find(([, e]) => e.collection === d.collection)?.[0], a = n && c.selection[n], o = r.findIndex(t => t[e.idField] === a);
    if ("collection.insert" !== d.operation && o < 0)
        throw new ra.LevelEditorError("level_editor_target_missing");
    if ("collection.duplicate" === d.operation) {
        let { newId: t } = ra.levelEditorCommandInputSchemas["collection.duplicate"].parse(c.input), i = structuredClone(r[o]);
        i[e.idField] = t, r.splice(o + 1, 0, i);
    }
    else if ("collection.delete" === d.operation)
        ra.levelEditorCommandInputSchemas["collection.delete"].parse(c.input), r.splice(o, 1);
    else if ("collection.insert" === d.operation) {
        let t = ra.levelEditorCommandInputSchemas["collection.insert"].parse(c.input);
        if (!(0, ra.isLevelEditorJson)(t.item) || !t.item || "object" != typeof t.item || Array.isArray(t.item))
            throw new ra.LevelEditorError("level_editor_invalid_item");
        let i = void 0 === t.beforeId ? r.length : r.findIndex(i => i[e.idField] === t.beforeId);
        if (i < 0)
            throw new ra.LevelEditorError("level_editor_target_missing");
        r.splice(i, 0, t.item);
    }
    else {
        let { beforeId: t } = ra.levelEditorCommandInputSchemas["collection.reorder"].parse(c.input);
        if (t === a)
            throw new ra.LevelEditorError("level_editor_reorder_same_target");
        let [i] = r.splice(o, 1), n = null == t ? r.length : r.findIndex(i => i[e.idField] === t);
        if (n < 0)
            throw new ra.LevelEditorError("level_editor_target_missing");
        r.splice(n, 0, i);
    }
    rc(r, e.idField), h(i, r, !0);
} if (!n || void 0 === a || !u.length)
    throw new ra.LevelEditorError("level_editor_empty_command"); let m = { ...t, [n]: a }, b = rm(s, m, r); if (b.length)
    throw new ra.LevelEditorError(b[0].code, b[0].path); return r && rp(r[n], t[n], a, n, rh(s, m)), { documentId: n, data: a, changes: u }; }
function rv(e, t, i, r) { if (!i.length || i.length > 64)
    throw new ra.LevelEditorError("level_editor_batch_budget"); let n = { ...t }, a = new Map, o = 0, s = i9(e, r); if (!s.ok)
    throw new ra.LevelEditorError(s.diagnostics[0].code); let c = (t, i = 0) => { if (i > 8)
    throw new ra.LevelEditorError("level_editor_batch_budget"); let r = e.commands[t.commandId]; if (r?.operation !== "command.batch")
    return [t]; if (iY(r.inputSchema, t.input).length)
    throw new ra.LevelEditorError("level_editor_invalid_command_input"); let n = []; for (let e of r.steps) {
    let r = {};
    for (let [i, n] of Object.entries(e.input)) {
        if ("input" in n && !Object.hasOwn(t.input, n.input))
            throw new ra.LevelEditorError("level_editor_command_input_missing");
        r[i] = "input" in n ? t.input[n.input] : n.value;
    }
    if (n.push(...c({ commandId: e.commandId, selection: t.selection, input: r }, i + 1)), n.length > 64)
        throw new ra.LevelEditorError("level_editor_batch_budget");
} return n; }, d = i.flatMap(e => c(e)); if (d.length > 64)
    throw new ra.LevelEditorError("level_editor_batch_budget"); for (let t of d) {
    let i = rb(e, n, t, r);
    if ((o += i.changes.length) > 2048)
        throw new ra.LevelEditorError("level_editor_batch_budget");
    n = { ...n, [i.documentId]: i.data };
    let s = a.get(i.documentId), c = [...s?.changes ?? [], ...i.changes], d = c.filter((e, t) => !c.some((i, r) => r !== t && i.path.length <= e.path.length && i.path.every((t, i) => e.path[i] === t) && (i.path.length < e.path.length || r < t)));
    a.set(i.documentId, { ...i, changes: d.map(e => { let t = i.data; for (let i of e.path) {
            if (!ro(t, i))
                throw new ra.LevelEditorError("level_editor_target_missing");
            t = t[i];
        } return { path: e.path, op: "set", value: structuredClone(t) }; }) });
} let l = rm(e, n, r); if (l.length)
    throw new ra.LevelEditorError(l[0].code, l[0].path); if (r) {
    let i = rh(e, n);
    for (let e of a.keys())
        rp(r[e], t[e], n[e], e, i);
} return { results: [...a.values()] }; }
function r_(e, t, i, r, n) { let a = i.documents.map(e => e.documentId); if (!a.length || new Set(a).size !== a.length || i.documents.some(e => !(0, ra.isLevelEditorJson)(e.before) || !(0, ra.isLevelEditorJson)(e.after)))
    throw new ra.LevelEditorError("level_editor_history_invalid"); let o = rv(e, { ...t, ...Object.fromEntries(i.documents.map(e => [e.documentId, e.before])) }, i.commands, n); if (o.results.length !== a.length || o.results.some(e => iZ(e.data) !== iZ(i.documents.find(t => t.documentId === e.documentId)?.after)))
    throw new ra.LevelEditorError("level_editor_history_invalid"); let s = { ...t }; for (let e of i.documents) {
    if (iZ(t[e.documentId]) !== iZ("undo" === r ? e.after : e.before))
        throw new ra.LevelEditorError("level_editor_history_conflict");
    s[e.documentId] = structuredClone("undo" === r ? e.before : e.after);
} let c = rm(e, s, n); if (c.length)
    throw new ra.LevelEditorError(c[0].code, c[0].path); let d = rh(e, s); return { results: o.results.map(e => { let i = s[e.documentId]; return n && rp(n[e.documentId], t[e.documentId], i, e.documentId, d), { documentId: e.documentId, data: i, changes: e.changes.map(e => { let t = i; for (let i of e.path) {
            if (!ro(t, i))
                throw new ra.LevelEditorError("level_editor_history_invalid");
            t = t[i];
        } return { path: e.path, op: "set", value: structuredClone(t) }; }) }; }) }; }
let d7 = 0x46546c67, le = 0x4e4f534a, lt = 5130562, li = 0x4000000, lr = e => 4 * Math.ceil(e / 4);
function ln(e) { let t = new DataView(e.buffer, e.byteOffset, e.byteLength); if (e.byteLength >= 12 && t.getUint32(0, !0) === d7) {
    let i, r;
    if (2 !== t.getUint32(4, !0) || t.getUint32(8, !0) !== e.byteLength)
        throw Error("invalid_model");
    let n = [];
    for (let a = 12; a < e.byteLength;) {
        if (a + 8 > e.byteLength)
            throw Error("invalid_model");
        let o = t.getUint32(a, !0), s = t.getUint32(a + 4, !0);
        if (a += 8, o % 4 || a + o > e.byteLength)
            throw Error("invalid_model");
        if (s === le) {
            if (i || 20 !== a)
                throw Error("invalid_model");
            i = JSON.parse(new TextDecoder().decode(e.subarray(a, a + o)).replace(/\0+$/, ""));
        }
        else if (s === lt) {
            if (!i || r)
                throw Error("invalid_model");
            r = e.subarray(a, a + o);
        }
        else
            n.push({ type: s, bytes: e.subarray(a, a + o) });
        a += o;
    }
    if (!i)
        throw Error("invalid_model");
    return { document: i, binary: r, extraChunks: n };
} return { document: JSON.parse(new TextDecoder().decode(e)) }; }
function la(e, t) { let i; if ("string" != typeof e || !e || e !== e.trim() || /[\\\x00-\x1f]/.test(e) || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(e))
    throw Error("invalid_model_resource"); try {
    i = decodeURIComponent(e.split(/[?#]/, 1)[0]);
}
catch {
    throw Error("invalid_model_resource");
} if (!i || i.startsWith("/") || /[\\\x00-\x1f]/.test(i) || /%(?:2e|2f|5c|00)/i.test(i))
    throw Error("invalid_model_resource"); let r = t.split("/").slice(0, -1); for (let e of i.split("/"))
    if (".." === e) {
        if (!r.length)
            throw Error("invalid_model_resource");
        r.pop();
    }
    else
        e && "." !== e && r.push(e); if (!r.length || r.some(e => [".git", ".playcraft", ".ssh", "node_modules"].includes(e) || ".env" === e || e.startsWith(".env.")))
    throw Error("invalid_model_resource"); return r.join("/"); }
function lo(e) { let t, i = /^data:([^,]*),(.*)$/s.exec(e); if (!i)
    throw Error("invalid_model_resource"); if (i[2].length > 4 * li / 3 + 4)
    throw Error("asset_too_large"); try {
    if (/;base64$/i.test(i[1])) {
        let e = i[2];
        if (e.length % 4 || /[^A-Za-z0-9+/=]/.test(e) || !/^[^=]*={0,2}$/.test(e))
            throw Error();
        t = Uint8Array.from(atob(e), e => e.charCodeAt(0));
    }
    else
        t = new TextEncoder().encode(decodeURIComponent(i[2]));
}
catch {
    throw Error("invalid_model_resource");
} return { bytes: t, mimeType: i[1].split(";")[0] ?? "" }; }
function ls(e, t = "") { let i = t.split(";")[0].toLowerCase(); if (i.startsWith("image/"))
    return i; let r = e.split(/[?#]/)[0].split(".").pop()?.toLowerCase(), n = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", ktx2: "image/ktx2", avif: "image/avif" }; if (r && n[r])
    return n[r]; throw Error("invalid_model_image"); }
async function lc(e) { if (e.signal?.throwIfAborted(), e.bytes.byteLength > li)
    throw Error("asset_too_large"); let t = e.bytes.slice(), { document: i, binary: r, extraChunks: n = [] } = ln(t); if (i.asset?.version !== "2.0")
    throw Error("invalid_model"); let a = t.byteLength >= 12 && new DataView(t.buffer).getUint32(0, !0) === d7 && [...i.buffers ?? [], ...i.images ?? []].every(e => !e.uri || /^data:/i.test(e.uri)), o = new Set([...Array.isArray(i.extensionsUsed) ? i.extensionsUsed : [], ...Array.isArray(i.extensionsRequired) ? i.extensionsRequired : []]); if (!e.preserveCompression && ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu"].some(e => o.has(e)))
    throw Error("model_source_compression_unsupported"); let s = async (t) => { e.signal?.throwIfAborted(); let i = await e.digestBytes(t); if (e.signal?.throwIfAborted(), !/^[a-f0-9]{64}$/.test(i))
    throw Error("model_source_digest_invalid"); return i; }, c = new Map([[e.path, await s(t)]]), d = t.byteLength, l = new Map, u = t => { if (/^data:/i.test(t))
    return Promise.resolve(lo(t)); let i = /^(?:https?:\/\/|\/\/|blob:)/i.test(t); if (i && !e.allowRemoteResources)
    throw Error("model_source_remote_requires_import"); let r = i ? t : la(t, e.path), n = l.get(r); return n || (n = (async () => { e.signal?.throwIfAborted(); let n = await e.readDependency(t); if (e.signal?.throwIfAborted(), !n.path || !i && n.path !== r || n.bytes.byteLength > li)
    throw Error("invalid_model_resource"); if ((d += n.bytes.byteLength) > 2 * li || c.size >= 256)
    throw Error("asset_too_large"); let a = await s(n.bytes); if (c.has(n.path) && c.get(n.path) !== a)
    throw Error("model_source_dependency_changed"); return c.set(n.path, a), { bytes: n.bytes.slice(), mimeType: n.mimeType }; })(), l.set(r, n)), n; }, f = i.buffers ?? [], h = i.bufferViews ?? [], p = [], m = new Map, b = [], g = [], y = 0, v = e => { let t = y; if ((y += lr(e.byteLength)) > li)
    throw Error("asset_too_large"); return g.push(e), t; }; for (let e = 0; e < f.length; e++) {
    let t = f[e];
    if (!Number.isSafeInteger(t.byteLength) || t.byteLength < 0)
        throw Error("invalid_model");
    if (!t.uri && !(0 === e && r)) {
        let r = h.filter(t => t.buffer === e);
        if (!Array.isArray(i.extensionsRequired) || !i.extensionsRequired.includes("EXT_meshopt_compression") || r.some(e => !e.extensions?.EXT_meshopt_compression) || h.some(t => t.extensions?.EXT_meshopt_compression?.buffer === e))
            throw Error("invalid_model_buffer");
        m.set(e, 1 + p.length), p.push(t), b.push(-1);
        continue;
    }
    let n = t.uri ? (await u(t.uri)).bytes : 0 === e ? r : void 0;
    if (!n || n.byteLength < t.byteLength)
        throw Error("invalid_model_buffer");
    b.push(v(n.subarray(0, t.byteLength)));
} for (let e of h) {
    let t = f[e.buffer], i = e.byteOffset ?? 0;
    if (!Number.isSafeInteger(e.buffer) || !t || !Number.isSafeInteger(i) || i < 0 || !Number.isSafeInteger(e.byteLength) || e.byteLength < 0 || i + e.byteLength > t.byteLength)
        throw Error("invalid_model_buffer");
    m.has(e.buffer) ? e.buffer = m.get(e.buffer) : (e.byteOffset = b[e.buffer] + i, e.buffer = 0);
    let r = e.extensions?.EXT_meshopt_compression;
    if (r) {
        let e = r.buffer, t = "number" == typeof e ? f[e] : void 0, i = r.byteOffset ?? 0;
        if (!Number.isSafeInteger(e) || !t || b[e] < 0 || !Number.isSafeInteger(i) || i < 0 || !Number.isSafeInteger(r.byteLength) || r.byteLength < 0 || i + r.byteLength > t.byteLength)
            throw Error("invalid_model_buffer");
        r.byteOffset = b[e] + i, r.buffer = 0;
    }
} for (let e of i.images ?? []) {
    if (!e.uri)
        continue;
    let t = e.uri, i = await u(t);
    e.mimeType = ls(t, i.mimeType), e.bufferView = h.length, h.push({ buffer: 0, byteOffset: v(i.bytes), byteLength: i.bytes.byteLength }), delete e.uri;
} let _ = [...c].map(([e, t]) => ({ path: e, contentHash: t })).sort((e, t) => e.path.localeCompare(t.path, "en")); if (a)
    return { glb: t, document: ln(t).document, sourceFiles: _, packedHash: await s(t) }; if (!y && p.length)
    throw Error("invalid_model_buffer"); y ? i.buffers = [{ byteLength: y }, ...p] : delete i.buffers, h.length ? i.bufferViews = h : delete i.bufferViews; let z = new TextEncoder().encode(JSON.stringify(i)), x = lr(z.byteLength), w = 20 + x + (y ? 8 + y : 0), S = w + n.reduce((e, t) => e + 8 + t.bytes.byteLength, 0); if (S > li)
    throw Error("asset_too_large"); let I = new Uint8Array(S), k = new DataView(I.buffer); if (k.setUint32(0, d7, !0), k.setUint32(4, 2, !0), k.setUint32(8, S, !0), k.setUint32(12, x, !0), k.setUint32(16, le, !0), I.fill(32, 20, 20 + x), I.set(z, 20), y) {
    let e = 20 + x;
    k.setUint32(e, y, !0), k.setUint32(e + 4, lt, !0);
    let t = e + 8;
    for (let e of g)
        I.set(e, t), t += lr(e.byteLength);
} let E = w; for (let e of n)
    k.setUint32(E, e.bytes.byteLength, !0), k.setUint32(E + 4, e.type, !0), I.set(e.bytes, E + 8), E += 8 + e.bytes.byteLength; return { glb: I, document: i, sourceFiles: _, packedHash: await s(I) }; }
module.exports = {
    ...o9, ...oR, ...oO, ...p,
    packModelSource: lc, readModelSourceDocument: ln, resolveModelDependencyPath: la,
    parameterAssetDescriptor: oN, parameterAssetFilePath: oq, parameterAssetMimeType: oL, parameterAssetValueError: oD,
    parameterCatalog: o8, parameterI18nCatalog: sn, validateParameterChange: o5, validateParameterI18nChange: sa,
    parameterRuntimeTranslations: si, resolveParameterRuntimeText: so, applyParameterChange: o2, validatePrimitive: oY,
    validateLevelEditorDefinition: i9, validateLevelEditorDataSchema: iJ, validateLevelEditorData: iY,
    levelEditorSchemaAtPath: iQ, levelEditorCanonicalJson: iZ, validateLevelEditorDocuments: rm,
    applyLevelEditorCommandBatch: rv, applyLevelEditorHistory: rg, applyLevelEditorHistoryBatch: r_,
    evaluateLevelEditorCondition: rf, resolveLevelEditorBinding: rl, resolveLevelEditorCollection: ru
};
