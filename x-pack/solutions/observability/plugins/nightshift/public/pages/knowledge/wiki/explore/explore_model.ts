/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeGraph, KnowledgeNode } from '../knowledge_graph';

/**
 * The Explore view's model: what the canvas draws, worked out without a canvas so it is tested on
 * its own. Teams are bubbles sized by what they own; zooming in turns the dots in a bubble into
 * named chips. Everything here is pure and deterministic, so the picture never jumps between
 * renders with the same data.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Transform {
  x: number;
  y: number;
  k: number;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------------------------
// Semantic zoom

/** World units between two members of a bubble. */
export const MEMBER_SPACING = 30;
/** Members this far apart on screen (px) or more show as chips where they fit: mid zoom. */
export const MID_SPACING_PX = 20;
/** From this spacing every member gets a chip with its sources: close zoom. */
export const CLOSE_SPACING_PX = 64;

export type ZoomLevel = 'overview' | 'mid' | 'close';

/** Overview shows team bubbles, mid shows names that fit, close shows every name and its sources. */
export const zoomLevelOf = (k: number): ZoomLevel => {
  const spacing = MEMBER_SPACING * k;
  return spacing >= CLOSE_SPACING_PX ? 'close' : spacing >= MID_SPACING_PX ? 'mid' : 'overview';
};

/** The zoom at which a level starts. */
export const zoomFor = (level: ZoomLevel): number =>
  level === 'close'
    ? CLOSE_SPACING_PX / MEMBER_SPACING
    : level === 'mid'
      ? MID_SPACING_PX / MEMBER_SPACING
      : 0;

// ---------------------------------------------------------------------------------------------
// Bubbles

/** At most this many team bubbles; the smaller teams share one "+N more" bubble. */
export const MAX_BUBBLES = 40;

export const UNOWNED_BUBBLE = 'bubble:unowned';
export const KNOWLEDGE_BUBBLE = 'bubble:knowledge';
export const MORE_BUBBLE = 'bubble:more';

export type BubbleKind = 'team' | 'unowned' | 'knowledge' | 'more' | 'group';

export interface Bubble {
  id: string;
  kind: BubbleKind;
  /** The team's name, or what the group is. "No owner yet" and the like are named by the view. */
  label: string;
  /** The team node at the centre, when the bubble is a team. */
  hubId?: string;
  /** What sits in the bubble besides its hub, the ones to name first first. */
  memberIds: string[];
  /** What the bubble counts: a team's services, or every entry in it. */
  count: number;
  countOf: 'services' | 'entries' | 'teams';
  /** Members counted but not drawn (the "No owner yet" bubble shows a sample, not all). */
  hidden?: number;
  /** Every source that found the hub or a member, sorted. */
  sources: string[];
}

export interface BubbleGrouping {
  /** The group of a node; undefined puts it in the Knowledge bubble. */
  assign: (node: KnowledgeNode) => string | undefined;
  labelOf: (value: string) => string;
}

/** Services first, then what came most recently, then by name. */
const memberOrder =
  (recency?: ReadonlyMap<string, number>) =>
  (a: KnowledgeNode, b: KnowledgeNode): number =>
    Number(b.kind === 'service') - Number(a.kind === 'service') ||
    (recency?.get(b.id) ?? -1) - (recency?.get(a.id) ?? -1) ||
    (a.label ?? '').localeCompare(b.label ?? '');

const sourcesOfNodes = (nodes: readonly KnowledgeNode[]): string[] =>
  [...new Set(nodes.flatMap((node) => node.sources ?? []))].sort();

/**
 * One bubble per team, holding the services it owns; services without an owner share "No owner
 * yet", and everything else (incidents, wiki entries) sits in "Knowledge". Past `max` teams, the
 * smallest share a "+N more" bubble. With a grouping, the bubbles are its groups instead.
 */
/**
 * The team an entry (a runbook, a postmortem...) belongs with: the team it sits with, or the owner
 * of a service it is about, or a team it mentions. Undefined when it is tied to none.
 */
export const teamOfEntry = (
  graph: Pick<KnowledgeGraph, 'byId'> & Partial<Pick<KnowledgeGraph, 'neighbours'>>,
  node: KnowledgeNode
): string | undefined => {
  const isTeam = (id: string | undefined) => (id ? graph.byId.get(id)?.kind === 'team' : false);
  if (isTeam(node.cluster)) {
    return node.cluster;
  }
  const linked = [...(graph.neighbours?.get(node.id) ?? [])]
    .map((id) => graph.byId.get(id))
    .filter((other): other is KnowledgeNode => other !== undefined);
  const viaService = linked
    .filter((other) => other.kind === 'service')
    .map((service) => service.cluster)
    .find(isTeam);
  return viaService ?? linked.find((other) => other.kind === 'team')?.id;
};

