/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ColorMapping, ColorStop, CustomPaletteParams, PaletteOutput } from '@kbn/coloring';
import {
  CUSTOM_PALETTE,
  DEFAULT_COLOR_STEPS,
  LEGACY_COMPLIMENTARY_PALETTE,
  COMPLEMENTARY_PALETTE,
  SINGLE_VALUE_PALETTE_RANGE_FACTOR,
} from '@kbn/coloring';
import type { KbnPaletteId } from '@kbn/palettes';
import { getPalettes } from '@kbn/palettes';
import type {
  AllColoringTypes,
  AutoColorType,
  ColorByValueAbsolute,
  ColorByValuePaletteType,
  ColorByValueStep,
  ColorByValueType,
  ColorMappingCategoricalType,
  ColorMappingColorDefType,
  ColorMappingGradientType,
  ColorMappingType,
  NoColorType,
  StaticColorType,
  UnassignedColorType,
} from '../../schema/color';
export { NO_COLOR, AUTO_COLOR, DEFAULT_CATEGORICAL_COLOR_MAPPING } from '../../schema/color';
import type { RangeKeyType, SerializableValueType } from '../../schema/serializedValue';
import type { PaletteId } from '../../schema/constants';
import { PALETTE_IDS } from '../../schema/constants';
import { getReversibleMappings } from '../charts/utils';

const LENS_DEFAULT_COLOR_BY_VALUE_RANGE_TYPE = 'percentage';
const LENS_DEFAULT_COLOR_MAPPING_PALETTE: KbnPaletteId = 'default';

const DISTRIBUTED_PALETTE_ID_SET: ReadonlySet<string> = new Set(PALETTE_IDS);
const isValidDistributedPaletteId = (id: string): id is PaletteId =>
  DISTRIBUTED_PALETTE_ID_SET.has(id);

const paletteRangeCompat = getReversibleMappings([
  ['percentage', 'percent'],
  ['absolute', 'number'],
]);

export const LEGACY_PALETTE_PREFIX = 'LEGACY_PALETTE_';

export function isLegacyColorPalette(
  color: { colorMapping: ColorMapping.Config } | { palette: PaletteOutput } | undefined
): color is { palette: PaletteOutput } {
  return 'palette' in (color ?? {});
}

export function getContinuity(
  rangeMin: number | null,
  rangeMax: number | null
): 'all' | 'above' | 'below' | 'none' {
  return rangeMin === null && rangeMax === null
    ? 'all'
    : rangeMax === null
      ? 'above'
      : rangeMin === null
        ? 'below'
        : 'none';
}

/**
 * Merges a trailing same-color continuation step that was added by
 * `fromColorByValueLensStateToAPI` to split a single band open at both ends (continuity 'all').
 *
 * This only applies to the exact two-step shape produced for a single logical
 * stop. When the first step has an explicit lower bound, preserve both steps
 * even if they share a color: the boundary can mark a gauge tick.
 *
 * The trailing step is identified as: same color as the previous step,
 * contiguous boundary (`gte` === prev `lt`/`lte`), and no upper bound.
 */
function mergeTrailingSameColorStep(steps: ColorByValueStep[]): ColorByValueStep[] {
  if (steps.length !== 2 || steps[0].gte != null) return steps;

  const [first, last] = steps;
  const isTrailingContinuation =
    last.lt == null &&
    last.lte == null &&
    last.color === first.color &&
    last.gte != null &&
    last.gte === (first.lt ?? first.lte);

  return isTrailingContinuation ? [first] : steps;
}

