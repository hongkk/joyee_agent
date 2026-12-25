// The importer supplies only typed numeric layout records. Components,
// handlers, cameras, web pages and plug-ins from the input are never attached.
import { Color, Node, Sprite, UITransform, UIOpacity } from 'cc';

export interface Layer {
  id: number; parent: number | null; active: boolean; opacity: number;
  x: number; y: number; angle: number; scale: number[]; anchor: number[];
  width: number; height: number; matrix: number[];
  image: number | null; color: number[]; enabled: boolean;
}
export interface Shape {
  id: number; sensor: boolean; enabled: boolean; shape: string; offset: number[];
  size?: number[]; radius?: number; points?: number[][];
  density?: number; friction?: number; restitution?: number;
}
export interface Clip {
  ids: number[]; ms: number; times: number[]; w: number; h: number; origin: number[]; scale: number;
}
export interface LayerOptions {
  // An omitted canvas can be mounted below a different parent by the caller.
  skip?: number[];
  hide?: number[];
  show?: number[];
  // Optional static sprite allowlist. Empty means build just the hierarchy.
  draw?: number[];
}
export type Paint = (node: Node, index: number) => Node;

export function createLayers(parent: Node, layers: Layer[], paint: Paint, options: LayerOptions = {}) {
  const byId = new Map<number, Node>();
  const skip = new Set(options.skip || []);
  const hide = new Set(options.hide || []);
  const show = new Set(options.show || []);
  const draw = options.draw ? new Set(options.draw) : null;
  for (const row of layers) {
    if (skip.has(row.id)) continue;
    const root = row.parent == null ? parent : byId.get(row.parent);
    if (!root) continue;
    const node = new Node('Layer-' + row.id);
    byId.set(row.id, node);
    node.layer = root.layer;
    root.addChild(node);
    node.active = show.has(row.id) || (!hide.has(row.id) && row.active);
    node.setPosition(row.x, row.y, 0);
    node.setScale(row.scale[0], row.scale[1], 1);
    node.angle = row.angle;
    const ui = node.addComponent(UITransform);
    ui.setAnchorPoint(row.anchor[0], row.anchor[1]);
    if (row.image !== null && row.enabled && (!draw || draw.has(row.id))) {
      paint(node, row.image);
      const sprite = node.getComponent(Sprite);
      const c = row.color;
      if (sprite) sprite.color = new Color(c[0], c[1], c[2], c[3]);
    }
    if (row.width > 0 && row.height > 0) ui.setContentSize(row.width, row.height);
    if (row.opacity !== 255) node.addComponent(UIOpacity).opacity = row.opacity;
  }
  return byId;
}

// The origin is a pixel offset inside the shared baked bounds; it can lie
// outside the image. clip.scale is rasterization scale, not node scale.
export function clipPose(node: Node, clip: Clip, elapsedMs: number, paint: Paint, loop = true) {
  if (!clip?.ids.length || !(clip.scale > 0)) return;
  const normalized = Math.max(0, elapsedMs);
  const phase = loop && clip.ms > 0 ? normalized % clip.ms : normalized;
  let i = 0;
  while (i + 1 < clip.ids.length && clip.times[i + 1] <= phase) ++i;
  paint(node, clip.ids[i]);
  const ui = node.getComponent(UITransform) || node.addComponent(UITransform);
  ui.setAnchorPoint(clip.origin[0] / clip.w, clip.origin[1] / clip.h);
  ui.setContentSize(clip.w / clip.scale, clip.h / clip.scale);
  return clip.ids[i];
}