export const deriveBubbles = (
  graph: Pick<KnowledgeGraph, 'nodes' | 'byId'> & Partial<Pick<KnowledgeGraph, 'neighbours'>>,
  {
    grouping,
    recency,
    max = MAX_BUBBLES,
    show,
    unownedSample,
  }: {
    /** Draw at most this many of the owner-less services; the rest are only counted. */
    unownedSample?: number;
    grouping?: BubbleGrouping;
    recency?: ReadonlyMap<string, number>;
    max?: number;
    /**
     * Only these are drawn (the kinds picked in the rail). The rest still say which team a
     * service belongs to, so a team's services keep their bubble when teams are filtered out.
     */
    show?: (node: KnowledgeNode) => boolean;
  } = {}
): Bubble[] => {
  const shown = (node: KnowledgeNode) => !show || show(node);
  const order = memberOrder(recency);
  const members = new Map<string, KnowledgeNode[]>();
  const add = (bubbleId: string, node: KnowledgeNode) =>
    members.set(bubbleId, [...(members.get(bubbleId) ?? []), node]);
  const hubs = new Map<string, KnowledgeNode>();

  for (const node of graph.nodes) {
    if (!shown(node) && !(node.kind === 'team' && !grouping)) {
      continue;
    }
    if (grouping) {
      const value = grouping.assign(node);
      add(value === undefined ? KNOWLEDGE_BUBBLE : `group:${value}`, node);
    } else if (node.kind === 'team') {
      hubs.set(node.id, node);
      members.set(node.id, members.get(node.id) ?? []);
    } else if (node.kind === 'service') {
      const owner = graph.byId.get(node.cluster);
      add(owner?.kind === 'team' ? owner.id : UNOWNED_BUBBLE, node);
    } else {
      // An entry sits with the team it is about; only what is tied to no team stands apart.
      add(teamOfEntry(graph, node) ?? KNOWLEDGE_BUBBLE, node);
    }
  }

  const bubbles: Bubble[] = [];
  const special: Bubble[] = [];
  for (const [id, list] of members) {
    const sorted = [...list].sort(order);
    const hub = hubs.get(id);
    if (hub) {
      const hubShown = shown(hub);
      // A team filtered out with none of its shown things has no bubble.
      if (!hubShown && sorted.length === 0) {
        continue;
      }
      bubbles.push({
        id,
        kind: 'team',
        label: hub.label,
        ...(hubShown ? { hubId: hub.id } : {}),
        memberIds: sorted.map((node) => node.id),
        count: sorted.filter((node) => node.kind === 'service').length,
        countOf: 'services',
        sources: sourcesOfNodes([hub, ...sorted]),
      });
    } else if (id.startsWith('group:')) {
      const value = id.slice('group:'.length);
      bubbles.push({
        id,
        kind: 'group',
        label: grouping?.labelOf(value) ?? value,
        memberIds: sorted.map((node) => node.id),
        count: sorted.length,
        countOf: 'entries',
        sources: sourcesOfNodes(sorted),
      });
    } else if (sorted.length > 0) {
      const unowned = id === UNOWNED_BUBBLE;
      const drawn =
        unowned && unownedSample !== undefined ? sorted.slice(0, unownedSample) : sorted;
      special.push({
        id,
        kind: unowned ? 'unowned' : 'knowledge',
        label: '',
        memberIds: drawn.map((node) => node.id),
        ...(drawn.length < sorted.length ? { hidden: sorted.length - drawn.length } : {}),
        count: sorted.length,
        countOf: unowned ? 'services' : 'entries',
        sources: sourcesOfNodes(sorted),
      });
    }
  }

  // Biggest first; a tie goes by name so the order never flickers.
  bubbles.sort(
    (a, b) =>
      b.memberIds.length - a.memberIds.length || b.count - a.count || a.label.localeCompare(b.label)
  );
  const room = Math.max(1, max);
  const kept = bubbles.slice(0, room);
  const rest = bubbles.slice(room);
  if (rest.length > 0) {
    const restNodes = rest.flatMap((bubble) => [
      ...(bubble.hubId ? [bubble.hubId] : []),
      ...bubble.memberIds,
    ]);
    kept.push({
      id: MORE_BUBBLE,
      kind: 'more',
      label: '',
      memberIds: restNodes,
      count: rest.length,
      countOf: grouping ? 'entries' : 'teams',
      sources: [...new Set(rest.flatMap((bubble) => bubble.sources))].sort(),
    });
  }
  return [...kept, ...special];
};