/**
 * Builds the Lens palette state for a named palette. A named palette doesn't need to
 * have per-band `stops`/`colorStops`: its colors are derived at render time from the
 * palette id + `steps` (see `getOverridePaletteColors`). Only three things matter:
 * - `steps`: how many bands to split the domain into (`numberOfBands`).
 * - `rangeType`: `percent` by default, or `number` when `useNumericRange` is `true`. Named
 *   palettes color a percentage domain; single-value charts (single-value metric charts and
 * legacy metric) opt into a numeric one.
 * - `continuity`: always `all`. A distributed palette spreads its colors across the whole
 *   domain, but the range bounds it colors against are not always the recalculated data
 *   min/max: charts like `metric` with a user-defined max use that max as the 100% bound, so
 *   values can fall above (or below) it. Opening both ends (`all`) ensures those out-of-range
 *   values still receive the nearest band color instead of being left uncolored.
 */
function buildNamedPaletteLensState({
  palette,
  numberOfBands,
  useNumericRange,
}: {
  palette: string;
  numberOfBands: number;
  useNumericRange: boolean;
}): PaletteOutput<CustomPaletteParams> {
  return {
    type: 'palette',
    name: palette,
    params: {
      name: palette,
      reverse: false, // the stops own the color order, the reverse flag is a no-op
      rangeType: useNumericRange ? 'number' : 'percent',
      // distributed palettes span the full domain; the recalculated min/max act as bounds except for the cases
      // where we use a user-defined max or min. In those cases, we need to open both ends to ensure that
      // values outside the range are still colored.
      continuity: 'all',
      steps: numberOfBands,
    },
  };
}

/**
 * API -> Lens state for a `distributed_palette` or the deprecated `legacy_dynamic`.
 * - `continuity` is always `all`; opening both bounds keeps values outside the effective range
 *   (e.g. above a metric's user-defined max) colored with the nearest band.
 * - `numberOfBands` is the per-chart default band count used to split the domain, unless the
 *   config carries its own `steps`.
 * - `useNumericRange` defaults to `false` (`percent`). Single-value charts (metric without
 *   a max or breakdown, and legacy metric) pass `true` (`number`) instead, since they color a
 *   single value across an absolute range where percentages are meaningless.
 */
function fromColorByValuePaletteAPIToLensState(
  config: ColorByValuePaletteType | Extract<ColorByValueType, { type: 'legacy_dynamic' }>,
  numberOfBands: number = DEFAULT_COLOR_STEPS,
  useNumericRange: boolean = false
): PaletteOutput<CustomPaletteParams> {
  const { palette } = config;
  return buildNamedPaletteLensState({
    palette,
    numberOfBands:
      (config.type === 'distributed_palette' ? config.steps : undefined) ?? numberOfBands,
    useNumericRange,
  });
}

/**
 * API -> Lens state entry point for color by value. Routes on the config `type`:
 * - `distributed_palette` / `legacy_dynamic` -> a named palette whose bands are owned by the
 *   palette service (`numberOfBands` and `useNumericRange` configure the band count and range).
 * - `dynamic` -> a `custom` palette with explicit per-band `stops`/`colorStops` and numeric
 *   `rangeMin`/`rangeMax` derived from the steps; `numberOfBands`/`useNumericRange` do not apply.
 */
export function fromColorByValueAPIToLensState(
  config?: ColorByValueType,
  numberOfBands?: number,
  useNumericRange: boolean = false
): PaletteOutput<CustomPaletteParams> | undefined {
  if (!config) return;

  // `legacy_dynamic` is parse-only (deprecated) and is rebuilt as a named palette.
  if (config.type === 'distributed_palette' || config.type === 'legacy_dynamic') {
    return fromColorByValuePaletteAPIToLensState(config, numberOfBands, useNumericRange);
  }

  // Derive range bounds from original steps BEFORE merging, so that a trailing
  // open-ended continuation step correctly produces rangeMax = null.
  const rawFirst = config.steps[0];
  const rawLast = config.steps.at(-1);
  const rangeMin = rawFirst?.gte ?? null;
  const rangeMax = rawLast?.lt ?? rawLast?.lte ?? null;

  const effectiveSteps = mergeTrailingSameColorStep(config.steps);
  const isSingleBand = effectiveSteps.length === 1;

  const stops = effectiveSteps.map(({ gte, lt, lte, color }): ColorStop => ({
    color,
    // A single band with no upper bound stores its lower bound: a `null` stop renders as 0, which
    // the gauge draws as a band edge. State -> API reads a single band's bounds from the range.
    // @ts-expect-error - This can be null
    stop: lt ?? lte ?? (isSingleBand ? gte : null) ?? null,
  }));

  const colorStops = effectiveSteps.map(({ gte, color }): ColorStop => ({
    color,
    // @ts-expect-error - This can be null
    stop: gte ?? null,
  }));

  return {
    type: 'palette',
    name: CUSTOM_PALETTE,
    params: {
      name: CUSTOM_PALETTE,
      reverse: false, // the stops own the color order, the reverse flag is a no-op
      // @ts-expect-error - This can be null
      rangeMin,
      // @ts-expect-error - This can be null
      rangeMax,
      rangeType: paletteRangeCompat.toState(config.range ?? 'absolute'),
      stops,
      colorStops,
      continuity: getContinuity(rangeMin, rangeMax),
    },
  };
}

