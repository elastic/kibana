/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeNode, KnowledgeNodeKind } from '../knowledge_graph';
import {
  CHIP_FONT_PX,
  CHIP_HEIGHT,
  FLOURISH_MS,
  MAX_NAMES,
  MEMBER_RADIUS,
  driftPhaseOf,
  driftOf,
  flourishIntensity,
  packChips,
  zoomLevelOf,
  type ArrivalClock,
  type ChipCandidate,
  type ExploreLayout,
  type PlacedBubble,
  type PlacedChip,
  type Point,
  type Rect,
  type Transform,
  type ZoomLevel,
} from './explore_model';

/**
 * Draws one frame of the Explore canvas. The scene is plain data and the context only needs the
 * 2D calls used here, so a fake context can check what is drawn (and how often: dots are filled in
 * one path per colour, never one fill per node).
 */

export type Ctx = Pick<
  CanvasRenderingContext2D,
  | 'save'
  | 'restore'
  | 'setTransform'
  | 'clearRect'
  | 'beginPath'
  | 'closePath'
  | 'moveTo'
  | 'lineTo'
  | 'arc'
  | 'quadraticCurveTo'
  | 'fill'
  | 'stroke'
  | 'fillRect'
  | 'fillText'
  | 'drawImage'
  | 'createRadialGradient'
> & {
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
};

export interface DrawTheme {
  text: string;
  chipBg: string;
  pillBg: string;
  pillText: string;
  edge: string;
  primary: string;
  dark: boolean;
}

export interface SourceBadge {
  letter: string;
  color: string;
}

export interface DrawScene {
  width: number;
  height: number;
  dpr: number;
  t: Transform;
  layout: ExploreLayout;
  /** Where each node is drawn now (tweening toward the layout); the layout's place otherwise. */
  current?: ReadonlyMap<string, Point>;
  byId: ReadonlyMap<string, KnowledgeNode>;
  edges: ReadonlyArray<{ source: string; target: string }>;
  colorOf: (node: KnowledgeNode) => string;
  bubbleColorOf: (bubble: PlacedBubble) => string;
  /** Set while types are selected: everything else fades to faint dots with no names. */
  highlight?: ReadonlySet<string>;
  /** Chips shown last frame: they keep their name while they still fit (no flicker). */
  stickyChips?: ReadonlySet<string>;
  hoverId?: string;
  hoverBubbleId?: string;
  pulseId?: string;
  selectedId?: string;
  clock?: ArrivalClock;
  sourceBadge: (source: string) => SourceBadge;
  stateColor?: (node: KnowledgeNode) => string | undefined;
  /** A thin ring around a dot, e.g. the colour of a second source that found it. */
  ringOf?: (node: KnowledgeNode) => string | undefined;
  theme: DrawTheme;
  /** Onboarding: the time for the bubbles' slow ambient drift (none when undefined). */
  ambientTime?: number;
  /** Onboarding: when the finish flourish started (none when undefined). */
  flourishStart?: number;
  /** A soft glow sprite for a colour (cached), when the browser can make one. */
  glow?: (color: string) => CanvasImageSource | undefined;
}

export interface Caption {
  x: number;
  y: number;
  /** Where the caption sits: inside the bubble, below it or above it. */
  place: 'inside' | 'below' | 'above';
  visible: boolean;
}

export interface FrameResult {
  level: ZoomLevel;
  /** Something is moving: draw another frame. */
  animating: boolean;
  chips: PlacedChip[];
  captions: Map<string, Caption>;
  /** Nodes drawn this frame (dots, chips and arrivals): 0 with nodes means something is wrong. */
  drawn: number;
}

/** At mid zoom a bubble names at most this many of what it holds. */
export const MID_CHIPS_PER_BUBBLE = 12;