// ---------------------------------------------------------------------------------------------
// Layout

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const BUBBLE_PADDING = 22;
const BUBBLE_GAP = 26;
export const MIN_BUBBLE_RADIUS = 44;
/** A member's dot, in world units. */
export const MEMBER_RADIUS = 7;
export const HUB_RADIUS = 12;

/** Area grows with what the bubble holds, so a team of 40 services reads bigger than one of 4. */
export const bubbleRadius = (memberCount: number): number =>
  Math.max(
    MIN_BUBBLE_RADIUS,
    Math.sqrt(memberCount + 1) * MEMBER_SPACING * 0.62 + BUBBLE_PADDING + HUB_RADIUS
  );

/**
 * What a bubble is sized for: its member count rounded up to the next step of a ~1.4x series, so
 * a bubble grows a few times as it fills rather than on every find, and the camera and neighbours
 * stay still in between.
 */
export const sizeStepOf = (count: number): number => {
  let step = 4;
  while (step < count) {
    step = Math.ceil(step * 1.4);
  }
  return step;
};

export interface PlacedBubble extends Bubble, Point {
  r: number;
}

export interface NodePlace extends Point {
  r: number;
  bubbleId: string;
}

export interface ExploreLayout {
  bubbles: PlacedBubble[];
  positions: Map<string, NodePlace>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** Which spiral slot each member sits in, per bubble: kept so a new find never shifts the rest. */
  slots: Map<string, Map<string, number>>;
}

/** A bubble's identity and contents as text: equal text means the same layout. */
export const bubblesKey = (bubbles: readonly Bubble[]): string =>
  bubbles
    .map(
      (b) =>
        `${b.id}|${b.kind}|${b.label}|${b.hubId ?? ''}|${b.count}|${b.sources.join(',')}|${b.memberIds.join(',')}`
    )
    .join('\n');

/** Existing members keep their slot; new ones take the lowest free slots, in order. */
const assignSlots = (
  bubble: Bubble,
  previous?: ReadonlyMap<string, number>
): Map<string, number> => {
  const slots = new Map<string, number>();
  const used = new Set<number>();
  for (const id of bubble.memberIds) {
    const slot = previous?.get(id);
    if (slot !== undefined && !used.has(slot)) {
      slots.set(id, slot);
      used.add(slot);
    }
  }
  let next = 0;
  for (const id of bubble.memberIds) {
    if (!slots.has(id)) {
      while (used.has(next)) {
        next++;
      }
      slots.set(id, next);
      used.add(next);
    }
  }
  return slots;
};

/**
 * Bubbles are packed outward from the centre, biggest first, each at the first spot on a spiral
 * where it touches nothing. Members sit on a sunflower spiral inside their bubble, hub at the
 * centre. Deterministic, and fast enough for hundreds of bubbles.
 *
 * Given the previous layout the result is stable: a bubble that was there keeps its centre (only
 * nudged apart from a neighbour it has grown into), a member keeps its slot, and only bubbles
 * that are new are packed, into the first free spot. So a live feed adds to the picture and never
 * reshuffles it.
 */