export function getRangeValue(value?: number | null): number | null {
  if (value === undefined || value === null || !isFinite(value)) return null;
  return value;
}

/**
 * State -> API steps for a custom palette with a single band. Its bounds are `rangeMin` and
 * `rangeMax`, not the data max the editor stores in the stop at edit time.
 * A band open at both ends has no bound to write, so it is split at its stop (or 0 if there
 * was no data) into two steps of the same color, which API -> state merges back.
 */
function getSingleBandSteps(
  { stop, color }: ColorStop,
  {
    rangeMin,
    rangeMax,
    isOpenBelow,
    isOpenAbove,
  }: {
    rangeMin: number | null;
    rangeMax: number | null;
    isOpenBelow: boolean;
    isOpenAbove: boolean;
  }
): ColorByValueStep[] {
  const gte = isOpenBelow ? null : rangeMin;
  // A closed upper bound falls back to the stop for older states that do not store `rangeMax`
  const lte = isOpenAbove ? null : (rangeMax ?? getRangeValue(stop));

  if (gte === null && lte === null) {
    const split = getRangeValue(stop) ?? 0;
    return [
      { lt: split, color },
      { gte: split, color },
    ];
  }

  return [{ ...(gte !== null && { gte }), ...(lte !== null && { lte }), color }];
}

/**
 * Lens state -> API for color by value; inverse of {@link fromColorByValueAPIToLensState}.
 * - A named (non-custom) palette becomes a `distributed_palette`: per-band stops are dropped
 *   since the palette service owns the band distribution. Its band count (`steps`) is kept
 *   unless it equals `defaultBandCount`, the chart's default that API -> state applies.
 * - A custom palette becomes a `dynamic` config, rematerializing each stop as a
 *   `{ gte, lt | lte, color }` step. The stored stops already own the color order, so the
 *   historical `reverse` flag is ignored. A single band takes its bounds from the range, see
 *   {@link getSingleBandSteps}.
 */
