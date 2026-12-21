/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** One step of a funnel: how many sessions reached it, for example. */
export interface FunnelStep {
  label: string;
  value: number;
}

export type FunnelOrientation = 'horizontal' | 'vertical';

/**
 * The edge the flow sits against: the top or the left of the chart for `start`, the bottom or the
 * right for `end`, as in the `align` of the `Funnel` of elastic-charts. A flow against an edge keeps
 * that side straight and what it lost is drawn on the other side. `center`, which elastic-charts does
 * not have yet, keeps the flow in the middle and draws what it lost on both sides.
 */
export type FunnelAlign = 'start' | 'center' | 'end';

/** What of a step is under the pointer: those who reached it, or those it lost on the way. */
export type FunnelPart = 'step' | 'dropoff';

/** What a node of the funnel counts: those who reached a step, or those it lost on the way to it. */
export type FunnelSeries = 'retained' | 'dropped';

/** The share of a node of the previous step, and of the first one. 0 when that step is empty. */
export interface FunnelPercentage {
  prev: number;
  first: number;
}

/**
 * What a click is about: the bar of a step (`retained`) or what it lost since the previous one
 * (`dropped`). It has the fields of the `FunnelNode` of elastic-charts, so that code that reads it
 * keeps working when the chart is swapped for that one.
 */