export const layoutBubbles = (
  bubbles: readonly Bubble[],
  previous?: ExploreLayout
): ExploreLayout => {
  const before = new Map((previous?.bubbles ?? []).map((bubble) => [bubble.id, bubble]));
  const ordered = bubbles.map((bubble) => {
    const slots = assignSlots(bubble, previous?.slots.get(bubble.id));
    const count = slots.size === 0 ? 0 : Math.max(...slots.values()) + 1;
    return { bubble, slots, r: bubbleRadius(sizeStepOf(count)) };
  });
  const centres = new Map<string, Point>();
  const kept = ordered.filter(({ bubble }) => before.has(bubble.id));
  for (const { bubble } of kept) {
    const old = before.get(bubble.id)!;
    centres.set(bubble.id, { x: old.x, y: old.y });
  }
  // A bubble that grew may now touch a neighbour: both give way a little.
  for (let pass = 0; pass < 12; pass++) {
    let moved = false;
    for (let i = 0; i < kept.length; i++) {
      for (let j = i + 1; j < kept.length; j++) {
        const a = centres.get(kept[i].bubble.id)!;
        const b = centres.get(kept[j].bubble.id)!;
        const need = kept[i].r + kept[j].r + BUBBLE_GAP;
        const distance = Math.hypot(b.x - a.x, b.y - a.y);
        if (distance < need - 0.5) {
          const dx = distance === 0 ? 1 : (b.x - a.x) / distance;
          const dy = distance === 0 ? 0 : (b.y - a.y) / distance;
          const push = (need - distance) / 2;
          a.x -= dx * push;
          a.y -= dy * push;
          b.x += dx * push;
          b.y += dy * push;
          moved = true;
        }
      }
    }
    if (!moved) {
      break;
    }
  }
  const taken: Array<Point & { r: number }> = kept.map(({ bubble, r }) => ({
    ...centres.get(bubble.id)!,
    r,
  }));
  for (const { bubble, r } of ordered) {
    if (centres.has(bubble.id)) {
      continue;
    }
    let spot: Point = { x: 0, y: 0 };
    if (taken.length > 0) {
      for (let step = 1; step < 20000; step++) {
        const angle = step * 0.3;
        const distance = 6 * angle;
        const candidate = { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance * 0.8 };
        const clear = taken.every(
          (other) =>
            Math.hypot(other.x - candidate.x, other.y - candidate.y) >= other.r + r + BUBBLE_GAP
        );
        if (clear) {
          spot = candidate;
          break;
        }
      }
    }
    centres.set(bubble.id, spot);
    taken.push({ ...spot, r });
  }
  const placed: PlacedBubble[] = ordered.map(({ bubble, r }) => ({
    ...bubble,
    ...centres.get(bubble.id)!,
    r,
  }));

  const positions = new Map<string, NodePlace>();
  const slotsOut = new Map<string, Map<string, number>>();
  placed.forEach((bubble, at) => {
    const { slots } = ordered[at];
    slotsOut.set(bubble.id, slots);
    if (bubble.hubId) {
      positions.set(bubble.hubId, { x: bubble.x, y: bubble.y, r: HUB_RADIUS, bubbleId: bubble.id });
    }
    // With a hub in the middle the spiral starts one ring out.
    const offset = bubble.hubId ? 1.6 : 0.5;
    for (const id of bubble.memberIds) {
      const slot = slots.get(id) ?? 0;
      const distance = Math.sqrt(slot + offset) * MEMBER_SPACING * 0.62;
      const angle = slot * GOLDEN_ANGLE;
      positions.set(id, {
        x: bubble.x + Math.cos(angle) * distance,
        y: bubble.y + Math.sin(angle) * distance,
        r: MEMBER_RADIUS,
        bubbleId: bubble.id,
      });
    }
  });
  const bounds =
    placed.length === 0
      ? { minX: -100, minY: -100, maxX: 100, maxY: 100 }
      : {
          minX: Math.min(...placed.map((b) => b.x - b.r)),
          minY: Math.min(...placed.map((b) => b.y - b.r)),
          maxX: Math.max(...placed.map((b) => b.x + b.r)),
          maxY: Math.max(...placed.map((b) => b.y + b.r)),
        };
  return { bubbles: placed, positions, bounds, slots: slotsOut };
};

/**
 * Whether the auto camera should move at all: only when something is off screen, or the content
 * has become much smaller than the view. Small growth leaves the camera still, so a live feed
 * does not make it drift on every batch.
 */
export const shouldRefit = (
  current: Transform,
  fitted: Transform,
  box: { minX: number; minY: number; maxX: number; maxY: number },
  width: number,
  height: number,
  margin = 8
): boolean => {
  const left = box.minX * current.k + current.x;
  const right = box.maxX * current.k + current.x;
  const top = box.minY * current.k + current.y;
  const bottom = box.maxY * current.k + current.y;
  const contained =
    left >= margin && top >= margin && right <= width - margin && bottom <= height - margin;
  return !contained || fitted.k > current.k * 1.3;
};