export function fromColorByValueLensStateToAPI(
  config: PaletteOutput<CustomPaletteParams> | undefined,
  defaultBandCount?: number
): Exclude<ColorByValueType, { type: 'legacy_dynamic' }> | undefined {
  const colorParams = config?.params;

  if (!colorParams) return;
  // config.name is the root palette identifier used by the runtime palette service
  const palette = config.name ?? colorParams.name ?? CUSTOM_PALETTE;
  const rangeMin = getRangeValue(colorParams.rangeMin);
  const rangeMax = getRangeValue(colorParams.rangeMax);

  // A named (non-custom) palette maps to a `distributed_palette`, where the palette
  // service owns the individual bands, so the per-band stops are dropped. Only the band
  // count (`steps`) is kept.
  if (palette !== CUSTOM_PALETTE) {
    // `complimentary` is the legacy misspelling of `complementary`
    // (https://github.com/elastic/kibana/issues/161194). Runtime canonicalizes it before rendering,
    // so we map only that alias here
    const canonicalPalette =
      palette === LEGACY_COMPLIMENTARY_PALETTE ? COMPLEMENTARY_PALETTE : palette;
    if (!isValidDistributedPaletteId(canonicalPalette)) {
      return;
    }
    return {
      type: 'distributed_palette',
      palette: canonicalPalette,
      // `steps` is only written when it differs from the chart default, which API -> SO restores
      ...(colorParams.steps != null &&
        colorParams.steps !== defaultBandCount && { steps: colorParams.steps }),
    };
  }

  const { rangeType, continuity: rawContinuity } = colorParams;
  // The stops are the only source of color order. The `reverse` flag is a historical memo that the
  // transform must not apply. Every editor that ever wrote `reverse: true` also saved the
  // stops already reversed, so re-applying it here would double-reverse migrated panels.
  const stops = colorParams.stops ?? [];
  // Continuity drives the open/closed bounds on the first and last API steps.
  // An open bound (no gte/lte) signals that the color extends beyond the defined range.
  // When the SO omits `continuity` (common for older/real panels), fall back to deriving
  // it from the range bounds.
  const continuity = rawContinuity ?? getContinuity(rangeMin, rangeMax);
  const isOpenBelow = continuity === 'below' || continuity === 'all';
  const isOpenAbove = continuity === 'above' || continuity === 'all';

  const range = paletteRangeCompat.toAPI(rangeType) ?? LENS_DEFAULT_COLOR_BY_VALUE_RANGE_TYPE;

  if (stops.length === 1) {
    return {
      type: 'dynamic',
      range,
      steps: getSingleBandSteps(stops[0], { rangeMin, rangeMax, isOpenBelow, isOpenAbove }),
    };
  }

  const steps = stops.map((step, i): ColorByValueStep => {
    const { stop: currentStop, color } = step;
    if (i === 0) {
      return {
        ...(!isOpenBelow && rangeMin !== null && { gte: rangeMin }),
        lt: currentStop,
        color,
      };
    }

    const prevStop = stops[i - 1].stop ?? undefined;

    if (i === stops.length - 1) {
      return {
        gte: prevStop,
        ...(!isOpenAbove && rangeMax !== null && { lte: rangeMax }),
        color,
      };
    }

    return {
      gte: prevStop,
      lt: currentStop,
      color,
    };
  });

  return {
    type: 'dynamic',
    range,
    steps,
  };
}

/**
 * Where a single value with no max and no breakdown sits in the palette's percent range: the
 * metric runtime colors it against bounds of `[0, SINGLE_VALUE_PALETTE_RANGE_FACTOR * value]`
 * (see `getDataBoundsForPalette`), so the value is always at the same percent of the range.
 */
const SINGLE_VALUE_PERCENT = 100 / SINGLE_VALUE_PALETTE_RANGE_FACTOR;

/**
 * The color a percent-ranged palette paints a single value. Such a palette can't respond to the
 * data, so it is equivalent to a static color.
 * - custom: the band that contains 50%.
 * - named: the band that contains 50% when `steps` uniform bands span the range.
 *
 * This is a best-effort conversion and is not theme-aware: named palette colors come from the
 * default (Borealis) palettes, so another theme's variants (e.g. legacy `amsterdam`) are not
 * reflected. It returns `undefined`, and the caller falls back to no color, when there is no
 * palette, the palette can't be resolved, or 50% falls outside every band.
 */