export interface FunnelNode {
  id: string;
  /** The position of the step, from 0. */
  depth: number;
  /** The index of `datum` in the steps. */
  index: number;
  series: FunnelSeries;
  /** The name of the step. */
  label: string;
  /** Those who reached the step, or those it lost. */
  value: number;
  percentage: FunnelPercentage;
  /** The step the node comes from. */
  datum: FunnelStep;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FunnelStepLayout {
  index: number;
  step: FunnelStep;
  /** The value of the step, finite and not negative. */
  value: number;
  /** Where 1 is all of the first step. */
  ofFirst: number;
  /** Where 1 is all of the previous step, the step itself for the first one. */
  ofPrevious: number;
  /** What the step lost since the previous one, 0 for the first one. */
  dropoff: number;
  /** Where 1 is all of the previous step, 0 for the first one. */
  dropoffRatio: number;
  /** Where 1 is all of the first step. */
  dropoffOfFirst: number;
  /** The column or the row of the step, in the coordinates of the chart. */
  node: Rect;
  /** The name, the count and the share of the first step, in the coordinates of the node. */
  header: Rect;
  /** Those who reached the step, in the coordinates of the node. */
  bar: Rect;
  /** Whether the bar is big enough to have the share of the previous step written on it, which the first step has none of. */
  hasBarLabel: boolean;
  /** The bar with what it lost since the previous step, if it lost any. */
  lost: Rect | null;
  /**
   * For the share the step lost of the previous one, if it lost any: on what it lost when that is big
   * enough to hold it, else beside it.
   */
  dropoffLabel: Rect | null;
  /** Whether `dropoffLabel` is on what the step lost, and not beside it. */
  isDropoffLabelInside: boolean;
  /**
   * Whether the step lost the most of any step, and the biggest share of the previous one when two
   * lost as many, when at least two steps lost any.
   */
  isLargestDropoff: boolean;
  /**
   * The tapering flow to the next step, in the coordinates of the chart, and where along the steps it
   * starts and ends. Null for the last step.
   */
  flow: { fill: string; edges: string; from: number; to: number } | null;
}

export interface FunnelLayout {
  width: number;
  height: number;
  steps: FunnelStepLayout[];
}

export interface FunnelLayoutInput {
  steps: readonly FunnelStep[];
  orientation: FunnelOrientation;
  align: FunnelAlign;
  width: number;
  /** The height of a horizontal funnel. A vertical one is as tall as its rows. */
  height: number;
}

/** Room around the flow, and between a step and the next. */
const PADDING = 8;
/** The share of a column or row, without padding, that the bar of a step takes. */
const BAR_SHARE = 0.45;
/** The thinnest bar of a step that was reached, so that it can still be seen and picked. */
const MIN_THICKNESS = 3;
/** The line that stands for a step nobody reached, so that the step is still there. */
const EMPTY_THICKNESS = 2;
/** Above the flow of a horizontal funnel: the name on two lines, the count and the share of the first step. */
const HEADER_HEIGHT = 120;
/** The height of a step of a vertical funnel. */
export const ROW_HEIGHT = 96;
const NAME_WIDTH_RATIO = 0.3;
const MIN_NAME_WIDTH = 160;
const MAX_NAME_WIDTH = 300;
/** After the flow of a vertical funnel: the room for the share that a step lost, which is written after it. */
const DROPOFF_COLUMN_WIDTH = 120;
/** Beside the flow of a horizontal funnel, where the share that a step lost sits: two lines. */
const DROPOFF_LABEL_HEIGHT = 36;
const LABEL_GAP = 6;
/** The least that what a step lost, or a bar, is thick, and that a bar is long, for a share to be written on it. */
const MIN_INSIDE_EXTENT = 22;
export const DEFAULT_HEIGHT = 360;
/** The least a column of a horizontal funnel is wide, for the name of its step and its numbers to be read. */
const MIN_COLUMN_WIDTH = 140;
/** The least a vertical funnel is wide: the names, a bar that can still hold its share, what each step lost. */
const MIN_VERTICAL_WIDTH = 400;

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
const round = (value: number) => Math.round(value * 100) / 100;
const toValue = (value: number) => (Number.isFinite(value) ? Math.max(0, value) : 0);

/** The height of a funnel that follows its orientation, for a chart that has none of its own. */
export const getDefaultHeight = (orientation: FunnelOrientation, stepCount: number): number =>
  orientation === 'vertical' ? Math.max(stepCount, 1) * ROW_HEIGHT : DEFAULT_HEIGHT;

/**
 * The least a funnel is wide. Below it the chart keeps this width and scrolls, so that the names and
 * the numbers of many steps stay readable.
 */
export const getMinWidth = (orientation: FunnelOrientation, stepCount: number): number =>
  orientation === 'vertical' ? MIN_VERTICAL_WIDTH : Math.max(stepCount, 1) * MIN_COLUMN_WIDTH;

/** The `FunnelNode` of the bar of a step, or of what it lost. */
export const toFunnelNode = (
  {
    index,
    step,
    value,
    ofFirst,
    ofPrevious,
    dropoff,
    dropoffRatio,
    dropoffOfFirst,
  }: FunnelStepLayout,
  part: FunnelPart
): FunnelNode => {
  const series: FunnelSeries = part === 'step' ? 'retained' : 'dropped';
  return {
    id: `${series}:${index}`,
    depth: index,
    index,
    series,
    label: step.label,
    value: part === 'step' ? value : dropoff,
    percentage:
      part === 'step'
        ? { prev: ofPrevious, first: ofFirst }
        : { prev: dropoffRatio, first: dropoffOfFirst },
    datum: step,
  };
};

/**
 * Lays out the steps in equal columns, or rows when they go down. Each has a bar whose thickness is
 * its value, what it lost since the previous step on the side of the bar that is free with the share
 * that is, and a name, a count and the share of the first step before the bar. A flow tapers from
 * each bar to the next one.
 *
 * The geometry is worked out along the steps (`f` for flow) and across them (`v` for value), then
 * turned into x and y by the orientation.
 */
export const computeFunnelLayout = ({
  steps,
  orientation,
  align,
  width,
  height,
}: FunnelLayoutInput): FunnelLayout => {
  const isVertical = orientation === 'vertical';
  const values = steps.map(({ value }) => toValue(value));
  const maxValue = Math.max(0, ...values);
  const firstValue = values[0] ?? 0;

  const flowLength = isVertical ? height : width;
  const valueLength = isVertical ? width : height;
  const slot = steps.length > 0 ? flowLength / steps.length : flowLength;

  const nameWidth = Math.min(
    MAX_NAME_WIDTH,
    Math.max(MIN_NAME_WIDTH, valueLength * NAME_WIDTH_RATIO)
  );
  // The flow runs between the names and the column of what each step lost of a vertical funnel,
  // and under the headers of a horizontal one.
  const valueStart = isVertical ? nameWidth : HEADER_HEIGHT;
  const valueEnd = valueLength - (isVertical ? DROPOFF_COLUMN_WIDTH : 0);
  const first = valueStart + PADDING;
  const last = Math.max(first, valueEnd - PADDING);
  const maxThickness = last - first;

  const thicknesses = values.map((value) =>
    value > 0 ? Math.max(MIN_THICKNESS, (value / maxValue) * maxThickness) : EMPTY_THICKNESS
  );
  const thickness = (index: number) => thicknesses[index] ?? 0;

  // The line the bars sit on, and the share of the thickness of a bar that is before that line.
  const [anchor, before] =
    align === 'start' ? [first, 0] : align === 'end' ? [last, 1] : [(first + last) / 2, 0.5];
  /** The edge before (`side` -1) or after (`side` 1) the anchor of a flow `t` thick. */
  const edge = (side: -1 | 1, t: number) =>
    side < 0 ? anchor - before * t : anchor + (1 - before) * t;
  /** The sides whose edge moves with the thickness: all but the one on the anchor. */
  const freeSides = ([-1, 1] as const).filter((side) => (side < 0 ? before > 0 : before < 1));
  /** The side that the share a step lost is written on: the one after the bar, or before it at the end. */
  const labelSide = freeSides[freeSides.length - 1] ?? 1;

  const losses = values.map((value, index) =>
    index === 0 ? 0 : Math.max(0, (values[index - 1] ?? 0) - value)
  );
  const lossRatios = losses.map((loss, index) => ratio(loss, values[index - 1] ?? 0));
  // The largest drop-off is where the most was lost, as that is where the most is to be found. It is
  // not the biggest share: the last steps are reached by few, and a share of a few says little.
  const isLargerLoss = (index: number, other: number) => {
    const [loss, otherLoss] = [losses[index] ?? 0, losses[other] ?? 0];
    return (
      loss > otherLoss ||
      (loss === otherLoss && (lossRatios[index] ?? 0) > (lossRatios[other] ?? 0))
    );
  };
  const largestLossIndex =
    losses.filter((loss) => loss > 0).length >= 2
      ? losses.reduce((largest, _, index) => (isLargerLoss(index, largest) ? index : largest), 0)
      : -1;

  const toPoint = (f: number, v: number) =>
    isVertical ? `${round(v)} ${round(f)}` : `${round(f)} ${round(v)}`;
  const toRect = (f: number, df: number, v: number, dv: number): Rect =>
    isVertical
      ? { x: round(v), y: round(f), width: round(dv), height: round(df) }
      : { x: round(f), y: round(v), width: round(df), height: round(dv) };

  const barLength = Math.max(0, (slot - 2 * PADDING) * BAR_SHARE);
  const barStart = (index: number) => index * slot + PADDING;

  /** An edge of the flow from `f0`, `t0` thick, to `f1`, `t1` thick: flat at both ends. */
  const curve = (side: -1 | 1, f0: number, f1: number, t0: number, t1: number) => {
    const c1 = f0 + (f1 - f0) / 3;
    const c2 = f0 + ((f1 - f0) * 2) / 3;
    return `C${toPoint(c1, edge(side, t0))} ${toPoint(c2, edge(side, t1))} ${toPoint(f1, edge(side, t1))}`;
  };
  const edgeOf = (side: -1 | 1, f0: number, f1: number, t0: number, t1: number) =>
    `M${toPoint(f0, edge(side, t0))}${curve(side, f0, f1, t0, t1)}`;
  const flowBetween = (f0: number, f1: number, t0: number, t1: number) =>
    `${edgeOf(-1, f0, f1, t0, t1)}L${toPoint(f1, edge(1, t1))}` + `${curve(1, f1, f0, t1, t0)}Z`;

  return {
    width,
    height,
    steps: steps.map((step, index): FunnelStepLayout => {
      const value = values[index] ?? 0;
      const previous = values[index - 1] ?? value;
      const dropoff = Math.max(0, previous - value);
      const t = thickness(index);
      // The bar with what it lost: as thick as the previous step when that was thicker.
      const lostThickness = index > 0 ? Math.max(t, thickness(index - 1)) : t;
      const f0 = barStart(index);
      const f1 = f0 + barLength;
      const next = barStart(index + 1);

      const nodeOrigin = isVertical ? { x: 0, y: index * slot } : { x: index * slot, y: 0 };
      const node: Rect = isVertical
        ? { x: 0, y: round(index * slot), width, height: round(slot) }
        : { x: round(index * slot), y: 0, width: round(slot), height };
      const toLocal = (rect: Rect): Rect => ({
        ...rect,
        x: round(rect.x - nodeOrigin.x),
        y: round(rect.y - nodeOrigin.y),
      });

      const bar = toLocal(toRect(f0, barLength, edge(-1, t), t));
      const lost =
        dropoff > 0 ? toLocal(toRect(f0, barLength, edge(-1, lostThickness), lostThickness)) : null;
      // The share that was lost is written on what was lost when it is big enough to hold it. If not,
      // it goes in the free room beside it: after the bar below it, or above it when the bars sit
      // against the end. A vertical funnel has a column for it.
      const stripFrom = edge(labelSide, t);
      const stripTo = edge(labelSide, lostThickness);
      const stripThickness = Math.abs(stripTo - stripFrom);
      const isDropoffLabelInside =
        dropoff > 0 &&
        (isVertical
          ? stripThickness >= 3 * MIN_INSIDE_EXTENT && barLength >= MIN_INSIDE_EXTENT
          : stripThickness >= MIN_INSIDE_EXTENT && barLength >= 2.5 * MIN_INSIDE_EXTENT);
      const labelX = bar.x + bar.width + LABEL_GAP;
      const labelY = Math.min(
        node.height - DROPOFF_LABEL_HEIGHT,
        align === 'end' ? Math.max(HEADER_HEIGHT, bar.y - DROPOFF_LABEL_HEIGHT) : bar.y + bar.height
      );
      const dropoffLabel: Rect | null =
        dropoff <= 0
          ? null
          : isDropoffLabelInside
            ? toLocal(toRect(f0, barLength, Math.min(stripFrom, stripTo), stripThickness))
            : isVertical
              ? {
                  // After the end of what was lost, on the line of the bar.
                  x: round((lost?.x ?? 0) + (lost?.width ?? 0) + LABEL_GAP),
                  y: bar.y,
                  width: round(
                    Math.max(
                      0,
                      node.width - PADDING - ((lost?.x ?? 0) + (lost?.width ?? 0) + LABEL_GAP)
                    )
                  ),
                  height: bar.height,
                }
              : {
                  x: round(labelX),
                  y: round(labelY),
                  width: round(Math.max(0, slot - PADDING - labelX)),
                  height: DROPOFF_LABEL_HEIGHT,
                };

      return {
        index,
        step,
        value,
        ofFirst: ratio(value, firstValue),
        ofPrevious: ratio(value, previous),
        dropoff,
        dropoffRatio: ratio(dropoff, previous),
        dropoffOfFirst: ratio(dropoff, firstValue),
        node,
        header: isVertical
          ? { x: 0, y: 0, width: round(nameWidth), height: round(slot) }
          : { x: 0, y: 0, width: round(slot), height: HEADER_HEIGHT },
        bar,
        hasBarLabel:
          index > 0 && bar.height >= MIN_INSIDE_EXTENT && bar.width >= 2 * MIN_INSIDE_EXTENT,
        lost,
        dropoffLabel,
        isDropoffLabelInside,
        isLargestDropoff: index === largestLossIndex,
        // Nobody goes from or to a step nobody reached, so there is nothing to draw between them.
        flow:
          index + 1 < steps.length && value > 0 && (values[index + 1] ?? 0) > 0
            ? {
                from: round(f1),
                to: round(next),
                fill: flowBetween(f1, next, t, thickness(index + 1)),
                edges: freeSides
                  .map((side) => edgeOf(side, f1, next, t, thickness(index + 1)))
                  .join(''),
              }
            : null,
      };
    }),
  };
};