/** The view that shows a box (world units) in a canvas, with a margin. */
export const frameBox = (
  box: { minX: number; minY: number; maxX: number; maxY: number },
  width: number,
  height: number,
  { margin = 24, maxK = 4, minK = 0.05 }: { margin?: number; maxK?: number; minK?: number } = {}
): Transform => {
  const finite = [box.minX, box.minY, box.maxX, box.maxY, width, height].every(Number.isFinite);
  // No size yet, or nothing to frame: a sane view rather than NaN or a zero scale.
  const w = finite ? Math.max(1, box.maxX - box.minX) : 200;
  const h = finite ? Math.max(1, box.maxY - box.minY) : 200;
  const cw = finite && width > margin * 2 ? width : 800;
  const ch = finite && height > margin * 2 ? height : 520;
  const k = Math.min(maxK, Math.max(minK, Math.min((cw - margin * 2) / w, (ch - margin * 2) / h)));
  const cx = finite ? (box.minX + box.maxX) / 2 : 0;
  const cy = finite ? (box.minY + box.maxY) / 2 : 0;
  return { k, x: cw / 2 - cx * k, y: ch / 2 - cy * k };
};

/** The view that fills the canvas with one bubble, close enough to read its names. */
export const frameBubble = (bubble: PlacedBubble, width: number, height: number): Transform => {
  const fitted = frameBox(
    {
      minX: bubble.x - bubble.r,
      minY: bubble.y - bubble.r,
      maxX: bubble.x + bubble.r,
      maxY: bubble.y + bubble.r,
    },
    width,
    height,
    { maxK: 3 }
  );
  const k = Math.max(fitted.k, zoomFor('mid') * 1.05);
  return { k, x: width / 2 - bubble.x * k, y: height / 2 - bubble.y * k };
};

/** The bubble with the most nodes of the given kinds: where a type filter zooms to. */
export const biggestBubbleFor = (
  layout: ExploreLayout,
  ids: ReadonlySet<string>
): PlacedBubble | undefined => {
  let best: PlacedBubble | undefined;
  let bestCount = 0;
  for (const bubble of layout.bubbles) {
    const count = [...(bubble.hubId ? [bubble.hubId] : []), ...bubble.memberIds].filter((id) =>
      ids.has(id)
    ).length;
    if (count > bestCount) {
      best = bubble;
      bestCount = count;
    }
  }
  return best;
};

// ---------------------------------------------------------------------------------------------
// Hit testing

export interface HitGrid {
  cell: number;
  cells: Map<string, string[]>;
}

const cellKey = (cx: number, cy: number) => `${cx}:${cy}`;

/** Buckets the nodes in square cells, so finding the node under the pointer looks at a handful. */
export const buildHitGrid = (
  positions: Iterable<[string, Point & { r: number }]>,
  cell = MEMBER_SPACING
): HitGrid => {
  const cells = new Map<string, string[]>();
  for (const [id, { x, y }] of positions) {
    const key = cellKey(Math.floor(x / cell), Math.floor(y / cell));
    const list = cells.get(key);
    if (list) {
      list.push(id);
    } else {
      cells.set(key, [id]);
    }
  }
  return { cell, cells };
};

/** The node nearest the point (world units) within its radius plus `slop`, if any. */
export const hitTest = (
  grid: HitGrid,
  positions: ReadonlyMap<string, Point & { r: number }>,
  x: number,
  y: number,
  slop = 0
): string | undefined => {
  const cx = Math.floor(x / grid.cell);
  const cy = Math.floor(y / grid.cell);
  const reach = Math.max(1, Math.ceil(slop / grid.cell));
  let best: string | undefined;
  let bestDistance = Infinity;
  for (let dx = -reach; dx <= reach; dx++) {
    for (let dy = -reach; dy <= reach; dy++) {
      for (const id of grid.cells.get(cellKey(cx + dx, cy + dy)) ?? []) {
        const place = positions.get(id);
        if (!place) {
          continue;
        }
        const distance = Math.hypot(place.x - x, place.y - y);
        if (distance <= place.r + slop && distance < bestDistance) {
          best = id;
          bestDistance = distance;
        }
      }
    }
  }
  return best;
};

/** The bubble under a point (world units), the smallest first when they nest. */
export const bubbleAt = (bubbles: readonly PlacedBubble[], x: number, y: number) =>
  bubbles
    .filter((bubble) => Math.hypot(bubble.x - x, bubble.y - y) <= bubble.r)
    .sort((a, b) => a.r - b.r)[0];

// ---------------------------------------------------------------------------------------------
// Chips: names on the canvas that never overlap

/** Chips are at least this tall and their text at least this big, so they can be read. */
export const CHIP_HEIGHT = 22;
export const CHIP_FONT_PX = 12;
export const CHIP_MAX_WIDTH = 168;
const CHIP_CHAR = 0.58;
const CHIP_ICON = 20;
const CHIP_PADDING = 8;