export function getSingleValuePercentColor(
  palette: PaletteOutput<CustomPaletteParams> | undefined
): string | undefined {
  const colorByValue = fromColorByValueLensStateToAPI(palette);

  if (colorByValue?.type === 'distributed_palette') {
    const bands = palette?.params?.steps || palette?.params?.stops?.length || DEFAULT_COLOR_STEPS;
    const colors = getPalettes(false).query(colorByValue.palette)?.colors(bands);
    if (!colors?.length) {
      return;
    }
    // Same rule as the runtime's uniform band lookup (`findColorSegment`)
    const step = 100 / colors.length;
    return colors[colors.findIndex((_, i) => SINGLE_VALUE_PERCENT <= (1 + i) * step)];
  }

  if (colorByValue?.type !== 'dynamic') {
    return;
  }

  return colorByValue.steps.find(
    ({ gte, lt, lte }) =>
      (gte == null || gte <= SINGLE_VALUE_PERCENT) &&
      (lt != null ? SINGLE_VALUE_PERCENT < lt : lte == null || SINGLE_VALUE_PERCENT <= lte)
  )?.color;
}

export function fromStaticColorLensStateToAPI(
  color: string | undefined
): StaticColorType | undefined {
  if (!color) {
    return;
  }
  return {
    type: 'static',
    color,
  };
}
export function fromStaticColorAPIToLensState(
  color: StaticColorType | undefined
): { color: string } | undefined {
  if (!color) {
    return;
  }
  return { color: color.color };
}

function fromColorLensStateToAPI(
  color: ColorMapping.CategoricalColor | ColorMapping.ColorCode
): ColorMappingColorDefType {
  if (color.type === 'colorCode') {
    return {
      type: 'color_code',
      value: color.colorCode,
    };
  }
  return {
    type: 'from_palette',
    palette: color.paletteId,
    index: color.colorIndex,
  };
}

// Mirrors `SerializedRangeKey` from `@kbn/data-plugin/common`.
interface SerializedRangeKey {
  type: 'rangeKey';
  from: string | number | null;
  to: string | number | null;
  ranges: Array<
    Partial<{
      from: string | number | null;
      to: string | number | null;
      label: string;
    }>
  >;
}

// The SO stores an open-ended range bound as `null`. The API omits it.
const toAPIRangeBounds = ({
  from,
  to,
}: Partial<Pick<SerializedRangeKey, 'from' | 'to'>>): Pick<RangeKeyType, 'from' | 'to'> => ({
  ...(from != null && { from }),
  ...(to != null && { to }),
});

const toStateRangeBounds = ({
  from,
  to,
}: Pick<RangeKeyType, 'from' | 'to'>): Pick<SerializedRangeKey, 'from' | 'to'> => ({
  from: from ?? null,
  to: to ?? null,
});

function mapSerializedValueToAPI(value: unknown): SerializableValueType {
  if (value !== null && typeof value === 'object' && 'type' in value) {
    if (value.type === 'multiFieldKey') {
      return { ...value, type: 'multi_field_key' } as SerializableValueType;
    }
    if (value.type === 'rangeKey') {
      const { from, to, ranges } = value as SerializedRangeKey;
      return {
        type: 'range_key',
        ...toAPIRangeBounds({ from, to }),
        ranges: ranges.map(({ label, ...bounds }) => ({
          ...toAPIRangeBounds(bounds),
          label: label ?? '',
        })),
      } satisfies SerializableValueType;
    }
  }
  return value as SerializableValueType;
}

function mapSerializedValueFromAPI(value: SerializableValueType): unknown {
  if (value !== null && typeof value === 'object' && 'type' in value) {
    if (value.type === 'multi_field_key') {
      return { ...value, type: 'multiFieldKey' };
    }
    if (value.type === 'range_key') {
      const { from, to, ranges } = value as RangeKeyType;
      const stateValue: SerializedRangeKey = {
        type: 'rangeKey',
        ...toStateRangeBounds({ from, to }),
        ranges: ranges.map(({ label, ...bounds }) => ({ ...toStateRangeBounds(bounds), label })),
      };
      return stateValue;
    }
  }
  return value;
}