/** The smallest dot, in screen px (6 px across). */
export const MIN_DOT_PX = 3;
const FAINT = 0.14;
/** Below this screen radius a bubble's caption goes under it rather than inside. */
export const CAPTION_INSIDE_PX = 42;
const CAPTION_HEIGHT = 40;

const toScreen = (p: Point, t: Transform): Point => ({ x: p.x * t.k + t.x, y: p.y * t.k + t.y });

/** `#rrggbb` (or `#rgb`) with an alpha; any other colour is returned as it is. */
export const withAlpha = (color: string, alpha: number): string => {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) {
    return color;
  }
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${full}${a}`;
};

export const roundRectPath = (ctx: Ctx, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
};

/** A small, recognisable mark for each kind: people for a team, blocks for a service, and so on. */
export const drawGlyph = (
  ctx: Ctx,
  kind: KnowledgeNodeKind,
  x: number,
  y: number,
  size: number,
  color: string
) => {
  const s = size / 12;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 1.2 * s);
  if (kind === 'team') {
    for (const dx of [-2.6, 2.6]) {
      ctx.beginPath();
      ctx.arc(x + dx * s, y - 2 * s, 1.9 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + dx * s, y + 4.2 * s, 3 * s, Math.PI, 0);
      ctx.fill();
    }
    return;
  }
  if (kind === 'service') {
    const cell = 3.4 * s;
    for (const [cx, cy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      ctx.fillRect(
        x + cx * (cell / 2 + 0.6 * s) - cell / 2,
        y + cy * (cell / 2 + 0.6 * s) - cell / 2,
        cell,
        cell
      );
    }
    return;
  }
  if (kind === 'alert' || kind === 'postmortem') {
    ctx.beginPath();
    ctx.moveTo(x, y - 4.5 * s);
    ctx.lineTo(x + 4.8 * s, y + 3.8 * s);
    ctx.lineTo(x - 4.8 * s, y + 3.8 * s);
    ctx.closePath();
    ctx.fill();
    return;
  }
  // A page for everything else.
  ctx.fillRect(x - 3.4 * s, y - 4.4 * s, 6.8 * s, 8.8 * s);
};

const drawStar = (ctx: Ctx, x: number, y: number, size: number) => {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x, y, x + size, y);
  ctx.quadraticCurveTo(x, y, x, y + size);
  ctx.quadraticCurveTo(x, y, x - size, y);
  ctx.quadraticCurveTo(x, y, x, y - size);
  ctx.closePath();
  ctx.fill();
};

/** The ids still growing in (or waiting to): they are drawn by the effects pass, not the dots. */
const arrivingIds = (clock: ArrivalClock | undefined, now: number): Set<string> => {
  const arriving = new Set<string>();
  if (!clock || !clock.isActive(now)) {
    return arriving;
  }
  const all = clock.arrivals();
  for (let index = all.length - 1; index >= 0; index--) {
    const elapsed = now - all[index].start;
    if (elapsed > 2000) {
      break;
    }
    if (elapsed < 450) {
      arriving.add(all[index].id);
    }
  }
  return arriving;
};

const placeCaptions = (scene: DrawScene, level: ZoomLevel): Map<string, Caption> => {
  const { t, width, height } = scene;
  const captions = new Map<string, Caption>();
  const taken: Rect[] = [];
  // The biggest bubbles claim their caption's place first.
  const ordered = [...scene.layout.bubbles].sort((a, b) => b.r - a.r);
  for (const bubble of ordered) {
    const center = toScreen(bubble, t);
    const r = bubble.r * t.k;
    const place: Caption['place'] =
      level !== 'overview' ? 'above' : r >= CAPTION_INSIDE_PX ? 'inside' : 'below';
    const captionWidth = Math.min(
      220,
      Math.max(90, ((bubble.label ?? '').length || 12) * 7.5 + 24)
    );
    // Kept on the canvas: a big bubble's caption sits at its top edge rather than above the canvas.
    const y =
      place === 'inside'
        ? center.y
        : place === 'below'
          ? Math.min(center.y + r + 4, height - CAPTION_HEIGHT - 4)
          : Math.max(center.y - r - 4, CAPTION_HEIGHT + 4);
    const rect = {
      left: center.x - captionWidth / 2,
      top: place === 'inside' ? y - CAPTION_HEIGHT / 2 : place === 'below' ? y : y - CAPTION_HEIGHT,
      width: captionWidth,
      height: CAPTION_HEIGHT,
    };
    const onScreen =
      rect.left + rect.width > 0 &&
      rect.left < width &&
      rect.top + rect.height > 0 &&
      rect.top < height;
    const clear = !taken.some(
      (other) =>
        rect.left < other.left + other.width &&
        rect.left + rect.width > other.left &&
        rect.top < other.top + other.height &&
        rect.top + rect.height > other.top
    );
    const visible = onScreen && clear;
    if (visible) {
      taken.push(rect);
    }
    captions.set(bubble.id, { x: center.x, y, place, visible });
  }
  return captions;
};

export const captionRects = (captions: Map<string, Caption>, labels: Map<string, string>): Rect[] =>
  [...captions].flatMap(([id, caption]) => {
    if (!caption.visible) {
      return [];
    }
    const width = Math.min(220, Math.max(90, ((labels.get(id) ?? '').length || 12) * 7.5 + 24));
    return [
      {
        left: caption.x - width / 2,
        top:
          caption.place === 'inside'
            ? caption.y - CAPTION_HEIGHT / 2
            : caption.place === 'below'
              ? caption.y
              : caption.y - CAPTION_HEIGHT,
        width,
        height: CAPTION_HEIGHT,
      },
    ];
  });

/** Which nodes get a named chip at this zoom, and where. */
export const chooseChips = (
  scene: DrawScene,
  level: ZoomLevel,
  occupied: readonly Rect[]
): PlacedChip[] => {
  const { t, width, height, layout, highlight } = scene;
  const candidates: ChipCandidate[] = [];
  for (const bubble of layout.bubbles) {
    // Names show once zoomed in, never for a whole bubble on hover: pointing at a bubble only
    // brightens its rim. At mid zoom a bubble names its first few (biggest, newest), the rest stay
    // dots; the hovered or selected node always gets its own chip.
    const expanded = level !== 'overview';
    const ids = [...(bubble.hubId ? [bubble.hubId] : []), ...bubble.memberIds];
    const cap = level === 'mid' ? MID_CHIPS_PER_BUBBLE : Infinity;
    ids.forEach((id, index) => {
      const node = scene.byId.get(id);
      const place = scene.current?.get(id) ?? layout.positions.get(id);
      if (!node || !place) {
        return;
      }
      const forced = id === scene.hoverId || id === scene.selectedId;
      const sticky = scene.stickyChips?.has(id) ?? false;
      if ((!expanded || (index >= cap && !sticky)) && !forced) {
        return;
      }
      if (highlight && !highlight.has(id) && !forced) {
        return;
      }
      const p = toScreen(place, t);
      if (p.x < -80 || p.y < -20 || p.x > width + 80 || p.y > height + 20) {
        return;
      }
      candidates.push({
        id,
        x: p.x,
        y: p.y,
        text: node.label,
        priority: forced
          ? 1e9
          : sticky
            ? 5e8 - index
            : (id === bubble.hubId ? 1e6 : 0) + bubble.r * 100 - index,
        force: forced,
        badges: level === 'close' ? Math.min(3, node.sources?.length ?? 0) : 0,
      });
    });
  }
  return packChips(candidates, { occupied, bounds: { width, height } });
};

/** Draws everything; returns what the view needs to place its captions and hit-test the chips. */
/** The scene with every bubble (and what is in it) moved by its slow ambient drift. */
export const withDrift = (scene: DrawScene, time: number): DrawScene => {
  const offsets = new Map(
    scene.layout.bubbles.map((bubble) => [bubble.id, driftOf(driftPhaseOf(bubble.id), time)])
  );
  const shift = <P extends Point>(place: P, bubbleId: string | undefined): P => {
    const offset = bubbleId ? offsets.get(bubbleId) : undefined;
    return offset ? { ...place, x: place.x + offset.x, y: place.y + offset.y } : place;
  };
  const positions = new Map(
    [...scene.layout.positions].map(([id, place]) => [id, shift(place, place.bubbleId)])
  );
  const current = scene.current
    ? new Map(
        [...scene.current].map(([id, place]) => [
          id,
          shift(place, scene.layout.positions.get(id)?.bubbleId),
        ])
      )
    : undefined;
  return {
    ...scene,
    current,
    layout: {
      ...scene.layout,
      positions,
      bubbles: scene.layout.bubbles.map((bubble) => shift(bubble, bubble.id)),
    },
  };
};

export const drawFrame = (
  ctx: Ctx,
  sceneIn: DrawScene,
  now: number,
  captionLabels: Map<string, string> = new Map()
): FrameResult => {
  const scene =
    sceneIn.ambientTime === undefined ? sceneIn : withDrift(sceneIn, sceneIn.ambientTime);
  const { t, width, height, dpr, layout, theme, highlight } = scene;
  const level = zoomLevelOf(t.k);
  const placeOf = (id: string) => scene.current?.get(id) ?? layout.positions.get(id);
  const lit = (id: string) => !highlight || highlight.has(id);
  const radiusOf = (id: string) => layout.positions.get(id)?.r ?? MEMBER_RADIUS;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // Bubbles: a soft glow in the team's colour, faint when a type filter leaves them empty.
  for (const bubble of layout.bubbles) {
    const c = toScreen(bubble, t);
    const r = bubble.r * t.k;
    if (c.x + r < 0 || c.y + r < 0 || c.x - r > width || c.y - r > height) {
      continue;
    }
    const color = scene.bubbleColorOf(bubble);
    const holdsLit =
      !highlight ||
      (bubble.hubId !== undefined && highlight.has(bubble.hubId)) ||
      bubble.memberIds.some((id) => highlight.has(id));
    const hovered = bubble.id === scene.hoverBubbleId;
    ctx.globalAlpha = holdsLit ? 1 : 0.35;
    const gradient = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    gradient.addColorStop(0, withAlpha(color, theme.dark ? 0.25 : 0.19));
    gradient.addColorStop(0.75, withAlpha(color, theme.dark ? 0.12 : 0.09));
    gradient.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = hovered ? 2 : 1;
    ctx.globalAlpha = (holdsLit ? 1 : 0.35) * (hovered ? 0.8 : 0.35);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // The finish flourish: one soft wave of light from the centre across the bubbles.
  let flourishing = false;
  if (scene.flourishStart !== undefined) {
    const progress = (now - scene.flourishStart) / FLOURISH_MS;
    if (progress >= 0 && progress < 1) {
      flourishing = true;
      const cx = (layout.bounds.minX + layout.bounds.maxX) / 2;
      const cy = (layout.bounds.minY + layout.bounds.maxY) / 2;
      const reach =
        Math.hypot(
          layout.bounds.maxX - layout.bounds.minX,
          layout.bounds.maxY - layout.bounds.minY
        ) / 2 || 1;
      ctx.globalCompositeOperation = theme.dark ? 'lighter' : 'source-over';
      for (const bubble of layout.bubbles) {
        const intensity = flourishIntensity(
          progress,
          Math.hypot(bubble.x - cx, bubble.y - cy) / reach
        );
        if (intensity <= 0) {
          continue;
        }
        const c = toScreen(bubble, t);
        const r = bubble.r * t.k;
        const wave = ctx.createRadialGradient(c.x, c.y, r * 0.2, c.x, c.y, r * 1.15);
        wave.addColorStop(0, withAlpha('#ffffff', 0));
        wave.addColorStop(0.7, withAlpha(scene.bubbleColorOf(bubble), 0.45 * intensity));
        wave.addColorStop(1, withAlpha('#fff7c2', 0));
        ctx.globalAlpha = 1;
        ctx.fillStyle = wave;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r * 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // Links only once the names are in view, and faint.
  if (level !== 'overview' && scene.edges.length > 0) {
    ctx.strokeStyle = theme.edge;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.1;
    ctx.beginPath();
    for (const edge of scene.edges) {
      const a = placeOf(edge.source);
      const b = placeOf(edge.target);
      if (!a || !b) {
        continue;
      }
      const sa = toScreen(a, t);
      const sb = toScreen(b, t);
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const captions = placeCaptions(scene, level);
  const occupied = captionRects(captions, captionLabels);
  const chips = chooseChips(scene, level, occupied);
  const chipped = new Set(chips.map((chip) => chip.id));
  const arriving = arrivingIds(scene.clock, now);

  // Dots: grouped by colour (and faint or not), one path and one fill per group.
  const groups = new Map<string, Array<Point & { r: number }>>();
  const glows: Array<{ p: Point; color: string; r: number }> = [];
  const rings = new Map<string, Array<Point & { r: number }>>();
  const fading: Array<{ p: Point & { r: number }; color: string; alpha: number }> = [];
  for (const [id, place] of layout.positions) {
    if (chipped.has(id) || arriving.has(id)) {
      continue;
    }
    const node = scene.byId.get(id);
    if (!node) {
      continue;
    }
    const p = { ...toScreen(placeOf(id) ?? place, t), r: Math.max(MIN_DOT_PX, place.r * t.k) };
    if (p.x < -10 || p.y < -10 || p.x > width + 10 || p.y > height + 10) {
      continue;
    }
    const color = scene.colorOf(node);
    const fade = scene.clock?.fade(id, now) ?? 1;
    if (fade < 1) {
      fading.push({ p, color, alpha: fade * (lit(id) ? 0.92 : FAINT) });
      continue;
    }
    const key = `${lit(id) ? 1 : 0}|${color}`;
    const list = groups.get(key);
    if (list) {
      list.push(p);
    } else {
      groups.set(key, [p]);
    }
    if (lit(id)) {
      glows.push({ p, color, r: p.r });
      const ring = scene.ringOf?.(node);
      if (ring) {
        rings.set(ring, [...(rings.get(ring) ?? []), p]);
      }
    }
  }
  if (scene.glow) {
    ctx.globalCompositeOperation = theme.dark ? 'lighter' : 'source-over';
    ctx.globalAlpha = theme.dark ? 0.55 : 0.35;
    for (const { p, color, r } of glows) {
      const sprite = scene.glow(color);
      if (sprite) {
        const size = r * 5;
        ctx.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  for (const [key, points] of groups) {
    const [litFlag, color] = [key.slice(0, 1), key.slice(2)];
    ctx.globalAlpha = litFlag === '1' ? 0.92 : FAINT;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const p of points) {
      ctx.moveTo(p.x + p.r, p.y);
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  // Nodes that only fade in (a big batch): one soft fade each, no ring, no glint.
  for (const { p, color, alpha } of fading) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.5;
  for (const [color, points] of rings) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (const p of points) {
      ctx.moveTo(p.x + p.r + 2.5, p.y);
      ctx.arc(p.x, p.y, p.r + 2.5, 0, Math.PI * 2);
    }
    ctx.stroke();
  }

  // Chips: the kind's mark and the name, with its sources up close and its state mark.
  ctx.font = `${CHIP_FONT_PX}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const chip of chips) {
    const node = scene.byId.get(chip.id);
    if (!node) {
      continue;
    }
    const color = scene.colorOf(node);
    roundRectPath(ctx, chip.left, chip.top, chip.width, chip.height, CHIP_HEIGHT / 2);
    ctx.fillStyle = theme.chipBg;
    ctx.globalAlpha = 0.96;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle =
      chip.id === scene.selectedId || chip.id === scene.hoverId ? theme.primary : color;
    ctx.lineWidth = chip.id === scene.hoverId ? 2 : 1.25;
    ctx.stroke();
    const iconX = chip.left + 12;
    const midY = chip.top + chip.height / 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(iconX, midY, 8, 0, Math.PI * 2);
    ctx.fill();
    drawGlyph(ctx, node.kind, iconX, midY, 10, '#ffffff');
    ctx.fillStyle = theme.text;
    ctx.fillText(chip.text, chip.left + 24, midY + 0.5);
    let right = chip.left + chip.width - 10;
    if (level === 'close') {
      for (const source of [...(node.sources ?? [])].slice(0, 3).reverse()) {
        const badge = scene.sourceBadge(source);
        ctx.fillStyle = badge.color;
        ctx.beginPath();
        ctx.arc(right - 2, midY, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 8px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(badge.letter, right - 2, midY + 0.5);
        ctx.textAlign = 'left';
        ctx.font = `${CHIP_FONT_PX}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        right -= 14;
      }
    }
    const state = scene.stateColor?.(node);
    if (state) {
      ctx.fillStyle = state;
      ctx.beginPath();
      ctx.arc(chip.left + 20, chip.top + 5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Effects: new nodes grow in with a ring and a glint, then shimmer, and say their name.
  let animating = false;
  const names: ChipCandidate[] = [];
  if (scene.clock?.isActive(now)) {
    animating = true;
    for (const id of new Set([...scene.clock.activeIds(now), ...arriving])) {
      const node = scene.byId.get(id);
      const place = placeOf(id);
      if (!node || !place || !lit(id)) {
        continue;
      }
      const hub = node.kind === 'team';
      const state = scene.clock.sparkle(id, now, hub);
      if (!state) {
        continue;
      }
      const p = toScreen(place, t);
      const color = scene.colorOf(node);
      const r = Math.max(MIN_DOT_PX + 1, radiusOf(id) * t.k);
      if (!chipped.has(id)) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * state.scale, 0, Math.PI * 2);
        ctx.fill();
      }
      // A node with its name chip already shows: no ring or glint on top of the name.
      if (chipped.has(id)) {
        continue;
      }
      if (state.shimmer > 0) {
        ctx.globalAlpha = state.shimmer;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (state.ringAlpha > 0) {
        ctx.globalAlpha = state.ringAlpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = hub ? 3 : 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * state.ring, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (state.glint > 0) {
        ctx.globalAlpha = state.glint;
        ctx.fillStyle = '#fff7c2';
        drawStar(ctx, p.x + r * 0.6, p.y - r * 0.6, r * 1.6 * state.glint + 2);
        ctx.fillStyle = '#ffffff';
        drawStar(ctx, p.x + r * 0.6, p.y - r * 0.6, r * 0.8 * state.glint + 1);
      }
      if (state.name > 0 && !chipped.has(id)) {
        names.push({ id, x: p.x, y: p.y, text: node.label, priority: -names.length });
      }
    }
    ctx.globalAlpha = 1;
  }
  // Their names: several at once, never on top of a chip, a caption or each other.
  const nameChips = packChips(names, {
    anchor: 'right',
    occupied: [...occupied, ...chips],
    bounds: { width, height },
    limit: MAX_NAMES,
    nodeRadiusPx: Math.max(MIN_DOT_PX + 1, 7 * t.k),
  });
  for (const chip of nameChips) {
    const node = scene.byId.get(chip.id);
    const state = node ? scene.clock?.sparkle(chip.id, now, node.kind === 'team') : undefined;
    if (!node || !state) {
      continue;
    }
    ctx.globalAlpha = state.name;
    roundRectPath(ctx, chip.left, chip.top, chip.width, chip.height, CHIP_HEIGHT / 2);
    ctx.fillStyle = theme.pillBg;
    ctx.fill();
    ctx.fillStyle = scene.colorOf(node);
    ctx.beginPath();
    ctx.arc(chip.left + 12, chip.top + chip.height / 2, 8, 0, Math.PI * 2);
    ctx.fill();
    drawGlyph(ctx, node.kind, chip.left + 12, chip.top + chip.height / 2, 10, '#ffffff');
    ctx.fillStyle = theme.pillText;
    ctx.font = `${CHIP_FONT_PX}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.fillText(chip.text, chip.left + 24, chip.top + chip.height / 2 + 0.5);
  }
  ctx.globalAlpha = 1;

  // Pointing at a row of the rail pulses its node; the hovered one gets its name.
  for (const [id, pulsing] of [
    [scene.pulseId, true],
    [scene.selectedId, false],
  ] as const) {
    const place = id ? placeOf(id) : undefined;
    if (!id || !place) {
      continue;
    }
    const p = toScreen(place, t);
    const r = Math.max(MIN_DOT_PX + 2, radiusOf(id) * t.k);
    const phase = pulsing ? (now % 1200) / 1200 : 0;
    ctx.globalAlpha = pulsing ? 1 - phase : 1;
    ctx.strokeStyle = theme.primary;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 4 + phase * 18, 0, Math.PI * 2);
    ctx.stroke();
    animating = animating || pulsing;
  }
  ctx.globalAlpha = 1;
  const hovered = scene.hoverId ? scene.byId.get(scene.hoverId) : undefined;
  const hoverPlace = scene.hoverId ? placeOf(scene.hoverId) : undefined;
  if (hovered && hoverPlace && !chipped.has(hovered.id)) {
    const p = toScreen(hoverPlace, t);
    const [pill] = packChips([
      { id: hovered.id, x: p.x, y: p.y - 22, text: hovered.label, priority: 1 },
    ]);
    if (pill) {
      roundRectPath(ctx, pill.left, pill.top, pill.width, pill.height, CHIP_HEIGHT / 2);
      ctx.fillStyle = theme.pillBg;
      ctx.fill();
      ctx.fillStyle = theme.pillText;
      ctx.font = `${CHIP_FONT_PX}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillText(pill.text, pill.left + 24, pill.top + pill.height / 2 + 0.5);
      ctx.fillStyle = scene.colorOf(hovered);
      ctx.beginPath();
      ctx.arc(pill.left + 12, pill.top + pill.height / 2, 8, 0, Math.PI * 2);
      ctx.fill();
      drawGlyph(ctx, hovered.kind, pill.left + 12, pill.top + pill.height / 2, 10, '#ffffff');
    }
  }

  const drawn =
    [...groups.values()].reduce((sum, points) => sum + points.length, 0) +
    chips.length +
    arriving.size;
  return {
    level,
    animating:
      animating ||
      Boolean(scene.clock?.isFading(now)) ||
      flourishing ||
      scene.ambientTime !== undefined,
    chips,
    captions,
    drawn,
  };
};

/** One soft glow sprite per colour, made once. */
export const createGlowCache = (
  make: () => HTMLCanvasElement | undefined = () =>
    typeof document === 'undefined' ? undefined : document.createElement('canvas')
) => {
  const cache = new Map<string, CanvasImageSource | undefined>();
  return (color: string): CanvasImageSource | undefined => {
    if (cache.has(color)) {
      return cache.get(color);
    }
    const canvas = make();
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      cache.set(color, undefined);
      return undefined;
    }
    canvas.width = 64;
    canvas.height = 64;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, withAlpha(color, 0.8));
    gradient.addColorStop(0.35, withAlpha(color, 0.33));
    gradient.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    cache.set(color, canvas);
    return canvas;
  };
};