export interface ChipCandidate extends Point {
  id: string;
  text: string;
  /** Placed first when higher. */
  priority: number;
  /** Space for this many source badges after the text. */
  badges?: number;
  /** Always placed (the node pointed at), over whatever is there. */
  force?: boolean;
}

export interface PlacedChip extends Rect {
  id: string;
  text: string;
}

/** The text cut to fit the widest chip, with an ellipsis. */
export const fitChipText = (raw: string, fontPx = CHIP_FONT_PX, badges = 0): string => {
  const text = raw ?? '';
  const room = CHIP_MAX_WIDTH - CHIP_ICON - CHIP_PADDING * 2 - badges * 14;
  const chars = Math.max(3, Math.floor(room / (fontPx * CHIP_CHAR)));
  return text.length > chars ? `${text.slice(0, chars - 1)}…` : text;
};

export const chipWidth = (text: string, fontPx = CHIP_FONT_PX, badges = 0): number =>
  Math.min(
    CHIP_MAX_WIDTH,
    CHIP_ICON + (text ?? '').length * fontPx * CHIP_CHAR + CHIP_PADDING * 2 + badges * 14
  );

export const rectsOverlap = (a: Rect, b: Rect, gap = 2) =>
  a.left < b.left + b.width + gap &&
  a.left + a.width + gap > b.left &&
  a.top < b.top + b.height + gap &&
  a.top + a.height + gap > b.top;

/**
 * Places chips, highest priority first, each centred on its node (or just right of it), skipping
 * any that would overlap one already placed or something in `occupied`, or fall off the canvas.
 * The same rule the map's labels follow, with the chip's own box.
 */
export const packChips = (
  candidates: readonly ChipCandidate[],
  {
    anchor = 'center',
    occupied = [],
    bounds,
    limit = Infinity,
    nodeRadiusPx = 0,
  }: {
    anchor?: 'center' | 'right';
    occupied?: readonly Rect[];
    bounds?: { width: number; height: number };
    limit?: number;
    nodeRadiusPx?: number;
  } = {}
): PlacedChip[] => {
  const placed: PlacedChip[] = [];
  const ordered = [...candidates].sort((a, b) => b.priority - a.priority);
  for (const candidate of ordered) {
    if (placed.length >= limit) {
      break;
    }
    const text = fitChipText(candidate.text, CHIP_FONT_PX, candidate.badges ?? 0);
    const width = chipWidth(text, CHIP_FONT_PX, candidate.badges ?? 0);
    const left = anchor === 'center' ? candidate.x - width / 2 : candidate.x + nodeRadiusPx + 6;
    const rect = {
      id: candidate.id,
      text,
      left,
      top: candidate.y - CHIP_HEIGHT / 2,
      width,
      height: CHIP_HEIGHT,
    };
    if (
      !candidate.force &&
      bounds &&
      (rect.left < 0 ||
        rect.top < 0 ||
        rect.left + rect.width > bounds.width ||
        rect.top + rect.height > bounds.height)
    ) {
      continue;
    }
    if (
      !candidate.force &&
      (placed.some((other) => rectsOverlap(rect, other)) ||
        occupied.some((other) => rectsOverlap(rect, other)))
    ) {
      continue;
    }
    placed.push(rect);
  }
  return placed;
};

// ---------------------------------------------------------------------------------------------
// Discovery: arrivals, sparkles and the Just found ticker

/** At most this many nodes of one batch sparkle; the rest fade in quietly. */
export const MAX_SPARKLES = 5;
/** A node that only fades in takes this long, once. */
export const FADE_MS = 900;

/** New nodes of one batch arrive this far apart... */
export const STAGGER_MS = 45;
/** ...and a whole batch within this long, so 100 nodes ripple in rather than pop. */
export const MAX_BATCH_SPREAD_MS = 1500;
/** The burst: scale-in with overshoot, ring and glint. */
export const SPARKLE_MS = 700;
/** The gentle "recently found" shimmer after it. */
export const SHIMMER_MS = 3000;
/** A new node's name shows next to it this long. */
export const NAME_MS = 2500;
/** At most this many names show at once while things arrive. */
export const MAX_NAMES = 12;

/** The delay of each node of a batch of `count`: 45 ms apart, the whole batch within 1.5 s. */
export const staggerDelays = (count: number): number[] => {
  const step = count > 1 ? Math.min(STAGGER_MS, MAX_BATCH_SPREAD_MS / (count - 1)) : 0;
  return Array.from({ length: count }, (_, index) => Math.round(index * step));
};