/**
 * Mirrors the renderable rule shapes from `ColorAssignmentMatcher#getKey`:
 *   - `raw` -> serialized value.
 *   - `match` with `matchEntireWord: true` -> bare pattern string; lowercased
 *     when `matchCase` is falsy (matcher lowercases the rule side on lookup).
 * Other shapes (`match` with `matchEntireWord: false`, `regex`, `range`) are not
 * renderable and are silently dropped.
 *
 * Round-trip rebuilds everything as `type: 'raw'` (see `fromRulesAPIToLensState`).
 * Render-equivalent for editor-produced match rules, since both reduce to the
 * same `String(rawValue)` lookup.
 */
function fromRulesLensStateToAPI(rules: ColorMapping.ColorRule[]): SerializableValueType[] {
  const isRawRule = (
    rule: ColorMapping.ColorRule
  ): rule is Extract<ColorMapping.ColorRule, { type: 'raw' }> => rule.type === 'raw';

  const isRenderableMatchRule = (
    rule: ColorMapping.ColorRule
  ): rule is Extract<ColorMapping.ColorRule, { type: 'match' }> =>
    rule.type === 'match' && rule.matchEntireWord === true;

  return rules
    .filter(
      (rule): rule is Extract<ColorMapping.ColorRule, { type: 'raw' | 'match' }> =>
        isRawRule(rule) || isRenderableMatchRule(rule)
    )
    .map((rule) =>
      isRawRule(rule)
        ? mapSerializedValueToAPI(rule.value)
        : rule.matchCase
          ? rule.pattern
          : rule.pattern.toLowerCase()
    );
}

function isLensStateCategoricalConfigColorMapping(
  colorMapping: ColorMapping.Config
): colorMapping is ColorMapping.CategoricalConfig {
  return colorMapping.colorMode.type === 'categorical';
}

function fromUnassignedColorLensStateToAPI(
  color: ColorMapping.CategoricalColor | ColorMapping.ColorCode | ColorMapping.LoopColor | undefined
): UnassignedColorType | undefined {
  if (!color || color.type === 'loop') {
    return undefined;
  }
  return fromColorLensStateToAPI(color);
}

export function fromColorMappingLensStateToAPI(
  colorMapping: ColorMapping.Config | undefined,
  legacyPalette?: PaletteOutput
): ColorMappingType | undefined {
  if (legacyPalette && !colorMapping) {
    return {
      mode: 'categorical',
      palette: `${LEGACY_PALETTE_PREFIX}${legacyPalette.name}`,
      mapping: [],
    } satisfies ColorMappingCategoricalType;
  }
  if (!colorMapping) {
    return;
  }

  const unassigned = fromUnassignedColorLensStateToAPI(colorMapping.specialAssignments[0]?.color);
  if (isLensStateCategoricalConfigColorMapping(colorMapping)) {
    return {
      mode: 'categorical',
      palette: colorMapping.paletteId,
      mapping: colorMapping.assignments.map(({ rules, color }) => {
        return {
          values: fromRulesLensStateToAPI(rules),
          color: fromColorLensStateToAPI(color),
        };
      }),
      ...(unassigned ? { unassigned } : {}),
    } satisfies ColorMappingCategoricalType;
  }

  // because of early return above, we know it is a gradient at this point so casting is safe
  const colorMode = colorMapping.colorMode as ColorMapping.GradientColorMode;
  const colorAssignments = colorMapping.assignments;

  return {
    mode: 'gradient',
    palette: colorMapping.paletteId,
    mapping: colorAssignments.map(({ rules }) => {
      return {
        values: fromRulesLensStateToAPI(rules),
      };
    }),
    sort: (colorMapping.colorMode as ColorMapping.GradientColorMode).sort,
    gradient: colorMode.steps.map((color) => fromColorLensStateToAPI(color)),
    ...(unassigned ? { unassigned } : {}),
  } satisfies ColorMappingGradientType;
}

function fromColorDefAPIToLensState(
  color: ColorMappingColorDefType
): ColorMapping.CategoricalColor | ColorMapping.ColorCode {
  if (color.type === 'color_code') {
    return {
      type: 'colorCode',
      colorCode: color.value,
    };
  }
  return {
    type: 'categorical',
    paletteId: (color.palette as KbnPaletteId) ?? LENS_DEFAULT_COLOR_MAPPING_PALETTE,
    colorIndex: color.index,
  };
}