const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export interface SparkleState {
  /** The dot's scale: 0 before it arrives, past 1 at the overshoot, then 1. */
  scale: number;
  /** The ring's radius as a multiple of the dot's, and how visible it is. */
  ring: number;
  ringAlpha: number;
  /** The white/yellow glint's strength. */
  glint: number;
  /** The "recently found" shimmer, 0 once it settles. */
  shimmer: number;
  /** How visible the name chip is. */
  name: number;
}

export const SETTLED: SparkleState = {
  scale: 1,
  ring: 0,
  ringAlpha: 0,
  glint: 0,
  shimmer: 0,
  name: 0,
};

/** How a node looks `elapsed` ms after it arrived (negative: not yet). Hubs ring bigger. */
export const sparkleAt = (elapsed: number, hub = false): SparkleState => {
  if (elapsed < 0) {
    return { scale: 0, ring: 0, ringAlpha: 0, glint: 0, shimmer: 0, name: 0 };
  }
  const grow = Math.min(1, elapsed / 450);
  const ringT = Math.min(1, elapsed / SPARKLE_MS);
  const glintT = elapsed / 500;
  const shimmerT = (elapsed - SPARKLE_MS) / SHIMMER_MS;
  const name =
    elapsed < 200
      ? elapsed / 200
      : elapsed < NAME_MS - 300
        ? 1
        : Math.max(0, (NAME_MS - elapsed) / 300);
  return {
    scale: elapsed >= 450 ? 1 : easeOutBack(grow),
    ring: 1 + ringT * (hub ? 4.5 : 3),
    ringAlpha: ringT >= 1 ? 0 : 0.9 * (1 - ringT),
    glint: glintT >= 1 ? 0 : Math.sin(Math.PI * glintT),
    shimmer:
      shimmerT <= 0 || shimmerT >= 1
        ? 0
        : 0.5 * (1 - shimmerT) * (0.5 + 0.5 * Math.sin(shimmerT * Math.PI * 6)),
    name,
  };
};

export interface Arrival {
  id: string;
  /** When its sparkle starts (ms, the clock's time base). */
  start: number;
}

/**
 * When each node arrived, kept outside React so a page of a thousand nodes is one call and no
 * per-node state. A node is scheduled once: seeing it again never restarts its sparkle. With
 * reduced motion nodes are recorded (for the ticker) but never sparkle.
 */
export class ArrivalClock {
  private readonly starts = new Map<string, number>();
  private readonly order: Arrival[] = [];
  private readonly fades = new Map<string, number>();
  private lastFade = -Infinity;
  private lastActive = -Infinity;

  constructor(private readonly reducedMotion = false) {}

  /**
   * Schedules the new ids of a batch; returns how many were new. At most MAX_SPARKLES of a batch
   * sparkle (the first ones, staggered from `now`): with hundreds arriving at once the rest only
   * fade in, once, so the map never strobes. An id seen before is never scheduled again.
   */
  add(ids: readonly string[], now: number): number {
    const fresh = ids.filter((id) => !this.starts.has(id));
    const sparkling = this.reducedMotion ? [] : fresh.slice(0, MAX_SPARKLES);
    const delays = staggerDelays(sparkling.length);
    fresh.forEach((id) => {
      if (this.reducedMotion) {
        this.starts.set(id, -Infinity);
        this.order.push({ id, start: now });
        return;
      }
      const index = sparkling.indexOf(id);
      if (index < 0) {
        this.starts.set(id, -Infinity);
        this.fades.set(id, now);
        return;
      }
      const start = now + delays[index];
      this.starts.set(id, start);
      this.order.push({ id, start });
    });
    if (fresh.length > 0 && !this.reducedMotion) {
      const sparkleEnd =
        sparkling.length > 0
          ? now + delays[delays.length - 1] + SPARKLE_MS + SHIMMER_MS
          : -Infinity;
      this.lastActive = Math.max(this.lastActive, sparkleEnd, now + FADE_MS);
      this.lastFade = Math.max(this.lastFade, now + FADE_MS);
    }
    return fresh.length;
  }

  /** How visible a node is while it fades in (0 to 1); 1 once it has, or if it never fades. */
  fade(id: string, now: number): number {
    const born = this.fades.get(id);
    if (born === undefined) {
      return 1;
    }
    const progress = (now - born) / FADE_MS;
    return progress >= 1 ? 1 : Math.max(0, progress);
  }

  /** Whether any node is still fading in. */
  isFading(now: number): boolean {
    return now < this.lastFade;
  }