function fromRulesAPIToLensState(values: SerializableValueType[]): ColorMapping.ColorRule[] {
  return values.map((value): ColorMapping.ColorRule => {
    return {
      type: 'raw',
      value: mapSerializedValueFromAPI(value),
    };
  });
}

function isAPICategoricalConfigColorMapping(
  colorMapping: ColorMappingType
): colorMapping is Extract<ColorMappingType, { mode: 'categorical' }> {
  return colorMapping.mode === 'categorical';
}

function fromAPIMappingToAssignments(
  colorMapping: ColorMappingType | undefined
): Array<
  ColorMapping.AssignmentBase<
    ColorMapping.ColorRule,
    ColorMapping.CategoricalColor | ColorMapping.ColorCode | ColorMapping.GradientColor
  >
> {
  if (!colorMapping || !colorMapping.mapping) {
    return [];
  }
  if (isAPICategoricalConfigColorMapping(colorMapping)) {
    return colorMapping.mapping.map((assignment) => {
      return {
        rules: fromRulesAPIToLensState(assignment.values),
        color: fromColorDefAPIToLensState(assignment.color),
      };
    });
  }
  return colorMapping.mapping.map((assignment) => {
    return {
      rules: fromRulesAPIToLensState(assignment.values),
      color: { type: 'gradient' },
    };
  });
}

export function fromColorMappingAPIToLensState(
  colorMapping: ColorMappingType | undefined
): { colorMapping: ColorMapping.Config } | { palette: PaletteOutput } | undefined {
  if (!colorMapping) {
    return;
  }
  if (colorMapping.palette.includes(LEGACY_PALETTE_PREFIX)) {
    return {
      palette: { type: 'palette', name: colorMapping.palette.replace(LEGACY_PALETTE_PREFIX, '') }, // remove the prefix
    };
  }

  const specialAssignments: ColorMapping.SpecialAssignment[] = [
    {
      rules: [
        {
          type: 'other',
        },
      ],
      color: colorMapping.unassigned
        ? fromColorDefAPIToLensState(colorMapping.unassigned)
        : { type: 'loop' },
    },
  ];
  const assignments = fromAPIMappingToAssignments(colorMapping);
  const colorMode: ColorMapping.Config['colorMode'] =
    colorMapping.mode !== 'gradient'
      ? { type: colorMapping.mode }
      : {
          type: colorMapping.mode,
          steps: colorMapping.gradient?.map(fromColorDefAPIToLensState) ?? [],
          sort: colorMapping.sort ?? 'asc',
        };

  return {
    colorMapping: {
      colorMode,
      paletteId: colorMapping.palette as KbnPaletteId,
      assignments,
      specialAssignments,
    },
  };
}

export function isColorByValueColor(color?: AllColoringTypes): color is ColorByValueType {
  if (!color || !('type' in color)) return false;
  return (
    color.type === 'dynamic' ||
    color.type === 'distributed_palette' ||
    color.type === 'legacy_dynamic'
  );
}

export function isColorByValuePalette(color?: AllColoringTypes): color is ColorByValuePaletteType {
  return !!color && 'type' in color && color.type === 'distributed_palette';
}

export function isColorByValueAbsolute(color?: AllColoringTypes): color is ColorByValueAbsolute {
  return isColorByValueColor(color) && 'range' in color && color.range === 'absolute';
}

export function isColorMappingColor(color?: AllColoringTypes): color is ColorMappingType {
  if (!color || !('mode' in color)) return false;
  return color.mode === 'categorical' || color.mode === 'gradient';
}

export function isNoColor(color?: AllColoringTypes): color is NoColorType {
  return !!color && 'type' in color && color.type === 'none';
}

export function isAutoColor(color?: AllColoringTypes): color is AutoColorType {
  return !!color && 'type' in color && color.type === 'auto';
}