  has(id: string): boolean {
    return this.starts.has(id);
  }

  /** Where a node is in its arrival, or undefined when it never sparkles (settled, or reduced motion). */
  sparkle(id: string, now: number, hub = false): SparkleState | undefined {
    const start = this.starts.get(id);
    if (start === undefined || start === -Infinity) {
      return undefined;
    }
    const elapsed = now - start;
    return elapsed > SPARKLE_MS + SHIMMER_MS && elapsed > NAME_MS
      ? undefined
      : sparkleAt(elapsed, hub);
  }

  /** Something is still animating: the canvas keeps drawing frames until this is false. */
  isActive(now: number): boolean {
    return now <= this.lastActive;
  }

  /** The ids whose sparkle or name is showing now, oldest first. */
  activeIds(now: number): string[] {
    if (!this.isActive(now)) {
      return [];
    }
    const window = Math.max(SPARKLE_MS + SHIMMER_MS, NAME_MS);
    const active: string[] = [];
    for (let index = this.order.length - 1; index >= 0; index--) {
      const { id, start } = this.order[index];
      if (now - start > window + MAX_BATCH_SPREAD_MS) {
        break;
      }
      const elapsed = now - start;
      if (elapsed >= 0 && elapsed <= window) {
        active.push(id);
      }
    }
    return active.reverse();
  }

  /** Every arrival, oldest first (the arrival times, not the sparkle delays, under reduced motion). */
  arrivals(): readonly Arrival[] {
    return this.order;
  }
}

/** Whether the person asked for less motion. */
export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The order things arrived in, as a recency rank (higher is newer), for the bubbles' order. */
export const recencyOf = (arrivals: readonly Arrival[]): Map<string, number> =>
  new Map(arrivals.map(({ id }, index) => [id, index]));

// ---------------------------------------------------------------------------------------------
// Onboarding showcase: auto camera, ambient drift and the finish flourish

/** After someone pans or zooms, the camera waits this long before it follows the content again. */
export const CAMERA_IDLE_MS = 6000;

/** Whether the camera fits the content: nobody has moved it, or they stopped a while ago. */
export const cameraShouldFollow = (
  lastInteraction: number | undefined,
  now: number,
  idleMs = CAMERA_IDLE_MS
): boolean => lastInteraction === undefined || now - lastInteraction >= idleMs;

/** One step of easing a view toward a target; it snaps once close, so it settles. */
export const easeView = (current: Transform, target: Transform, rate = 0.18): Transform => {
  const step = (from: number, to: number, epsilon: number) =>
    Math.abs(to - from) < epsilon ? to : from + (to - from) * rate;
  return {
    x: step(current.x, target.x, 0.05),
    y: step(current.y, target.y, 0.05),
    k: step(current.k, target.k, 0.0005),
  };
};

export const viewsEqual = (a: Transform, b: Transform) => a.x === b.x && a.y === b.y && a.k === b.k;

/** How far (world units) a bubble drifts: a slow breathing so the scene feels alive. */
export const AMBIENT_DRIFT = 3;

/** A bubble's ambient offset at a time: each bubble on its own slow phase, never far. */
export const driftOf = (index: number, time: number): Point => ({
  x: Math.sin(time / 2900 + index * 1.7) * AMBIENT_DRIFT,
  y: Math.cos(time / 3400 + index * 2.3) * AMBIENT_DRIFT,
});

/** A stable phase for a bubble from its id, so reordering bubbles never makes a drift jump. */
export const driftPhaseOf = (id: string): number => {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) % 1000;
  }
  return hash / 100;
};

/** The finish flourish: one wave of light from the centre outward, this long. */
export const FLOURISH_MS = 1800;

/**
 * How bright the wave is on a bubble at `distance` (0 at the centre, 1 at the edge) when the wave
 * is `progress` of the way through: a soft band that passes over each bubble once.
 */
export const flourishIntensity = (progress: number, distance: number): number => {
  if (progress < 0 || progress >= 1) {
    return 0;
  }
  const band = 0.22;
  const delta = (distance - progress * 1.2 + band) / band;
  return delta < -1 || delta > 1 ? 0 : Math.cos((delta * Math.PI) / 2) * (1 - progress * 0.4);
};

/** The flourish plays once: when every scan has just become done, never on a re-render. */
export const shouldFlourish = (
  wasBusy: boolean,
  done: boolean,
  alreadyPlayed: boolean,
  reducedMotion: boolean
): boolean => wasBusy && done && !alreadyPlayed && !reducedMotion;
