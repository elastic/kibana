/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '@kbn/core-chrome-layout-constants';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiColorPalettePicker,
  EuiColorPicker,
  EuiColorPickerSwatch,
  EuiCopy,
  EuiEmptyPrompt,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiHorizontalRule,
  EuiIcon,
  EuiIconTip,
  EuiListGroup,
  EuiListGroupItem,
  EuiPanel,
  EuiPopover,
  EuiRange,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  EuiTourStep,
  useEuiTheme,
  useGeneratedHtmlId,
  type EuiColorPalettePickerPaletteProps,
  type EuiThemeComputed,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/css';
import {
  getEffectiveEntityHealth,
  useChaosModeEnabled,
  useEntityDisplayName,
} from '@kbn/entity-centric-lab-flyout';
import type { Entity, EntityCategoryId } from './fake_entities';
import {
  getCategoryDescriptor,
  categoriesIncludingAws,
  getVisibleEntityCategories,
  isCategoryHiddenInElasticOn,
} from './fake_entities';
import { labThings } from '../lab_terminology';
import { CLOUD_PROVIDERS, type CloudProviderDescriptor } from './cloud_providers';
import { CLOUD_PROVIDER_FILTER_ALL, filterEntitiesByProvider } from './cloud_provider_filter';
import {
  ENTITY_HEALTH_METRIC,
  STAT_OPTIONS,
  alertHintFromEntity,
  bucketKeyFor,
  builtInMetricSignature,
  effectiveStatForMetric,
  metricStatSelectionLockHelpText,
  metricStatSelectionLocked,
  ENTITY_ALERTS_METRIC,
  AGGREGATION_TYPES,
  CUSTOM_METRIC_PREFIX,
  ENTITY_ALERTS_METRIC_ID,
  customMetricDisplayLabel,
  findMetric,
  getBucketMetrics,
  getMetricLegend,
  getPlausibleFields,
  getStatLabel,
  isCustomMetricId,
  loadCustomMetrics,
  resolveMetricReading,
  saveCustomMetrics,
  resolveMetricSparkline,
  setMetricRefreshSalt,
  TONE_LABEL,
  toneColor,
  type AggregationType,
  type BucketKey,
  type CustomMetricDefinition,
  type MetricDescriptor,
  type MetricReading,
  type MetricTone,
  type StatId,
} from './bucket_metrics';
import { hexMapLegendDescription, hexMapLegendMetricLabel } from './column_header_info';
import {
  getDefaultBucketSelection,
  useBucketMetricSelection,
  type BucketSelection,
} from './use_bucket_metric_selection';
import {
  UNGROUPED_LABEL,
  groupEntities,
  type EntityGroupNode,
  type GroupByFieldDef,
} from './entity_group_by';
import { DEFAULT_LIST_DENSITY, getHexPanelPadding, type ListDensity } from './list_density';
import {
  MAX_RULES,
  MAX_STEPS,
  MIN_RULES,
  MIN_STEPS,
  PALETTE_OPTIONS,
  STEP_RULES_VERSION,
  getPaletteColors,
  resolveColoringRange,
  resolvePaletteColor,
  resolveStepColor,
  type ColorMode,
  type ColoringConfig,
  type PaletteId,
  type PaletteType,
  type StepRule,
} from './palette_coloring';
import { useVariation } from './variation_context';
import {
  CATEGORY_RESOURCE_TYPE_ALL,
  CategoryResourceTypeFilter,
  KUBERNETES_FILTER_ALL,
  KUBERNETES_RESOURCE_TYPE_ALL,
  KubernetesClusterFilter,
  KubernetesResourceTypeFilter,
  filterEntitiesByResourceType,
  filterEntitiesByCategoryType,
  getEntityTypeLabels,
  getKubernetesClusterNames,
  filterKubernetesEntities,
  groupKubernetesEntities,
  inventoryEntityTypeLabel,
  kubernetesSubTypeDisplayLabel,
  type KubernetesGroupBy,
  type KubernetesResourceType,
} from './kubernetes_cluster_filter';
import { measureInventoryPushInsetPx } from './inventory_push_inset';
import {
  formatInventoryAlertRatioLabel,
  formatInventoryNavCount,
} from './inventory_nav_count_format';
import { AlertStatusBadge } from './alert_status_badge';
import { entityTypeLogo } from './entity_type_logo';
import {
  resolveHexTileRelatedFilterActions,
  type HexTileRelatedFilterApplyArgs,
} from './hex_tile_related_filters';
import { HEX_TILE_TOOLTIP_GAP_PX, HEX_TILE_TOOLTIP_WIDTH } from './hex_tile_tooltip_geometry';
import { HexTileK8sContextActions } from './hex_tile_k8s_context_badges';

interface Props {
  readonly entities: readonly Entity[];
  readonly onSelectEntity: (entityName: string) => void;
  /**
   * Name of the entity whose flyout is currently open, if any. The matching
   * hexagon renders a persistent selected state so the user can tell which
   * cell the flyout describes (especially when the flyout doesn't overlap it).
   */
  readonly selectedEntityName?: string | null;
  /**
   * When true, Cloud entities are grouped by provider (AWS / GCP /
   * Azure) then by service, matching the nested left-nav. When false,
   * Cloud falls back to the flat "group by type" card. Driven by the
   * discreet toolbar toggle (`useCloudHierarchyEnabled`).
   */
  readonly groupCloudByProvider?: boolean;
  /**
   * When true the outer category panel + header is omitted because the
   * page is already scoped to a single category and the title + count
   * are shown in the page header. Sub-type rows still render normally.
   */
  readonly hideCategoryHeader?: boolean;
  /**
   * When true (ElasticOn), each bucket's pencil flyout exposes the
   * value-ramp coloring options (Gradient / Steps palette, number of
   * colors, reverse, auto range, min / max) modelled on the classic
   * Infrastructure inventory legend, and stored palette configs are
   * honoured when rendering tiles. Everywhere else tiles stay on the
   * severity tones regardless of any persisted config.
   */
  readonly enablePaletteColoring?: boolean;
  /**
   * Bumped by the ElasticOn Inventory auto-refresh (and manual refresh) so
   * tiles re-roll their synthesized readings — see `setMetricRefreshSalt`.
   * Purely a cache-buster for the per-row memoization; the actual new
   * values come from the salted hash.
   */
  readonly refreshTick?: number;
  /**
   * ElasticOn "Group by" override. When set (a non-default grouping of 1–2
   * fields), the grid abandons the per-category / per-type layout and renders
   * one card per level-1 bucket, health-coloured (mixed types can share a
   * bucket, so a per-type metric catalog no longer applies). Undefined keeps
   * the built-in Category → Type layout untouched.
   */
  readonly customGroupBy?: readonly GroupByFieldDef[];
  /**
   * When set, wraps the first Color By dropdown with an `EuiTourStep`.
   * Managed by the feature tour in `all_entities_view.tsx`.
   */
  readonly colorByTourStep?: {
    isOpen: boolean;
    step: number;
    stepsTotal: number;
    onNext: () => void;
    onClose: () => void;
  };
  /** Page-level density — only changes hex card panel padding. */
  readonly density?: ListDensity;
  /** Hex tile tooltip “Filter for” (entity name or K8s facet when scoped). */
  readonly onHexTileFilterFor?: (entity: Entity, bucketKey: BucketKey | undefined) => void;
  /** Hex tile “See related resources” footer (K8s facet + resource type). */
  readonly onHexTileRelatedFilter?: (entity: Entity, apply: HexTileRelatedFilterApplyArgs) => void;
  /** Full K8s inventory for related-action counts (unfiltered base set). */
  readonly k8sRelatedInventory?: readonly Entity[];
}

export type HexTileFilterForHandler = NonNullable<Props['onHexTileFilterFor']>;
export type HexTileRelatedFilterHandler = NonNullable<Props['onHexTileRelatedFilter']>;

/**
 * Canonical name of the currently-selected entity, shared down the deeply
 * nested card/row tree so {@link MetricTile} can flag its own selected state
 * without every intermediate component having to forward the prop.
 */
const SelectedEntityContext = createContext<string | null>(null);

/**
 * Tour step config for the Color By dropdown. Only the first rendered
 * `ColorByPopover` consumes this (via `useRef` flag) so the tour anchors
 * to a single dropdown rather than wrapping every card.
 */
type ColorByTourConfig = Props['colorByTourStep'];
const ColorByTourContext = createContext<ColorByTourConfig>(undefined);
const ColorByTourClaimedContext = createContext<React.MutableRefObject<boolean> | null>(null);

/** Only one hex-map Color by menu is open. The value is that block's bucket key. */
const ColorByPopoverOpenContext = createContext<{
  readonly openBucketKey: BucketKey | null;
  readonly setOpenBucketKey: React.Dispatch<React.SetStateAction<BucketKey | null>>;
} | null>(null);

/**
 * Whether value-ramp palette coloring is available (ElasticOn). Threaded
 * via context so the many intermediate card components don't each have to
 * forward the flag down to `SubTypeRow` / `CategoryCardInner`.
 */
const PaletteColoringEnabledContext = createContext<boolean>(false);

/**
 * When true the outer category panel + header is skipped because the
 * page is already scoped to a single category. Sub-type rows still render.
 */
const HideCategoryHeaderContext = createContext<boolean>(false);

const HexTileFilterForContext = createContext<HexTileFilterForHandler | undefined>(undefined);
const HexTileRelatedFilterContext = createContext<HexTileRelatedFilterHandler | undefined>(
  undefined
);
const HexTileRelatedInventoryContext = createContext<readonly Entity[]>([]);
const HexTileOpenEntityContext = createContext<((entityName: string) => void) | undefined>(
  undefined
);

/**
 * Auto-refresh cache-buster (see {@link setMetricRefreshSalt}). Threaded so
 * `BucketTileRow` can list it as a memo dependency and recompute readings
 * when the ElasticOn Inventory refreshes.
 */
const RefreshTickContext = createContext<number>(0);

/** Page density — hex cards read this for panel padding only. */
const InventoryDensityContext = createContext<ListDensity>(DEFAULT_LIST_DENSITY);

const HexPanel = ({
  children,
  ...rest
}: Omit<React.ComponentProps<typeof EuiPanel>, 'paddingSize' | 'hasBorder' | 'hasShadow'> & {
  children?: React.ReactNode;
}) => {
  const density = useContext(InventoryDensityContext);
  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize={getHexPanelPadding(density)} {...rest}>
      {children}
    </EuiPanel>
  );
};

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------

/** Parse an `rgb()`/`rgba()`/hex color into RGBA components (a in [0,1]). */
const parseColor = (color: string): { r: number; g: number; b: number; a: number } | null => {
  const value = color.trim();
  const rgbMatch = value.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbMatch) {
    const parts = rgbMatch[1].split(',').map((part) => parseFloat(part.trim()));
    if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }
  const hexMatch = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((char) => char + char)
        .join('');
    }
    if (hex.length === 6) hex += 'ff';
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: parseInt(hex.slice(6, 8), 16) / 255,
    };
  }
  return null;
};

const toHexByte = (value: number): string =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');

/**
 * Flatten a (possibly semi-transparent) foreground colour over an opaque
 * background into a solid hex. The severity tiles paint a translucent
 * `toneColor` over the light page, so flattening the same tone over the
 * page background yields the exact solid colour the eye sees — which,
 * unlike the raw `rgba(...)`, renders correctly in `EuiColorPicker`.
 */
const flattenColor = (foreground: string, background: string): string => {
  const fg = parseColor(foreground);
  if (!fg) return foreground;
  const bg = parseColor(background) ?? { r: 255, g: 255, b: 255, a: 1 };
  const r = fg.r * fg.a + bg.r * (1 - fg.a);
  const g = fg.g * fg.a + bg.g * (1 - fg.a);
  const b = fg.b * fg.a + bg.b * (1 - fg.a);
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
};

/** Opaque colour for a severity tile tone. */
const solidToneColor = (tone: MetricTone, euiTheme: EuiThemeComputed): string =>
  toneColor(tone, euiTheme);

/**
 * Label for a default step, taken from the same legend the hex map
 * shows for this metric (`< 200ms`, `200ms – 500ms`, `≥ 500ms`) so
 * Custom → Steps opens with the bands already on screen.
 */
const defaultStepLabel = (metric: MetricDescriptor, tone: MetricTone): string =>
  getMetricLegend(metric).find((entry) => entry.tone === tone)?.label ?? TONE_LABEL[tone];

/**
 * Default Steps rules for a numeric metric: one threshold per severity
 * band at the metric's own warn/crit values, labelled with the hex-map
 * legend for that band and coloured with the same translucent
 * `toneColor` Automatic tiles paint. Unedited Steps therefore stays
 * pixel-identical to Automatic after Apply. The editor flattens these
 * for the colour picker; Apply drops the seed rather than persisting
 * picker-normalized hexes, so a round-trip through Custom → Steps →
 * Apply cannot drift the grid.
 */
const buildDefaultStepRules = (
  metric: MetricDescriptor,
  euiTheme: EuiThemeComputed
): StepRule[] => {
  if (metric.kind !== 'numeric') return [];
  const goodColor = toneColor('good', euiTheme);
  const warningColor = toneColor('warning', euiTheme);
  const dangerColor = toneColor('danger', euiTheme);
  const { warn, crit, direction } = metric.thresholds;
  const minValue = Math.round(metric.range.min);
  if (direction === 'asc') {
    return [
      { color: goodColor, label: defaultStepLabel(metric, 'good'), value: minValue },
      { color: warningColor, label: defaultStepLabel(metric, 'warning'), value: warn },
      { color: dangerColor, label: defaultStepLabel(metric, 'danger'), value: crit },
    ];
  }
  return [
    { color: dangerColor, label: defaultStepLabel(metric, 'danger'), value: minValue },
    { color: warningColor, label: defaultStepLabel(metric, 'warning'), value: crit },
    { color: goodColor, label: defaultStepLabel(metric, 'good'), value: warn },
  ];
};

/** Earlier Steps seeds used Infrastructure "Good / Warning / Critical". */
const LEGACY_STEP_LABEL: Record<string, string> = {
  Good: TONE_LABEL.good,
  Warning: TONE_LABEL.warning,
  Critical: TONE_LABEL.danger,
};

const withCurrentStepLabels = (rules: readonly StepRule[]): StepRule[] =>
  rules.map((rule) => ({
    ...rule,
    label: LEGACY_STEP_LABEL[rule.label] ?? rule.label,
  }));

/**
 * The rules a Steps config should render with: the user's persisted rules
 * once they've edited them *for this metric*, otherwise the freshly-
 * derived Automatic-matching defaults. Rules from another Color-by
 * metric (or from an earlier seed) must not override the current bands.
 */
const effectiveStepRules = (
  coloring: ColoringConfig,
  metric: MetricDescriptor,
  euiTheme: EuiThemeComputed
): readonly StepRule[] =>
  coloring.rules && coloring.rules.length > 0 && coloring.rulesMetricId === metric.id
    ? withCurrentStepLabels(coloring.rules)
    : buildDefaultStepRules(metric, euiTheme);

/** User-edited Steps rules for this metric — not the Automatic seed. */
const hasCustomStepRules = (coloring: ColoringConfig, metricId: string): boolean =>
  Boolean(
    coloring.mode === 'palette' &&
    coloring.type === 'steps' &&
    coloring.rules &&
    coloring.rules.length > 0 &&
    coloring.rulesMetricId === metricId
  );

// ---------------------------------------------------------------------------
// Tile
// ---------------------------------------------------------------------------

/**
 * Tone sort order — danger first, then warning, "in progress" /
 * unknown / idle states, finally good. Matches the metric legend's
 * left-to-right reading order ("worst → best") so the eye lands on
 * trouble spots first without having to scan the whole row.
 */
const TONE_RANK: Record<MetricTone, number> = {
  danger: 0,
  warning: 1,
  accent: 2,
  neutral: 3,
  subdued: 4,
  // `info` (blue, e.g. Succeeded Pods) ranks just before `good`:
  // completed end-states aren't actively healthy, but they're not a
  // problem either — visually grouped with the "fine" cluster on the
  // right of the row.
  info: 5,
  good: 6,
};

/** Base tooltip height for flip-above placement (footer actions add more). */
const TILE_TOOLTIP_HEIGHT_BASE = 260;
/** Long enough to cross the hairline gap between hexes without flickering. */
const TILE_TOOLTIP_HIDE_DELAY_MS = 80;
/** Rest on one hex before its card starts taking clicks. */
const TILE_TOOLTIP_ACTIONS_DELAY_MS = 320;
/** Buttons inside the hex card, in tab order. */
const TILE_TOOLTIP_FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const listTooltipFocusables = (root: HTMLElement): HTMLElement[] => [
  ...root.querySelectorAll<HTMLElement>(TILE_TOOLTIP_FOCUSABLE_SELECTOR),
];
/** Time to move from the hex onto the card once actions are open. */
const TILE_TOOLTIP_ACTIONS_HIDE_DELAY_MS = 280;
/** Charts-style summary is narrower than the action card. */
const HEX_CHARTS_TOOLTIP_WIDTH = 280;
const HEX_CHARTS_TOOLTIP_HEIGHT = 168;

const forwardTooltipWheel = (event: React.WheelEvent<HTMLElement>) => {
  const scrollEl = document.getElementById(APP_MAIN_SCROLL_CONTAINER_ID);
  if (!scrollEl) return;
  scrollEl.scrollBy({ left: event.deltaX, top: event.deltaY });
  event.preventDefault();
};

const estimateHexTileTooltipHeight = (
  entity: Entity,
  k8sRelatedInventory: readonly Entity[]
): number => {
  const relatedActionCount = resolveHexTileRelatedFilterActions(entity, k8sRelatedInventory).length;
  return TILE_TOOLTIP_HEIGHT_BASE + relatedActionCount * 44;
};

/** Left-nav-style hollow total or danger alerting/total for related-resource rows. */
const RelatedActionInventoryBadge = ({
  total,
  alerting,
}: {
  readonly total: number;
  readonly alerting: number;
}) => {
  if (alerting > 0) {
    const label = formatInventoryAlertRatioLabel(alerting, total);
    const tooltip = i18n.translate(
      'xpack.streams.entityCentricLab.entities.tileTooltip.related.alertRatioTooltip',
      {
        defaultMessage:
          '{alerting, plural, one {# resource} other {# resources}} with active alerts out of {total, number}',
        values: { alerting, total },
      }
    );
    return <AlertStatusBadge color="danger" label={label} tooltip={tooltip} />;
  }
  const tooltip = i18n.translate(
    'xpack.streams.entityCentricLab.entities.tileTooltip.related.inventoryTooltip',
    {
      defaultMessage: '{count, plural, one {# related resource} other {# related resources}}',
      values: { count: total },
    }
  );
  return (
    <EuiToolTip content={tooltip} disableScreenReaderOutput>
      <EuiBadge color="hollow">{formatInventoryNavCount(total)}</EuiBadge>
    </EuiToolTip>
  );
};

/**
 * Hover-card state for the tile grid. Anchored to the hovered tile in
 * viewport coordinates so the card can portal above push-flyout clipping.
 */
interface TileHover {
  readonly entity: Entity;
  readonly reading: MetricReading;
  /** Tile center X (viewport px), clamped to the visible inventory band. */
  readonly anchorCenterX: number;
  /** Actual tile center X before clamping (for hover corridor). */
  readonly tileCenterX: number;
  readonly anchorTop: number;
  readonly anchorBottom: number;
  readonly placeAbove: boolean;
}

type TileHoverHandler = (
  entity: Entity,
  reading: MetricReading,
  event: React.MouseEvent<HTMLButtonElement>
) => void;

type TileFocusHandler = (
  entity: Entity,
  reading: MetricReading,
  event: React.FocusEvent<HTMLButtonElement>
) => void;

// ---------------------------------------------------------------------------
// Honeycomb geometry
// ---------------------------------------------------------------------------
//
// Pointy-top hexagons in a proper tessellating grid.
//
// The bounding box holds the *grid slot*; the visible hexagon is
// slightly smaller than the slot so a hair-line gap appears between
// every cell (the classic honeycomb look — see the "proper honeycomb"
// reference the user shared). All spacing is derived from `HEX_W` so
// the ratios stay exact:
//
//   - `HEX_H = W × 2/√3` is the natural pointy-top aspect ratio; used
//     verbatim (fractional) so adjacent rows interlock pixel-perfectly.
//   - `ROW_STEP_Y = 3/4 × H` places every next row so its hexagons drop
//     into the notches of the row above (canonical honeycomb offset).
//   - `ROW_OFFSET_X = W/2` shifts odd-indexed rows horizontally so the
//     tessellation lines up column-wise.
//   - `HEX_GAP_SCALE = 0.92` shrinks the visible hexagon inside its
//     slot; the surrounding transparent margin is what produces the
//     visible cell borders. Slot dimensions stay unchanged so
//     tessellation math is unaffected.
const HEX_W = 24;
const HEX_H = (HEX_W * 2) / Math.sqrt(3); // fractional, do NOT round
const ROW_STEP_Y = HEX_H * 0.75;
const ROW_OFFSET_X = HEX_W / 2;
const ROW_VERTICAL_OVERLAP = HEX_H - ROW_STEP_Y;
const HEX_GAP_SCALE = 0.92;
const HEX_CLIP_PATH = 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)';

interface MetricTileProps {
  readonly entity: Entity;
  readonly metric: MetricDescriptor;
  readonly statId: StatId;
  readonly reading: MetricReading;
  readonly euiTheme: EuiThemeComputed;
  /**
   * Concrete fill colour when palette coloring is active; falls back to
   * the reading's severity tone when omitted.
   */
  readonly fillColor?: string;
  readonly onSelectEntity: (entityName: string) => void;
  readonly onHover: TileHoverHandler;
  readonly onFocusHover: TileFocusHandler;
  readonly onHoverEnd: () => void;
  readonly onTileBlur: (event: React.FocusEvent<HTMLButtonElement>) => void;
  readonly onTileKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  /** Pointer press, so the following focus is not treated as keyboard. */
  readonly onTilePointerDown: () => void;
  readonly onTileContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** Click or Enter. Closes the card before the flyout opens. */
  readonly onTileActivate: () => void;
  /** Point the hex at the summary tooltip while it is showing. */
  readonly describeTooltip?: boolean;
  /** True while this tile’s tooltip card is showing. */
  readonly isTooltipTarget?: boolean;
  /** Id of the open card, for aria-controls. */
  readonly tooltipId?: string;
}

const MetricTile = ({
  entity,
  metric,
  statId,
  reading,
  euiTheme,
  fillColor,
  onSelectEntity,
  onHover,
  onFocusHover,
  onHoverEnd,
  onTileBlur,
  onTileKeyDown,
  onTilePointerDown,
  onTileContextMenu,
  onTileActivate,
  describeTooltip = false,
  isTooltipTarget = false,
  tooltipId,
}: MetricTileProps) => {
  // Resolve through the shared store so a wizard `displayField` change
  // re-labels the hover card immediately. Stable hash-derived values keep
  // every tile uniquely addressable even when the user picks something
  // like `kubernetes.pod.uid` for the entire kind.
  const displayName = useEntityDisplayName(entity.name, entity.type);
  const isSelected = useContext(SelectedEntityContext) === entity.name;
  const showHexHighlight = isSelected || isTooltipTarget;
  // Palette mode supplies an opaque concrete colour; severity mode uses
  // the semi-transparent tone (composited over the light page).
  const fill = fillColor ?? toneColor(reading.tone, euiTheme);
  const tileClass = useMemo(
    () => css`
      width: ${HEX_W}px;
      height: ${HEX_H}px;
      /*
        Pointy-top hexagon. \`clip-path\` is the simplest way to get a
        proper hexagonal shape while keeping the element a plain
        \`<button>\` — the click/hover/focus targets stay the tile's
        bounding box (a hair wider than the visible shape), which is
        what we want for pointer forgiveness. Scaling the clipped
        surface down by \`HEX_GAP_SCALE\` produces the hair-line gap
        between honeycomb cells without disturbing the tessellation
        grid (the slot dimensions are unchanged).
      */
      clip-path: ${HEX_CLIP_PATH};
      transform: scale(${HEX_GAP_SCALE});
      background-color: ${fill};
      flex: 0 0 ${HEX_W}px;
      padding: 0;
      border: none;
      cursor: pointer;
      /*
        Slightly pop the hovered cell on top of neighbouring transparent
        corners so the shape reads unambiguously as a single hexagon.
      */
      transition: transform 120ms ease;
      ${
        showHexHighlight
          ? `
        z-index: 2;
        position: relative;
        /*
          Selected / tooltip-target hex keeps its fill exactly as-is — same
          colour AND size as its neighbours. A \`clip-path\` clips
          \`border\`/\`box-shadow\`, so the stroke is drawn by growing a
          dark-grey hexagon outward to the full slot (overriding the
          ${HEX_GAP_SCALE} gap scale) and laying the fill back on top at
          the normal gap size via \`::after\`. The dark ring only shows in
          the surrounding gap.
        */
        transform: scale(1);
        background-color: ${euiTheme.colors.darkShade};
        &::after {
          content: '';
          position: absolute;
          inset: 0;
          transform: scale(${HEX_GAP_SCALE});
          clip-path: ${HEX_CLIP_PATH};
          background-color: ${fill};
          pointer-events: none;
        }
      `
          : ''
      }
      &:hover,
      &:focus-visible {
        transform: scale(${Math.min(1, HEX_GAP_SCALE + 0.06)});
      }
    `,
    [fill, euiTheme, showHexHighlight]
  );
  // The button name is the reading. Tab from a focused hex moves into the
  // card's actions; the card itself is portaled, so that move is manual.
  const ariaLabel = i18n.translate('xpack.streams.entityCentricLab.entities.metricTileTooltip', {
    defaultMessage: '{entityName} — {metricLabel} ({stat}): {value}',
    values: {
      entityName: displayName,
      metricLabel: metric.label,
      stat: getStatLabel(statId),
      value: reading.displayValue,
    },
  });
  return (
    <button
      type="button"
      className={tileClass}
      aria-label={ariaLabel}
      aria-pressed={isSelected}
      aria-haspopup="dialog"
      aria-expanded={isTooltipTarget}
      aria-controls={isTooltipTarget ? tooltipId : undefined}
      aria-describedby={describeTooltip ? tooltipId : undefined}
      // Stable test-subj uses the canonical name so existing
      // selectors keep working even when the user re-labels via the
      // wizard or swaps the bucket metric.
      data-test-subj={`entityCentricLabHealthTile-${entity.name}`}
      data-tooltip-open={isTooltipTarget ? 'true' : undefined}
      onClick={() => {
        onTileActivate();
        onSelectEntity(entity.name);
      }}
      onMouseDown={onTilePointerDown}
      onContextMenu={onTileContextMenu}
      onMouseEnter={(event) => onHover(entity, reading, event)}
      onMouseLeave={onHoverEnd}
      onFocus={(event) => onFocusHover(entity, reading, event)}
      onBlur={onTileBlur}
      onKeyDown={onTileKeyDown}
    />
  );
};

// ---------------------------------------------------------------------------
// Tile hover card
// ---------------------------------------------------------------------------

/**
 * Tiny inline sparkline for the numeric hover cards. Draws a faint filled
 * area under a solid trend line; auto-scales to the series min/max.
 */
const TileSparkline = ({
  values,
  color,
  width = 200,
  height = 40,
}: {
  values: readonly number[];
  color: string;
  width?: number;
  height?: number;
}) => {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const stepX = width / (values.length - 1);
  const points = values
    .map((value, index) => {
      const x = index * stepX;
      const y = height - ((value - min) / span) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ display: 'block', width: '100%', height }}
      aria-hidden
    >
      <polygon points={`${points} ${width},${height} 0,${height}`} fill={color} opacity={0.18} />
      <polyline points={points} fill="none" stroke={color} strokeWidth={1.5} />
    </svg>
  );
};

/**
 * Light inventory-style hover card for a hex tile: header, filter/copy
 * actions, and the current Color-by reading with an optional sparkline.
 */
const MetricTileTooltip = ({
  hover,
  metric,
  statId,
  euiTheme,
  fillColor,
  bucketKey,
  actionsOpen,
  presentation,
  tooltipId,
  tooltipRef,
  onDismiss,
  onPointerEnter,
  onPointerLeave,
  onTooltipKeyDown,
  onTooltipFocus,
  onTooltipBlur,
}: {
  hover: TileHover;
  metric: MetricDescriptor;
  statId: StatId;
  euiTheme: EuiThemeComputed;
  fillColor?: string;
  bucketKey?: BucketKey;
  /** After a rest on the hex, the card and a one-hex bridge take clicks. Keyboard focus opens this immediately. */
  actionsOpen: boolean;
  /** Card is the full hover popover. Charts is a summary until right-click. */
  presentation: 'card' | 'charts';
  tooltipId: string;
  tooltipRef: React.RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onTooltipKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  onTooltipFocus: () => void;
  onTooltipBlur: (event: React.FocusEvent<HTMLDivElement>) => void;
}) => {
  const { entity, reading, anchorCenterX, tileCenterX, anchorTop, anchorBottom, placeAbove } =
    hover;
  const displayName = useEntityDisplayName(entity.name, entity.type);
  const onFilterFor = useContext(HexTileFilterForContext);
  const onRelatedFilter = useContext(HexTileRelatedFilterContext);
  const k8sRelatedInventory = useContext(HexTileRelatedInventoryContext);
  const onOpenEntity = useContext(HexTileOpenEntityContext);
  const relatedFilterActions = useMemo(
    () => resolveHexTileRelatedFilterActions(entity, k8sRelatedInventory),
    [entity, k8sRelatedInventory]
  );

  const showK8sContext = useContext(PaletteColoringEnabledContext);
  const effectiveStat = effectiveStatForMetric(metric, statId);
  const metricTitle = hexMapLegendMetricLabel(metric, effectiveStat);
  const typeLabel = inventoryEntityTypeLabel(entity);
  // Same mark as the group header. The category glyph (folder for Storage)
  // is only the fallback when the type has no logo.
  const typeIcon =
    entityTypeLogo(typeLabel) ?? getCategoryDescriptor(entity.category)?.icon ?? 'package';
  const lineColor = fillColor ?? solidToneColor(reading.tone, euiTheme);
  const sparkline =
    metric.kind === 'categorical'
      ? null
      : resolveMetricSparkline(entity.name, metric, statId, entity.health);
  const copyValue = entity.name;
  const charts = presentation === 'charts';
  const chartsSummary = charts && !actionsOpen;
  const CARD_WIDTH = chartsSummary ? HEX_CHARTS_TOOLTIP_WIDTH : HEX_TILE_TOOLTIP_WIDTH;
  const gap = HEX_TILE_TOOLTIP_GAP_PX;
  const chartsSection = (order: number): React.CSSProperties | undefined =>
    charts ? { order } : undefined;

  const handleOpenContextEntity = useCallback(
    (entityName: string) => {
      onOpenEntity?.(entityName);
      onDismiss();
    },
    [onDismiss, onOpenEntity]
  );

  const handleFilterFor = () => {
    onFilterFor?.(entity, bucketKey);
    onDismiss();
  };

  const handleRelatedFilter = (apply: HexTileRelatedFilterApplyArgs) => {
    onRelatedFilter?.(entity, apply);
    onDismiss();
  };

  const tooltipTextColor = euiTheme.colors.text;
  const tooltipSubduedColor = euiTheme.colors.darkShade;

  const relatedLinkStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    padding: '10px 14px',
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    color: tooltipTextColor,
    fontSize: 13,
    lineHeight: 1.3,
    textAlign: 'left',
    boxSizing: 'border-box',
    justifyContent: 'space-between',
  };

  const actionButtonStyle: React.CSSProperties = {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: '10px 8px',
    border: 'none',
    background: 'transparent',
    cursor: onFilterFor ? 'pointer' : 'not-allowed',
    color: tooltipTextColor,
    fontSize: 12,
    lineHeight: 1.25,
    minWidth: 0,
    boxSizing: 'border-box',
  };

  const tooltipClassName = css({
    // Until the pointer rests, the card is not a hit target, so a sweep
    // across a row updates it and the page still scrolls. After the rest,
    // the card itself takes clicks. Descendants must follow, because EUI
    // buttons set their own pointer-events.
    pointerEvents: actionsOpen ? 'auto' : 'none',
    '& *': {
      pointerEvents: actionsOpen ? 'auto' : 'none',
    },
    color: tooltipTextColor,
    '[data-test-subj="entityCentricLabHealthTileTooltipActions"] button': {
      color: `${tooltipTextColor} !important`,
    },
    '[data-test-subj="entityCentricLabHealthTileTooltipActions"] .euiIcon': {
      color: `${tooltipTextColor} !important`,
    },
    '[data-test-subj="entityCentricLabHealthTileTooltipActions"] .euiIcon svg, [data-test-subj="entityCentricLabHealthTileTooltipActions"] .euiIcon svg *':
      {
        fill: `${tooltipTextColor} !important`,
        stroke: `${tooltipTextColor} !important`,
      },
    '[data-test-subj="entityCentricLabHealthTileTooltipActions"] .euiCopy': {
      display: 'flex',
      minWidth: 0,
      width: '100%',
    },
  });

  const tooltipLayerZ = euiTheme.levels.flyout + 1;

  const bridgeTop = placeAbove ? anchorTop - gap - 10 : anchorBottom - ROW_VERTICAL_OVERLAP;
  const bridgeHeight = gap + 10 + ROW_VERTICAL_OVERLAP;
  const tooltip = (
    <div
      ref={tooltipRef}
      id={tooltipId}
      role={chartsSummary ? 'tooltip' : 'dialog'}
      aria-modal={chartsSummary ? undefined : false}
      aria-label={displayName}
      onContextMenu={(event) => {
        if (charts) event.preventDefault();
      }}
      className={tooltipClassName}
      inert={actionsOpen || chartsSummary ? undefined : true}
      onMouseEnter={onPointerEnter}
      onMouseLeave={onPointerLeave}
      onFocus={onTooltipFocus}
      onBlur={onTooltipBlur}
      onKeyDown={onTooltipKeyDown}
      onWheel={forwardTooltipWheel}
      style={{
        position: 'fixed',
        left: anchorCenterX,
        top: placeAbove ? anchorTop : anchorBottom,
        transform: placeAbove
          ? `translate(-50%, calc(-100% - ${gap}px))`
          : `translate(-50%, ${gap}px)`,
        pointerEvents: actionsOpen ? 'auto' : 'none',
        zIndex: tooltipLayerZ,
        width: CARD_WIDTH,
        display: charts ? 'flex' : undefined,
        flexDirection: charts ? 'column' : undefined,
        borderRadius: euiTheme.border.radius.medium,
        background: euiTheme.colors.emptyShade,
        color: tooltipTextColor,
        border: `${euiTheme.border.width.thin} solid ${euiTheme.border.color}`,
        boxShadow: `0 4px 16px ${euiTheme.colors.shadow}55`,
        fontSize: 12,
        lineHeight: 1.4,
        overflow: 'hidden',
      }}
      data-test-subj="entityCentricLabHealthTileTooltip"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '12px 12px 10px',
          ...chartsSection(1),
        }}
      >
        <div style={{ marginTop: 2, flexShrink: 0 }}>
          <EuiIcon type={typeIcon} size="l" />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 11,
              color: tooltipSubduedColor,
            }}
          >
            {typeLabel}
          </div>
          <div
            style={{
              fontWeight: 600,
              fontSize: 14,
              color: tooltipTextColor,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {displayName}
          </div>
        </div>
        {charts ? null : (
          <EuiButtonIcon
            iconType="cross"
            size="s"
            color="text"
            aria-label={i18n.translate(
              'xpack.streams.entityCentricLab.entities.tileTooltip.close',
              {
                defaultMessage: 'Close',
              }
            )}
            data-test-subj="entityCentricLabHealthTileTooltipClose"
            onClick={(event) => {
              event.stopPropagation();
              onDismiss();
            }}
            onMouseDown={(event) => event.preventDefault()}
            style={{ flexShrink: 0, marginTop: -2, marginRight: -4 }}
          />
        )}
      </div>

      <div
        style={{
          display: chartsSummary ? 'none' : 'block',
          ...chartsSection(3),
        }}
      >
        <div style={{ height: 1, background: euiTheme.border.color }} />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1px 1fr 1px 1fr',
            alignItems: 'stretch',
          }}
          data-test-subj="entityCentricLabHealthTileTooltipActions"
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            type="button"
            style={{
              ...actionButtonStyle,
              cursor: onOpenEntity ? 'pointer' : 'not-allowed',
              opacity: onOpenEntity ? 1 : 0.5,
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (onOpenEntity) handleOpenContextEntity(entity.name);
            }}
            disabled={!onOpenEntity}
            data-test-subj="entityCentricLabHealthTileTooltipOpenFlyout"
          >
            <EuiIcon type="maximize" size="m" color="text" aria-hidden />
            {i18n.translate('xpack.streams.entityCentricLab.entities.tileTooltip.openFlyout', {
              defaultMessage: 'See details',
            })}
          </button>
          <div style={{ background: euiTheme.border.color }} />
          <button
            type="button"
            style={{
              ...actionButtonStyle,
              cursor: onFilterFor ? 'pointer' : 'not-allowed',
              opacity: onFilterFor ? 1 : 0.5,
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (onFilterFor) handleFilterFor();
            }}
            disabled={!onFilterFor}
            data-test-subj="entityCentricLabHealthTileTooltipFilterFor"
          >
            <EuiIcon type="plusCircle" size="m" color="text" aria-hidden />
            {i18n.translate('xpack.streams.entityCentricLab.entities.tileTooltip.filterFor', {
              defaultMessage: 'Filter for',
            })}
          </button>
          <div style={{ background: euiTheme.border.color }} />
          <EuiCopy textToCopy={copyValue}>
            {(copy) => (
              <button
                type="button"
                style={{ ...actionButtonStyle, cursor: 'pointer' }}
                onClick={(event) => {
                  event.stopPropagation();
                  copy();
                }}
                data-test-subj="entityCentricLabHealthTileTooltipCopy"
              >
                <EuiIcon type="copy" size="m" color="text" aria-hidden />
                {i18n.translate('xpack.streams.entityCentricLab.entities.tileTooltip.copyValue', {
                  defaultMessage: 'Copy name',
                })}
              </button>
            )}
          </EuiCopy>
        </div>
      </div>

      <div style={chartsSection(2)}>
        <div style={{ height: 1, background: euiTheme.border.color }} />
        <div style={{ display: 'flex', gap: 12, padding: '12px 14px 14px', alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 400,
                color: tooltipSubduedColor,
              }}
            >
              {metricTitle}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 6,
                marginTop: 4,
                flexWrap: 'wrap',
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: fillColor ?? toneColor(reading.tone, euiTheme),
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontWeight: 700,
                  fontSize: 18,
                  lineHeight: 1.2,
                  color: tooltipTextColor,
                }}
              >
                {reading.displayValue}
              </span>
            </div>
          </div>
          {sparkline ? (
            <div style={{ width: 112, flexShrink: 0 }}>
              <TileSparkline values={sparkline} color={lineColor} width={112} height={44} />
            </div>
          ) : null}
        </div>
      </div>

      {showK8sContext && onOpenEntity && !chartsSummary ? (
        <div style={chartsSection(4)}>
          <div style={{ height: 1, background: euiTheme.border.color }} />
          <HexTileK8sContextActions
            entity={entity}
            inventory={k8sRelatedInventory}
            onOpenEntity={handleOpenContextEntity}
            textColor={tooltipTextColor}
            borderColor={euiTheme.border.color}
            borderWidth={euiTheme.border.width.thin}
          />
        </div>
      ) : null}

      {onRelatedFilter && relatedFilterActions.length > 0 && !chartsSummary ? (
        <div style={chartsSection(5)}>
          <div style={{ height: 1, background: euiTheme.border.color }} />
          <div data-test-subj="entityCentricLabHealthTileTooltipRelated">
            {relatedFilterActions.map((action, index) => (
              <button
                key={action.id}
                type="button"
                style={{
                  ...relatedLinkStyle,
                  borderTop:
                    index > 0
                      ? `${euiTheme.border.width.thin} solid ${euiTheme.border.color}`
                      : undefined,
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  handleRelatedFilter(action.apply);
                }}
                data-test-subj={`entityCentricLabHealthTileTooltipRelated-${action.id}`}
                aria-label={
                  action.alerting > 0
                    ? i18n.translate(
                        'xpack.streams.entityCentricLab.entities.tileTooltip.related.actionAriaLabelWithAlerts',
                        {
                          defaultMessage:
                            '{label}, {alerting, number} with active alerts out of {total, number}',
                          values: {
                            label: action.label,
                            alerting: action.alerting,
                            total: action.total,
                          },
                        }
                      )
                    : i18n.translate(
                        'xpack.streams.entityCentricLab.entities.tileTooltip.related.actionAriaLabel',
                        {
                          defaultMessage:
                            '{label}, {total, number} {total, plural, one {related resource} other {related resources}}',
                          values: { label: action.label, total: action.total },
                        }
                      )
                }
              >
                <span
                  style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}
                >
                  <EuiIcon type="chevronSingleRight" size="m" color="text" aria-hidden />
                  <span style={{ flex: 1, minWidth: 0 }}>{action.label}</span>
                </span>
                <RelatedActionInventoryBadge total={action.total} alerting={action.alerting} />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {chartsSummary ? (
        <div
          style={{
            ...chartsSection(6),
            borderTop: `${euiTheme.border.width.thin} solid ${euiTheme.border.color}`,
            color: euiTheme.colors.darkShade,
            fontSize: 12,
            lineHeight: '26px',
            padding: '0 8px',
          }}
          data-test-subj="entityCentricLabHealthTileTooltipRightClickPrompt"
        >
          {i18n.translate('xpack.streams.entityCentricLab.entities.tileTooltip.rightClickPrompt', {
            defaultMessage: 'Right-click for more actions',
          })}
        </div>
      ) : null}
    </div>
  );

  if (typeof document === 'undefined') {
    return null;
  }
  // One hex wide, only after the rest, so the pointer can drop onto the
  // actions without the card covering the rest of the row.
  const bridge =
    actionsOpen && presentation === 'card' ? (
      <div
        aria-hidden
        data-test-subj="entityCentricLabHealthTileTooltipBridge"
        onMouseEnter={onPointerEnter}
        onMouseLeave={onPointerLeave}
        onWheel={forwardTooltipWheel}
        style={{
          position: 'fixed',
          left: tileCenterX - HEX_W / 2,
          top: bridgeTop,
          width: HEX_W,
          height: bridgeHeight,
          pointerEvents: 'auto',
          zIndex: tooltipLayerZ,
        }}
      />
    ) : null;
  return createPortal(
    <>
      {bridge}
      {tooltip}
    </>,
    document.body
  );
};

// ---------------------------------------------------------------------------
// Tile row + bucket controls
// ---------------------------------------------------------------------------

interface BucketTileRowProps {
  readonly entities: readonly Entity[];
  readonly metric: MetricDescriptor;
  readonly statId: StatId;
  readonly onSelectEntity: (entityName: string) => void;
  readonly bucketKey?: BucketKey;
  /**
   * Active palette config + resolved range when palette coloring is on.
   * Null (the common case) keeps tiles on their severity tone.
   */
  readonly coloring?: ColoringConfig | null;
  readonly paletteRange?: { readonly min: number; readonly max: number } | null;
  /**
   * Tile sort direction. `false` (default) orders worst → best; `true`
   * flips to best → worst. Passed separately from `coloring` because the
   * latter is nulled out when palette mode is off, but the sort preference
   * applies to severity-tone buckets too.
   */
  readonly sortReverse?: boolean;
}

const BucketTileRow = ({
  entities,
  metric,
  statId,
  onSelectEntity,
  bucketKey,
  coloring = null,
  paletteRange = null,
  sortReverse = false,
}: BucketTileRowProps) => {
  const { euiTheme } = useEuiTheme();
  const chartsTooltip = useVariation('hexTooltip') === 'charts';
  const hideHoverTimerRef = useRef<number | null>(null);
  const k8sRelatedInventory = useContext(HexTileRelatedInventoryContext);
  // Auto-refresh cache-buster: listed in the `ordered` memo deps so tiles
  // recompute their (salted) readings when the Inventory refreshes.
  const refreshTick = useContext(RefreshTickContext);
  // Palette mode paints each tile from a value-ramp (Gradient) or a set
  // of threshold rules (Steps); resolve a concrete colour per reading.
  // When off, `fillFor` returns undefined so tiles fall back to tone.
  const fillFor = useCallback(
    (reading: MetricReading): string | undefined => {
      if (!coloring || coloring.mode !== 'palette' || reading.rawValue === undefined) {
        return undefined;
      }
      if (coloring.type === 'steps') {
        // Unedited Steps is a preview of Automatic thresholds — keep the
        // Automatic tile tones so Custom → Steps → Apply (no edits) is a
        // no-op on the grid. Only user-saved rules paint via resolveStepColor.
        if (!hasCustomStepRules(coloring, metric.id)) {
          return undefined;
        }
        return flattenColor(
          resolveStepColor(reading.rawValue, coloring.rules ?? [], euiTheme.colors.lightShade),
          euiTheme.colors.emptyShade
        );
      }
      if (!paletteRange) return undefined;
      return resolvePaletteColor(reading.rawValue, paletteRange, coloring);
    },
    [coloring, paletteRange, metric, euiTheme]
  );
  // Clamp the stat to "Last" for categorical metrics (Phase, Status,
  // …) since avg/min/max of an enum has no meaning. Resolved here so
  // both the tile color and the tooltip label stay in sync with the
  // (forced) Stat dropdown value above.
  const effectiveStat = effectiveStatForMetric(metric, statId);
  // Resolve every reading once, then sort tiles worst → best.
  //
  //   - Palette mode (numeric): sort by the raw value so the gradient /
  //     stepped colours read as a smooth progression rather than being
  //     scrambled by the severity-tone order. "Worst" respects the
  //     metric direction (higher-is-worse `asc` → highest first;
  //     higher-is-better `desc` → lowest first).
  //   - Otherwise: sort by severity tone (danger first) so the eye
  //     lands on trouble.
  //
  // Ties fall back to the entity name for a stable, alphabetic secondary
  // order so tiles keep their position across re-renders and don't
  // visually shuffle when the user changes stat.
  const sortByValue = Boolean(
    coloring &&
    coloring.mode === 'palette' &&
    metric.kind === 'numeric' &&
    (coloring.type === 'gradient' || hasCustomStepRules(coloring, metric.id))
  );
  // `sortReverse` (prop) flips the default worst → best ordering to
  // best → worst, for both the value-based (palette) and severity-tone sorts.
  const ordered = useMemo(() => {
    // Re-seed the shared reading salt from the refresh tick so tiles re-roll
    // on Inventory (auto-)refresh. Tick 0 keeps the empty (stable) salt so
    // every other mode / first render is unchanged. All rows share the same
    // tick, so the salt stays consistent across the grid and the tooltips.
    setMetricRefreshSalt(refreshTick ? String(refreshTick) : '');
    const withReadings = entities.map((entity) => ({
      entity,
      // Health hint keeps the tile color coherent with the
      // entity-list Health column — `healthy` entities trend green,
      // `atRisk` yellow, `unhealthy` red — so toggling between views
      // doesn't change the story for a given entity.
      reading: resolveMetricReading(
        entity.name,
        metric,
        effectiveStat,
        entity.health,
        alertHintFromEntity(entity.alerts),
        entity.alerts?.active
      ),
    }));
    const direction = metric.kind === 'numeric' ? metric.thresholds.direction : 'asc';
    // Flip the primary comparator when "Reverse order" is on; the name
    // tiebreak stays ascending so equal tiles keep a stable position.
    const flip = sortReverse ? -1 : 1;
    withReadings.sort((a, b) => {
      if (sortByValue) {
        const aValue = a.reading.rawValue ?? 0;
        const bValue = b.reading.rawValue ?? 0;
        // asc  → higher is worse → descending (worst first)
        // desc → lower  is worse → ascending  (worst first)
        const delta = direction === 'asc' ? bValue - aValue : aValue - bValue;
        if (delta !== 0) return delta * flip;
        return a.entity.name.localeCompare(b.entity.name);
      }
      const rank = TONE_RANK[a.reading.tone] - TONE_RANK[b.reading.tone];
      if (rank !== 0) return rank * flip;
      // Within the same tone, sort by active alert count (most first).
      const aAlerts = a.entity.alerts?.active ?? 0;
      const bAlerts = b.entity.alerts?.active ?? 0;
      if (aAlerts !== bAlerts) return (bAlerts - aAlerts) * flip;
      return a.entity.name.localeCompare(b.entity.name);
    });
    return withReadings;
  }, [entities, metric, effectiveStat, sortByValue, sortReverse, refreshTick]);
  // No truncation — every entity in the bucket renders as its own tile
  // so the grid view stays consistent with the count shown in the
  // header (and with the list-view count). Instead of a flat
  // flex-wrap grid we now chunk `ordered` into fixed-width honeycomb
  // rows (see `HEX_*` constants above); odd rows are shifted right
  // and rows overlap vertically so hexagons tessellate.
  // `position: relative` anchors the absolutely-positioned hover card.
  const containerClass = css`
    position: relative;
    display: block;
    width: 100%;
    max-width: 100%;
    min-width: 0;
  `;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverTileRef = useRef<HTMLButtonElement | null>(null);
  const suppressTileFocusRef = useRef(false);
  const pointerFocusRef = useRef(false);
  const keyboardCardRef = useRef(false);
  const pinnedRef = useRef(false);
  const tooltipId = useGeneratedHtmlId({ prefix: 'entityCentricLabHealthTileTooltip' });
  const [hover, setHover] = useState<TileHover | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsOpenRef = useRef(false);
  const hoverFrameRef = useRef<number | null>(null);
  const dwellTimerRef = useRef<number | null>(null);

  // How many hexagons fit in one row at the current container width.
  // Measured with a ResizeObserver so the layout stays responsive when
  // the flyout / side nav open, the window resizes, or the surrounding
  // grid columns re-flow. Subtract `ROW_OFFSET_X` from the usable width
  // so odd rows (which shift right by half a hex) don't overflow.
  const [tilesPerRow, setTilesPerRow] = useState(0);
  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return undefined;
    const compute = () => {
      const usable = Math.max(0, el.clientWidth - ROW_OFFSET_X);
      setTilesPerRow(Math.max(1, Math.floor(usable / HEX_W)));
    };
    compute();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(compute);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Chunk the ordered tiles into rows once the width is known. When
  // `tilesPerRow` is 0 (very first render, pre-measure), render nothing
  // — the useLayoutEffect will fire synchronously and re-render with a
  // real value, so users never see the empty state.
  const rows = useMemo(() => {
    if (tilesPerRow <= 0) return [];
    const chunks: Array<typeof ordered> = [];
    for (let index = 0; index < ordered.length; index += tilesPerRow) {
      chunks.push(ordered.slice(index, index + tilesPerRow));
    }
    return chunks;
  }, [ordered, tilesPerRow]);

  const anchorHoverFromTile = useCallback(
    (entity: Entity, reading: MetricReading, tileEl: HTMLElement, compact: boolean): void => {
      const tileRect = tileEl.getBoundingClientRect();
      const scrollEl = document.getElementById(APP_MAIN_SCROLL_CONTAINER_ID);
      const scrollRect = scrollEl?.getBoundingClientRect();
      const usableLeft = scrollRect?.left ?? 0;
      const pushInset = measureInventoryPushInsetPx();
      const usableRight = scrollRect ? scrollRect.right - pushInset : window.innerWidth;
      const halfCard = (compact ? HEX_CHARTS_TOOLTIP_WIDTH : HEX_TILE_TOOLTIP_WIDTH) / 2;
      const edgePad = 8;
      const centerX = tileRect.left + tileRect.width / 2;
      const minCenter = usableLeft + halfCard + edgePad;
      const maxCenter = Math.max(minCenter, usableRight - halfCard - edgePad);
      const anchorCenterX = Math.min(Math.max(centerX, minCenter), maxCenter);

      const viewportBottom = scrollRect?.bottom ?? window.innerHeight;
      const spaceBelow = viewportBottom - tileRect.bottom;
      const spaceAbove = tileRect.top - (scrollRect?.top ?? 0);
      const tooltipHeightEst = compact
        ? HEX_CHARTS_TOOLTIP_HEIGHT
        : estimateHexTileTooltipHeight(entity, k8sRelatedInventory);
      const placeAbove =
        spaceBelow < tooltipHeightEst + HEX_TILE_TOOLTIP_GAP_PX && spaceAbove > spaceBelow;

      setHover({
        entity,
        reading,
        anchorCenterX,
        tileCenterX: centerX,
        anchorTop: tileRect.top,
        anchorBottom: tileRect.bottom,
        placeAbove,
      });
    },
    [k8sRelatedInventory]
  );

  const cancelHoverFrame = useCallback(() => {
    if (hoverFrameRef.current !== null) {
      window.cancelAnimationFrame(hoverFrameRef.current);
      hoverFrameRef.current = null;
    }
  }, []);

  const clearDwell = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
  }, []);

  const clearHideHoverTimer = useCallback(() => {
    if (hideHoverTimerRef.current !== null) {
      window.clearTimeout(hideHoverTimerRef.current);
      hideHoverTimerRef.current = null;
    }
  }, []);

  const closeActions = useCallback(() => {
    if (!actionsOpenRef.current) return;
    actionsOpenRef.current = false;
    setActionsOpen(false);
  }, []);

  const hideHover = useCallback(() => {
    pinnedRef.current = false;
    keyboardCardRef.current = false;
    cancelHoverFrame();
    clearDwell();
    clearHideHoverTimer();
    closeActions();
    setHover(null);
  }, [cancelHoverFrame, clearDwell, clearHideHoverTimer, closeActions]);

  const commitHoverFromTile = useCallback(
    (
      entity: Entity,
      reading: MetricReading,
      tileEl: HTMLElement,
      source: 'pointer' | 'keyboard' | 'context'
    ) => {
      // A right-click menu stays on its hex while the pointer moves across the map.
      if (source === 'pointer' && chartsTooltip && pinnedRef.current) return;
      hoverTileRef.current = tileEl instanceof HTMLButtonElement ? tileEl : null;
      clearHideHoverTimer();
      cancelHoverFrame();
      clearDwell();
      const compact = chartsTooltip && source !== 'context';
      if (source === 'context') {
        pinnedRef.current = true;
        closeActions();
        anchorHoverFromTile(entity, reading, tileEl, false);
        actionsOpenRef.current = true;
        setActionsOpen(true);
        return;
      }
      pinnedRef.current = false;
      closeActions();
      // Keyboard focus opens the card actions immediately so Tab can enter them.
      // The charts variant stays a summary until right-click. Pointer movement
      // still waits, so a sweep does not turn the card into a hit target.
      if (source === 'keyboard') {
        keyboardCardRef.current = true;
        anchorHoverFromTile(entity, reading, tileEl, compact);
        if (!chartsTooltip) {
          actionsOpenRef.current = true;
          setActionsOpen(true);
        }
        return;
      }
      keyboardCardRef.current = false;
      // One paint per frame, using the latest hex, so a fast sweep does not
      // queue a tooltip update for every tile the pointer crosses.
      hoverFrameRef.current = window.requestAnimationFrame(() => {
        hoverFrameRef.current = null;
        anchorHoverFromTile(entity, reading, tileEl, compact);
        if (chartsTooltip) return;
        dwellTimerRef.current = window.setTimeout(() => {
          dwellTimerRef.current = null;
          actionsOpenRef.current = true;
          setActionsOpen(true);
        }, TILE_TOOLTIP_ACTIONS_DELAY_MS);
      });
    },
    [
      anchorHoverFromTile,
      cancelHoverFrame,
      chartsTooltip,
      clearDwell,
      clearHideHoverTimer,
      closeActions,
    ]
  );

  const focusTooltipEdge = (edge: 'first' | 'last'): boolean => {
    const root = tooltipRef.current;
    if (!root || !actionsOpenRef.current) return false;
    const items = listTooltipFocusables(root);
    const target = edge === 'first' ? items[0] : items[items.length - 1];
    if (!target) return false;
    target.focus();
    return document.activeElement === target;
  };

  const focusAfterTooltip = () => {
    const tile = hoverTileRef.current;
    const tooltip = tooltipRef.current;
    if (!tile) return;
    const rowButtons = wrapperRef.current
      ? [...wrapperRef.current.querySelectorAll<HTMLButtonElement>('button')]
      : [];
    const rowIndex = rowButtons.indexOf(tile);
    const nextInRow = rowIndex >= 0 ? rowButtons[rowIndex + 1] : undefined;
    if (nextInRow) {
      nextInRow.focus();
      return;
    }
    const focusable = [
      ...document.querySelectorAll<HTMLElement>(TILE_TOOLTIP_FOCUSABLE_SELECTOR),
    ].filter((el) => !tooltip?.contains(el));
    const index = focusable.indexOf(tile);
    focusable[index + 1]?.focus();
  };

  const scheduleHideHover = useCallback(() => {
    if (pinnedRef.current) return;
    const active = document.activeElement;
    // A keyboard-opened card stays up when the pointer leaves the hex.
    // Pointer hover still dismisses on leave.
    if (
      keyboardCardRef.current &&
      active instanceof Node &&
      (active === hoverTileRef.current || tooltipRef.current?.contains(active))
    ) {
      return;
    }
    cancelHoverFrame();
    clearDwell();
    clearHideHoverTimer();
    const delay = actionsOpenRef.current
      ? TILE_TOOLTIP_ACTIONS_HIDE_DELAY_MS
      : TILE_TOOLTIP_HIDE_DELAY_MS;
    hideHoverTimerRef.current = window.setTimeout(() => {
      hideHoverTimerRef.current = null;
      pinnedRef.current = false;
      keyboardCardRef.current = false;
      closeActions();
      setHover(null);
    }, delay);
  }, [cancelHoverFrame, clearDwell, clearHideHoverTimer, closeActions]);

  const keepTooltipHover = useCallback(() => {
    clearHideHoverTimer();
  }, [clearHideHoverTimer]);

  useEffect(
    () => () => {
      cancelHoverFrame();
      clearDwell();
      clearHideHoverTimer();
    },
    [cancelHoverFrame, clearDwell, clearHideHoverTimer]
  );

  const showFromEvent: TileHoverHandler = (entity, reading, event) => {
    commitHoverFromTile(entity, reading, event.currentTarget, 'pointer');
  };

  const showFromFocus: TileFocusHandler = (entity, reading, event) => {
    const fromPointer = pointerFocusRef.current;
    pointerFocusRef.current = false;
    if (suppressTileFocusRef.current) {
      suppressTileFocusRef.current = false;
      hoverTileRef.current = event.currentTarget;
      return;
    }
    commitHoverFromTile(entity, reading, event.currentTarget, fromPointer ? 'pointer' : 'keyboard');
  };

  const onTileContextMenu = (
    entity: Entity,
    reading: MetricReading,
    event: React.MouseEvent<HTMLButtonElement>
  ) => {
    if (!chartsTooltip) return;
    event.preventDefault();
    commitHoverFromTile(entity, reading, event.currentTarget, 'context');
    // Keyboard context menu (button is not the right mouse button) moves into the actions.
    if (event.button !== 2) {
      window.setTimeout(() => focusTooltipEdge('first'), 0);
    }
  };

  useEffect(() => {
    if (!chartsTooltip || !actionsOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (tooltipRef.current?.contains(target)) return;
      if (hoverTileRef.current?.contains(target)) return;
      hideHover();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [actionsOpen, chartsTooltip, hideHover]);

  const onTileKeyDown = (entity: Entity, event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (hover?.entity.name !== entity.name) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      hideHover();
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && focusTooltipEdge('first')) {
      event.preventDefault();
    }
  };

  const onTileBlur = (event: React.FocusEvent<HTMLButtonElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && tooltipRef.current?.contains(next)) return;
    scheduleHideHover();
  };

  const onTooltipKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      const tile = hoverTileRef.current;
      suppressTileFocusRef.current = true;
      hideHover();
      tile?.focus();
      return;
    }
    if (event.key !== 'Tab') return;
    const root = tooltipRef.current;
    if (!root) return;
    const items = listTooltipFocusables(root);
    if (items.length === 0) return;
    const active = document.activeElement;
    if (event.shiftKey && active === items[0]) {
      event.preventDefault();
      hoverTileRef.current?.focus();
      return;
    }
    if (!event.shiftKey && active === items[items.length - 1]) {
      event.preventDefault();
      focusAfterTooltip();
    }
  };

  const onTooltipBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (next === hoverTileRef.current) return;
    scheduleHideHover();
  };

  return (
    <div ref={wrapperRef} className={containerClass} role="list">
      {rows.map((row, rowIndex) => (
        <div
          key={rowIndex}
          style={{
            display: 'flex',
            // Odd rows shift right by half a hexagon so hexagons in
            // adjacent rows line up column-wise (canonical honeycomb).
            marginLeft: rowIndex % 2 === 1 ? ROW_OFFSET_X : 0,
            // Every row after the first rides up by the overlap amount
            // so its hexagons drop into the notches of the row above.
            marginTop: rowIndex === 0 ? 0 : -ROW_VERTICAL_OVERLAP,
          }}
        >
          {row.map(({ entity, reading }) => (
            <MetricTile
              key={entity.id}
              entity={entity}
              metric={metric}
              statId={effectiveStat}
              reading={reading}
              euiTheme={euiTheme}
              fillColor={fillFor(reading)}
              onSelectEntity={onSelectEntity}
              isTooltipTarget={hover?.entity.name === entity.name}
              onHover={showFromEvent}
              onFocusHover={showFromFocus}
              onHoverEnd={scheduleHideHover}
              onTileBlur={onTileBlur}
              onTileKeyDown={(event) => onTileKeyDown(entity, event)}
              onTilePointerDown={() => {
                pointerFocusRef.current = true;
              }}
              onTileContextMenu={(event) => onTileContextMenu(entity, reading, event)}
              onTileActivate={hideHover}
              describeTooltip={chartsTooltip && !actionsOpen && hover?.entity.name === entity.name}
              tooltipId={tooltipId}
            />
          ))}
        </div>
      ))}
      {hover ? (
        <MetricTileTooltip
          hover={hover}
          metric={metric}
          statId={effectiveStat}
          euiTheme={euiTheme}
          fillColor={fillFor(hover.reading)}
          bucketKey={bucketKey}
          actionsOpen={actionsOpen}
          presentation={chartsTooltip ? 'charts' : 'card'}
          tooltipId={tooltipId}
          tooltipRef={tooltipRef}
          onDismiss={hideHover}
          onPointerEnter={keepTooltipHover}
          onPointerLeave={scheduleHideHover}
          onTooltipKeyDown={onTooltipKeyDown}
          onTooltipFocus={keepTooltipHover}
          onTooltipBlur={onTooltipBlur}
        />
      ) : null}
    </div>
  );
};

/** Format a range bound for the palette legend, honouring unit/precision. */
const formatRangeValue = (metric: MetricDescriptor, value: number): string => {
  const precision = metric.kind === 'numeric' ? (metric.precision ?? 0) : 0;
  const rounded = precision > 0 ? value.toFixed(precision) : `${Math.round(value)}`;
  const unit = metric.kind === 'numeric' ? metric.unit : undefined;
  return unit ? `${rounded}${unit}` : rounded;
};

/** Metric-name prefix shared by the palette / steps / swatch legends. */
const LegendMetricPrefix = ({
  metric,
  statId = 'last',
}: {
  metric: MetricDescriptor;
  statId?: StatId;
}) => {
  const effectiveStat = effectiveStatForMetric(metric, statId);
  const metricLabel = hexMapLegendMetricLabel(metric, effectiveStat);
  const description = hexMapLegendDescription(metric, effectiveStat);
  return (
    <EuiFlexItem grow={false}>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            <strong>{metricLabel}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiIconTip
            type="info"
            size="s"
            color="subdued"
            position="top"
            repositionOnScroll
            content={description}
            aria-label={i18n.translate(
              'xpack.streams.entityCentricLab.entities.bucket.legend.metricHelpAriaLabel',
              {
                defaultMessage: 'About {metricLabel}',
                values: { metricLabel },
              }
            )}
            anchorProps={{
              style: { display: 'inline-flex' },
              'data-test-subj': `entityCentricLabBucketLegendInfo-${metric.id}`,
            }}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiFlexItem>
  );
};

/**
 * Continuous gradient ramp + min / max labels for Gradient palette mode.
 */
const PaletteGradientLegend = ({
  metric,
  coloring,
  range,
  statId = 'last',
}: {
  metric: MetricDescriptor;
  coloring: ColoringConfig;
  range: { readonly min: number; readonly max: number };
  statId?: StatId;
}) => {
  const colors = useMemo(
    () => getPaletteColors(coloring.paletteId, coloring.steps, coloring.reverse),
    [coloring.paletteId, coloring.steps, coloring.reverse]
  );
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj="entityCentricLabBucketPaletteLegend"
    >
      <LegendMetricPrefix metric={metric} statId={statId} />
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {formatRangeValue(metric, range.min)}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false} style={{ minWidth: 120, maxWidth: 260, flexBasis: 200 }}>
        <div
          style={{
            height: 10,
            width: '100%',
            borderRadius: 2,
            backgroundImage: `linear-gradient(to right, ${colors.join(', ')})`,
          }}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {formatRangeValue(metric, range.max)}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * Swatch + label per threshold rule for Steps palette mode. Reads like
 * the categorical legend so users decode the custom bands at a glance;
 * rules are sorted ascending by threshold value.
 */
const StepRulesLegend = ({
  metric,
  rules,
  statId = 'last',
}: {
  metric: MetricDescriptor;
  rules: readonly StepRule[];
  statId?: StatId;
}) => {
  const sorted = useMemo(() => [...rules].sort((a, b) => a.value - b.value), [rules]);
  return (
    <EuiFlexGroup
      gutterSize="m"
      alignItems="center"
      responsive={false}
      wrap
      data-test-subj="entityCentricLabBucketStepsLegend"
    >
      <LegendMetricPrefix metric={metric} statId={statId} />
      {sorted.map((rule, index) => (
        <EuiFlexItem grow={false} key={`${rule.label}-${rule.value}-${index}`}>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <span
                aria-hidden
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  backgroundColor: rule.color,
                  display: 'inline-block',
                  flex: '0 0 10px',
                }}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {rule.label || formatRangeValue(metric, rule.value)}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

interface BucketMetricLegendProps {
  readonly metric: MetricDescriptor;
  /** Palette config + range when palette coloring is active; else null. */
  readonly coloring?: ColoringConfig | null;
  readonly paletteRange?: { readonly min: number; readonly max: number } | null;
  /** Bucket entities — used to append (N) counts on categorical legend labels. */
  readonly entities?: readonly Entity[];
  readonly statId?: StatId;
}

/**
 * Compact horizontal legend rendered above each bucket's tile row.
 * One swatch + label per value (categorical metrics) or per severity
 * band (numeric metrics). Wraps gracefully on narrow screens; uses the
 * same tone palette as the tiles themselves so users can decode the
 * grid at a glance without hovering. When a numeric bucket colours by
 * value palette, a gradient / steps ramp replaces the swatches.
 */
const BucketMetricLegend = ({
  metric,
  coloring = null,
  paletteRange = null,
  entities,
  statId = 'last',
}: BucketMetricLegendProps) => {
  const { euiTheme } = useEuiTheme();
  const entries = useMemo(() => getMetricLegend(metric), [metric]);
  const effectiveStat = effectiveStatForMetric(metric, statId);
  const categoryCounts = useMemo(() => {
    if (!entities || metric.kind !== 'categorical') return null;
    const counts = new Map<string, number>();
    for (const value of metric.values) {
      counts.set(value.id, 0);
    }
    for (const entity of entities) {
      const reading = resolveMetricReading(
        entity.name,
        metric,
        effectiveStat,
        entity.health,
        alertHintFromEntity(entity.alerts),
        entity.alerts?.active
      );
      const id = reading.categoryId;
      if (id && counts.has(id)) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [entities, metric, effectiveStat]);
  const swatchClass = useMemo(
    () => css`
      width: 10px;
      height: 10px;
      /*
        Filled circles instead of rounded squares — they read as a
        distinct language from the honeycomb hexagons below, so users
        don't try to match swatch shape ↔ tile shape.
      */
      border-radius: 50%;
      flex: 0 0 10px;
    `,
    []
  );
  // Palette mode swaps the discrete swatches for a gradient ramp or a
  // set of threshold-rule swatches. Placed after all hooks so hook order
  // stays stable across renders.
  if (coloring && coloring.mode === 'palette') {
    if (coloring.type === 'steps' && hasCustomStepRules(coloring, metric.id)) {
      return (
        <StepRulesLegend
          metric={metric}
          rules={effectiveStepRules(coloring, metric, euiTheme)}
          statId={effectiveStat}
        />
      );
    }
    if (coloring.type === 'gradient' && paletteRange) {
      return (
        <PaletteGradientLegend
          metric={metric}
          coloring={coloring}
          range={paletteRange}
          statId={effectiveStat}
        />
      );
    }
  }
  return (
    <EuiFlexGroup
      gutterSize="m"
      alignItems="center"
      responsive={false}
      wrap
      data-test-subj="entityCentricLabBucketLegend"
    >
      {/* Lead with the metric name so the swatches read as
          "Status: Running / Degraded / …" — otherwise the colours are
          ambiguous (is yellow "Degraded" or "60–85%"?). */}
      <LegendMetricPrefix metric={metric} statId={effectiveStat} />
      {entries.map((entry) => {
        const count =
          categoryCounts && entry.id != null ? (categoryCounts.get(entry.id) ?? 0) : null;
        const label =
          count != null
            ? i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.legend.entryWithCount',
                {
                  defaultMessage: '{label} ({count})',
                  values: { label: entry.label, count },
                }
              )
            : entry.label;
        return (
          <EuiFlexItem grow={false} key={`${entry.label}-${entry.tone}`}>
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <span
                  aria-hidden
                  className={swatchClass}
                  style={{ backgroundColor: toneColor(entry.tone, euiTheme) }}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {label}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};

/**
 * Threshold-rule editor for Steps mode — one row per rule (colour
 * swatch + label + threshold value), plus add / delete. Mirrors the
 * classic Infrastructure inventory "Steps" legend table.
 */
const StepRulesEditor = ({
  bucketKey,
  rules,
  newStepColor,
  onChange,
}: {
  bucketKey: BucketKey;
  rules: readonly StepRule[];
  newStepColor: string;
  onChange: (rules: StepRule[]) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  // Preset swatches = the tile tones (flattened to solid hex) so the
  // picker offers the same palette the grid uses by default.
  const toneSwatches = useMemo(
    () => [
      solidToneColor('good', euiTheme),
      solidToneColor('warning', euiTheme),
      solidToneColor('danger', euiTheme),
      solidToneColor('accent', euiTheme),
      solidToneColor('info', euiTheme),
      solidToneColor('neutral', euiTheme),
    ],
    [euiTheme]
  );
  // Colour-picker onChange must not run until the user opens a swatch.
  // Mount/normalization callbacks are ignored so Apply can't persist junk.
  const colorArmedRef = useRef(false);
  const updateRule = (index: number, patch: Partial<StepRule>) => {
    const next = rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule));
    if (
      next.length === rules.length &&
      next.every(
        (rule, i) =>
          rule.label === rules[i].label &&
          rule.value === rules[i].value &&
          flattenColor(rule.color, euiTheme.colors.emptyShade).toLowerCase() ===
            flattenColor(rules[i].color, euiTheme.colors.emptyShade).toLowerCase()
      )
    ) {
      return;
    }
    onChange(next);
  };
  const deleteRule = (index: number) => onChange(rules.filter((_, i) => i !== index));
  const addRule = () => onChange([...rules, { color: newStepColor, label: '', value: 0 }]);

  return (
    <div data-test-subj={`entityCentricLabBucketStepsEditor-${bucketKey}`}>
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
        <EuiFlexItem grow={false} style={{ width: 44 }}>
          <EuiText size="xs" color="subdued">
            <strong>
              {i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.stepColor', {
                defaultMessage: 'Color',
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            <strong>
              {i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.stepLabel', {
                defaultMessage: 'Label',
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false} style={{ width: 90 }}>
          <EuiText size="xs" color="subdued">
            <strong>
              {i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.stepValue', {
                defaultMessage: 'Value',
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false} style={{ width: 28 }} />
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      {rules.map((rule, index) => (
        <React.Fragment key={index}>
          <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
            <EuiFlexItem grow={false} style={{ width: 44 }}>
              <EuiColorPicker
                onChange={(color) => {
                  if (!colorArmedRef.current) return;
                  updateRule(index, {
                    color: flattenColor(color, euiTheme.colors.emptyShade),
                  });
                }}
                color={flattenColor(rule.color, euiTheme.colors.emptyShade)}
                compressed
                swatches={toneSwatches}
                button={
                  <span
                    onPointerDown={() => {
                      colorArmedRef.current = true;
                    }}
                  >
                    <EuiColorPickerSwatch
                      color={flattenColor(rule.color, euiTheme.colors.emptyShade)}
                      aria-label={i18n.translate(
                        'xpack.streams.entityCentricLab.entities.bucket.controls.stepColorAriaLabel',
                        { defaultMessage: 'Select color' }
                      )}
                    />
                  </span>
                }
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFieldText
                compressed
                value={rule.label}
                placeholder={i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.stepLabelPlaceholder',
                  { defaultMessage: 'Label' }
                )}
                onChange={(event) => {
                  if (event.currentTarget !== document.activeElement) return;
                  updateRule(index, { label: event.target.value });
                }}
                aria-label={i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.stepLabelAriaLabel',
                  { defaultMessage: 'Step label' }
                )}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false} style={{ width: 90 }}>
              <EuiFieldNumber
                compressed
                value={rule.value}
                onChange={(event) => {
                  if (event.currentTarget !== document.activeElement) return;
                  const raw = event.currentTarget.value;
                  // Empty is a blur artifact (e.g. clicking Apply) — never
                  // treat it as a threshold of 0.
                  if (raw.trim() === '') return;
                  const parsed = parseFloat(raw);
                  if (Number.isNaN(parsed) || parsed === rule.value) return;
                  updateRule(index, { value: parsed });
                }}
                aria-label={i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.stepValueAriaLabel',
                  { defaultMessage: 'Step value' }
                )}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false} style={{ width: 28 }}>
              <EuiButtonIcon
                iconType="trash"
                color="danger"
                size="xs"
                disabled={rules.length <= MIN_RULES}
                onClick={() => deleteRule(index)}
                aria-label={i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.stepDelete',
                  { defaultMessage: 'Delete step' }
                )}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="xs" />
        </React.Fragment>
      ))}
      <EuiButton
        size="s"
        color="text"
        iconType="plus"
        onClick={addRule}
        disabled={rules.length >= MAX_RULES}
        data-test-subj={`entityCentricLabBucketStepsAdd-${bucketKey}`}
      >
        {i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.stepAdd', {
          defaultMessage: 'Add step',
        })}
      </EuiButton>
    </div>
  );
};

interface BucketMetricControlsProps {
  readonly bucketKey: BucketKey;
  readonly label: string;
  readonly metric: MetricDescriptor;
  readonly metrics: readonly MetricDescriptor[];
  readonly statId: StatId;
  readonly coloring: ColoringConfig;
  readonly enablePaletteColoring: boolean;
  readonly onApply: (next: BucketSelection) => void;
  readonly onMetricChange: (metricId: string) => void;
  readonly onCustomMetricsChange?: () => void;
}

// ---------------------------------------------------------------------------
// Color by popover (with custom metric support)
// ---------------------------------------------------------------------------

type ColorByPopoverMode = 'select' | 'add' | 'edit';

const ColorByPopover = ({
  bucketKey,
  metrics,
  activeMetricId,
  onMetricChange,
  onCustomMetricsChange,
}: {
  bucketKey: BucketKey;
  metrics: readonly MetricDescriptor[];
  activeMetricId: string;
  onMetricChange: (metricId: string) => void;
  onCustomMetricsChange?: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const popoverOpen = useContext(ColorByPopoverOpenContext);
  const [localOpen, setLocalOpen] = useState(false);
  const isOpen = popoverOpen ? popoverOpen.openBucketKey === bucketKey : localOpen;
  const [mode, setMode] = useState<ColorByPopoverMode>('select');

  const tourConfig = useContext(ColorByTourContext);
  const claimedRef = useContext(ColorByTourClaimedContext);
  const isTourAnchor = useMemo(() => {
    if (!tourConfig || !claimedRef || claimedRef.current) return false;
    claimedRef.current = true;
    return true;
  }, [tourConfig, claimedRef]);
  const [draftAggregation, setDraftAggregation] = useState<AggregationType>('avg');
  const [draftField, setDraftField] = useState('');
  const [draftLabel, setDraftLabel] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const builtInMetrics = useMemo(() => metrics.filter((m) => !isCustomMetricId(m.id)), [metrics]);
  const customMetrics = useMemo(
    () => loadCustomMetrics(bucketKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bucketKey, isOpen]
  );

  const plausibleFields = useMemo(() => getPlausibleFields(bucketKey), [bucketKey]);
  const fieldOptions = useMemo(
    () => plausibleFields.map((f) => ({ value: f, text: f })),
    [plausibleFields]
  );

  const resetDraft = useCallback(() => {
    setDraftAggregation('avg');
    setDraftField('');
    setDraftLabel('');
    setEditingId(null);
  }, []);

  const closePopover = useCallback(() => {
    if (popoverOpen) {
      popoverOpen.setOpenBucketKey((current) => (current === bucketKey ? null : current));
    } else {
      setLocalOpen(false);
    }
    setMode('select');
    resetDraft();
  }, [bucketKey, popoverOpen, resetDraft]);

  const handleSelect = useCallback(
    (metricId: string) => {
      onMetricChange(metricId);
      closePopover();
    },
    [onMetricChange, closePopover]
  );

  const handleSaveCustom = useCallback(() => {
    const existing = loadCustomMetrics(bucketKey);
    const id = editingId ?? `${CUSTOM_METRIC_PREFIX}${Date.now()}`;
    const def: CustomMetricDefinition = {
      id,
      aggregation: draftAggregation,
      field: draftField,
      label: draftLabel || undefined,
    };
    const updated = editingId
      ? existing.map((m) => (m.id === editingId ? def : m))
      : [...existing, def];
    saveCustomMetrics(bucketKey, updated);
    onMetricChange(id);
    onCustomMetricsChange?.();
    setMode('select');
    resetDraft();
  }, [
    bucketKey,
    draftAggregation,
    draftField,
    draftLabel,
    editingId,
    onMetricChange,
    onCustomMetricsChange,
    resetDraft,
  ]);

  const handleDeleteCustom = useCallback(
    (metricId: string) => {
      const existing = loadCustomMetrics(bucketKey);
      saveCustomMetrics(
        bucketKey,
        existing.filter((m) => m.id !== metricId)
      );
      if (activeMetricId === metricId) {
        onMetricChange(builtInMetrics[0]?.id ?? 'status');
      }
      onCustomMetricsChange?.();
    },
    [bucketKey, activeMetricId, builtInMetrics, onMetricChange, onCustomMetricsChange]
  );

  const handleEditCustom = useCallback((def: CustomMetricDefinition) => {
    setDraftAggregation(def.aggregation);
    setDraftField(def.field);
    setDraftLabel(def.label ?? '');
    setEditingId(def.id);
    setMode('add');
  }, []);

  const canSave = draftField.length > 0;

  const activeLabel = metrics.find((m) => m.id === activeMetricId)?.label ?? 'Color by';

  const popoverButton = (
    <EuiSelect
      compressed
      options={metrics.map((m) => ({ value: m.id, text: m.label }))}
      value={activeMetricId}
      onChange={() => {}}
      onMouseDown={(e) => {
        e.preventDefault();
        if (popoverOpen) {
          popoverOpen.setOpenBucketKey((current) => (current === bucketKey ? null : bucketKey));
        } else {
          setLocalOpen((open) => !open);
        }
      }}
      aria-label={i18n.translate(
        'xpack.streams.entityCentricLab.entities.bucket.controls.colorByAriaLabel',
        { defaultMessage: 'Color by' }
      )}
      data-test-subj={`entityCentricLabBucketColorByInline-${bucketKey}`}
    />
  );

  const popover = (
    <EuiPopover
      button={popoverButton}
      isOpen={isOpen}
      closePopover={closePopover}
      anchorPosition="downLeft"
      panelPaddingSize="none"
      data-test-subj={`entityCentricLabColorByPopover-${bucketKey}`}
    >
      <div style={{ width: 320 }}>
        {mode === 'select' ? (
          <>
            <EuiListGroup flush maxWidth={false} gutterSize="none">
              {builtInMetrics.map((m) => (
                <EuiListGroupItem
                  key={m.id}
                  label={m.label}
                  size="s"
                  onClick={() => handleSelect(m.id)}
                  isActive={m.id === activeMetricId}
                  iconType={m.id === activeMetricId ? 'check' : 'empty'}
                  data-test-subj={`entityCentricLabColorByOption-${m.id}`}
                />
              ))}
            </EuiListGroup>
            {customMetrics.length > 0 ? (
              <>
                <EuiHorizontalRule margin="none" />
                <EuiListGroup flush maxWidth={false} gutterSize="none">
                  {customMetrics.map((def) => (
                    <EuiListGroupItem
                      key={def.id}
                      label={customMetricDisplayLabel(def)}
                      size="s"
                      onClick={() => handleSelect(def.id)}
                      isActive={def.id === activeMetricId}
                      iconType={def.id === activeMetricId ? 'check' : 'empty'}
                      extraAction={{
                        iconType: 'pencil',
                        iconSize: 's',
                        'aria-label': 'Edit',
                        onClick: () => handleEditCustom(def),
                      }}
                    />
                  ))}
                </EuiListGroup>
              </>
            ) : null}
            <EuiHorizontalRule margin="none" />
            <div style={{ padding: `${euiTheme.size.s} ${euiTheme.size.m}` }}>
              <EuiFlexGroup alignItems="center" responsive={false}>
                {customMetrics.length > 0 ? (
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      size="xs"
                      onClick={() => setMode('edit')}
                      data-test-subj="entityCentricLabColorByEdit"
                    >
                      Edit
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                ) : null}
                <EuiFlexItem />
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="xs"
                    iconType="plusCircle"
                    onClick={() => {
                      resetDraft();
                      setMode('add');
                    }}
                    data-test-subj="entityCentricLabColorByAddMetric"
                  >
                    Add metric
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </EuiFlexGroup>
            </div>
          </>
        ) : mode === 'add' ? (
          <div style={{ padding: euiTheme.size.m }}>
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButtonIcon
                  iconType="sortLeft"
                  aria-label="Back"
                  size="xs"
                  onClick={() => {
                    setMode('select');
                    resetDraft();
                  }}
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs">
                  <strong>{editingId ? 'EDIT CUSTOM METRIC' : 'ADD CUSTOM METRIC'}</strong>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
            <EuiText size="xs">
              <strong>Metric</strong>
            </EuiText>
            <EuiSpacer size="xs" />
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiSelect
                  compressed
                  options={AGGREGATION_TYPES.map((a) => ({ value: a.id, text: a.label }))}
                  value={draftAggregation}
                  onChange={(e) => setDraftAggregation(e.target.value as AggregationType)}
                  data-test-subj="entityCentricLabColorByAggregation"
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  of
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiSelect
                  compressed
                  options={[{ value: '', text: 'Select a field' }, ...fieldOptions]}
                  value={draftField}
                  onChange={(e) => setDraftField(e.target.value)}
                  data-test-subj="entityCentricLabColorByField"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
            <EuiText size="xs">
              <strong>Label (optional)</strong>
            </EuiText>
            <EuiSpacer size="xs" />
            <EuiFieldText
              compressed
              placeholder='Choose a name to appear in the "Metric" dropdown'
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
              data-test-subj="entityCentricLabColorByLabel"
            />
            <EuiSpacer size="m" />
            <EuiFlexGroup justifyContent="flexEnd" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  onClick={() => {
                    setMode('select');
                    resetDraft();
                  }}
                >
                  Cancel
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  fill
                  disabled={!canSave}
                  onClick={handleSaveCustom}
                  data-test-subj="entityCentricLabColorBySave"
                >
                  Save
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </div>
        ) : (
          /* edit mode */
          <div>
            <EuiListGroup flush maxWidth={false} gutterSize="none">
              {builtInMetrics.map((m) => (
                <EuiListGroupItem
                  key={m.id}
                  label={
                    <EuiText size="s" color="subdued">
                      {m.label}
                    </EuiText>
                  }
                  size="s"
                  isDisabled
                />
              ))}
            </EuiListGroup>
            {customMetrics.length > 0 ? (
              <>
                <EuiHorizontalRule margin="none" />
                <EuiListGroup flush maxWidth={false} gutterSize="none">
                  {customMetrics.map((def) => (
                    <EuiListGroupItem
                      key={def.id}
                      label={
                        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                          <EuiFlexItem grow={false}>
                            <EuiButtonIcon
                              iconType="pencil"
                              size="xs"
                              aria-label="Edit"
                              onClick={() => handleEditCustom(def)}
                            />
                          </EuiFlexItem>
                          <EuiFlexItem>
                            <EuiText size="s">{customMetricDisplayLabel(def)}</EuiText>
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButtonIcon
                              iconType="trash"
                              size="xs"
                              color="danger"
                              aria-label="Delete"
                              onClick={() => handleDeleteCustom(def.id)}
                            />
                          </EuiFlexItem>
                        </EuiFlexGroup>
                      }
                      size="s"
                    />
                  ))}
                </EuiListGroup>
              </>
            ) : null}
            <EuiHorizontalRule margin="none" />
            <div style={{ padding: `${euiTheme.size.s} ${euiTheme.size.m}` }}>
              <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty size="xs" onClick={() => setMode('select')}>
                    Cancel
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton size="s" fill onClick={() => setMode('select')}>
                    Save
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
            </div>
          </div>
        )}
      </div>
    </EuiPopover>
  );

  if (isTourAnchor && tourConfig) {
    return (
      <EuiTourStep
        step={tourConfig.step}
        stepsTotal={tourConfig.stepsTotal}
        isStepOpen={tourConfig.isOpen}
        subtitle="New infrastructure inventory"
        title="Color by what matters"
        content={
          <p>
            Change coloring and group by options depending on your use case, then click a hexagon or
            entity name in the table view to drill down.
          </p>
        }
        onFinish={tourConfig.onClose}
        footerAction={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" onClick={tourConfig.onClose}>
                Close tour
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton size="s" onClick={tourConfig.onNext}>
                Next
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        anchorPosition="downLeft"
      >
        {popover}
      </EuiTourStep>
    );
  }

  return popover;
};

/**
 * Compact edit affordance rendered next to a bucket header. When
 * ElasticOn (`enablePaletteColoring`) the Color-by dropdown is surfaced
 * inline for quick access and the icon switches to a gear; the rest of
 * the display options (Stat, Sort, Coloring) stay in the flyout. When
 * off, a single pencil icon opens the full flyout as before.
 */
const BucketMetricControls = ({
  bucketKey,
  label,
  metric,
  metrics,
  statId,
  coloring,
  enablePaletteColoring,
  onApply,
  onMetricChange,
  onCustomMetricsChange,
}: BucketMetricControlsProps) => {
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);

  const editLabel = enablePaletteColoring
    ? i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.displayOptions', {
        defaultMessage: 'Display options',
      })
    : i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.editDisplay', {
        defaultMessage: 'Edit display',
      });

  const iconButton = (
    <EuiToolTip content={editLabel} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={enablePaletteColoring ? 'gear' : 'pencil'}
        color="text"
        display="base"
        size="s"
        aria-label={editLabel}
        onClick={() => setIsFlyoutOpen(true)}
        data-test-subj={`entityCentricLabBucketEdit-${bucketKey}`}
      />
    </EuiToolTip>
  );

  return (
    <>
      {enablePaletteColoring ? (
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText size="xs">
              {i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.controls.colorByLabel',
                { defaultMessage: 'Color by:' }
              )}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <ColorByPopover
              bucketKey={bucketKey}
              metrics={metrics}
              activeMetricId={metric.id}
              onMetricChange={onMetricChange}
              onCustomMetricsChange={onCustomMetricsChange}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{iconButton}</EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        iconButton
      )}
      {isFlyoutOpen ? (
        <BucketMetricControlsFlyout
          bucketKey={bucketKey}
          label={label}
          metric={metric}
          metrics={metrics}
          statId={statId}
          coloring={coloring}
          enablePaletteColoring={enablePaletteColoring}
          onApply={onApply}
          onMetricChange={onMetricChange}
          onClose={() => setIsFlyoutOpen(false)}
        />
      ) : null}
    </>
  );
};

interface BucketMetricControlsFlyoutProps extends BucketMetricControlsProps {
  readonly onClose: () => void;
}

/**
 * Flyout body for a single bucket's display options. Holds the
 * "Color by" (metric) and "Stat" (aggregation) selectors as full-width
 * form rows. Edits are staged in local draft state and only committed
 * to the grid when the user hits "Apply" — "Cancel" discards them.
 */
const BucketMetricControlsFlyout = ({
  bucketKey,
  label,
  metric,
  metrics: _metrics,
  statId,
  coloring,
  enablePaletteColoring,
  onApply,
  onMetricChange: _onMetricChange,
  onClose,
}: BucketMetricControlsFlyoutProps) => {
  const { euiTheme } = useEuiTheme();
  const colorPalette = useVariation('colorPalette');
  const titleId = useGeneratedHtmlId({ prefix: 'entityCentricLabBucketControlsFlyout' });
  const colorModeGroupId = useGeneratedHtmlId({ prefix: 'entityCentricLabBucketColorMode' });
  const paletteTypeGroupId = useGeneratedHtmlId({ prefix: 'entityCentricLabBucketPaletteType' });
  const metrics = getBucketMetrics(bucketKey);
  const metricOptions = useMemo(
    () => metrics.map((descriptor) => ({ value: descriptor.id, text: descriptor.label })),
    [metrics]
  );
  const statOptions = useMemo(
    () => STAT_OPTIONS.map((option) => ({ value: option.id, text: option.label })),
    []
  );
  // Draft state — the grid keeps rendering the committed selection until
  // the user hits Apply, so opening the flyout and cancelling is a no-op.
  const [draftMetricId, setDraftMetricId] = useState<string>(metric.id);
  const [draftStatId, setDraftStatId] = useState<StatId>(statId);
  const [draftColoring, setDraftColoring] = useState<ColoringConfig>(coloring);
  // Picker/number fields fire onChange on mount and on Apply-click blur.
  // Those must not count as "the user edited Steps" or Apply persists junk.
  const userEditedStepsRef = useRef(false);

  const draftMetric = findMetric(bucketKey, draftMetricId) ?? metrics[0];
  const isCategorical = draftMetric.kind === 'categorical';
  const statSelectionLocked = metricStatSelectionLocked(draftMetric);
  // The value-ramp options only make sense for numeric metrics and only
  // when ElasticOn is on; categorical metrics always colour by their
  // fixed semantic values.
  const showColoringSection = enablePaletteColoring && !isCategorical;
  const showPaletteOptions = showColoringSection && draftColoring.mode === 'palette';

  const isDirty =
    draftMetricId !== metric.id ||
    draftStatId !== statId ||
    JSON.stringify(draftColoring) !== JSON.stringify(coloring);

  // Palette previews for the color picker reflect the reverse toggle so
  // the swatch matches the grid (gradient mode only shows the picker).
  const palettePickerPalettes = useMemo<EuiColorPalettePickerPaletteProps[]>(
    () =>
      PALETTE_OPTIONS.filter(
        (option) => option.id !== 'accessibility' || colorPalette === 'accessibility'
      ).map((option) => ({
        value: option.id,
        title: option.label,
        palette: getPaletteColors(option.id, 8, draftColoring.reverse),
        type: 'gradient',
      })),
    [colorPalette, draftColoring.reverse]
  );

  // Default Steps rules seeded from the metric's own warn/crit thresholds
  // AND the opaque tones Automatic tiles show — so switching to Steps
  // opens identical to today's default colouring, then the user tweaks
  // colours / labels / thresholds. `desc` metrics (higher is better) map
  // the danger band to the low end.
  const defaultStepRules = useMemo<StepRule[]>(
    () => buildDefaultStepRules(draftMetric, euiTheme),
    [draftMetric, euiTheme]
  );

  const updateColoring = (patch: Partial<ColoringConfig>) =>
    setDraftColoring((current) => ({ ...current, ...patch }));

  // Changing Color-by drops step rules that belonged to the previous
  // metric so Steps re-seeds the hex-map legend labels from the new one
  // (CPU util must not keep Restarts' 3 / 10 bands).
  const handleMetricChange = (nextMetricId: string) => {
    setDraftMetricId(nextMetricId);
    setDraftColoring((current) => {
      if (!current.rules || current.rulesMetricId === nextMetricId) return current;
      return {
        ...current,
        rules: undefined,
        rulesVersion: undefined,
        rulesMetricId: undefined,
      };
    });
  };

  // Switching type never persists the seeded rules: unedited Steps
  // buckets derive their rules from the metric at render time (see
  // `effectiveStepRules`) so they always mirror Automatic and can't be
  // overridden by stale rules from an earlier build. Rules are only
  // persisted once the user actually edits a colour / label / threshold.
  const handleTypeChange = (nextType: PaletteType) => {
    // Fresh switch onto Steps (from Gradient or from leftover storage):
    // always seed from Automatic rather than reusing a previous Apply.
    if (nextType === 'steps' && draftColoring.type !== 'steps') {
      userEditedStepsRef.current = false;
      updateColoring({
        type: nextType,
        rules: undefined,
        rulesVersion: undefined,
        rulesMetricId: undefined,
      });
      return;
    }
    updateColoring({ type: nextType });
  };

  const handleResetToDefaults = () => {
    const defaults = getDefaultBucketSelection(bucketKey);
    userEditedStepsRef.current = false;
    setDraftMetricId(defaults.metricId);
    setDraftStatId(defaults.statId);
    setDraftColoring(defaults.coloring);
  };

  const handleApply = () => {
    let coloringToSave = draftColoring;
    if (draftColoring.mode === 'palette' && draftColoring.type === 'steps') {
      if (!userEditedStepsRef.current) {
        // Custom → Steps with no real edits: persist the type, not a
        // picker-stamped seed. The grid then keeps Automatic tones.
        coloringToSave = {
          ...draftColoring,
          rules: undefined,
          rulesVersion: undefined,
          rulesMetricId: undefined,
        };
      } else {
        const displayed =
          draftColoring.rules && draftColoring.rulesMetricId === draftMetricId
            ? draftColoring.rules
            : defaultStepRules;
        coloringToSave = {
          ...draftColoring,
          rules: displayed.map((rule) => ({
            ...rule,
            color: flattenColor(rule.color, euiTheme.colors.emptyShade),
          })),
          rulesVersion: STEP_RULES_VERSION,
          rulesMetricId: draftMetricId,
        };
      }
    }
    onApply({ metricId: draftMetricId, statId: draftStatId, coloring: coloringToSave });
    onClose();
  };
  return (
    <EuiFlyout
      ownFocus
      onClose={onClose}
      size={520}
      maxWidth={false}
      aria-labelledby={titleId}
      data-test-subj={`entityCentricLabBucketControlsFlyout-${bucketKey}`}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            {i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.flyoutTitle', {
              defaultMessage: 'Display options — {label}',
              values: { label },
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm component="div">
          {/* When ElasticOn the Color by dropdown is surfaced inline
              next to the gear icon, so we skip it inside the flyout. */}
          {!enablePaletteColoring && (
            <EuiFormRow
              label={i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.controls.colorBy',
                { defaultMessage: 'Color by' }
              )}
              fullWidth
            >
              <EuiSelect
                fullWidth
                options={metricOptions}
                value={draftMetricId}
                onChange={(event) => handleMetricChange(event.target.value)}
                aria-label={i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.colorByAriaLabel',
                  { defaultMessage: 'Color by' }
                )}
                data-test-subj={`entityCentricLabBucketColorBy-${bucketKey}`}
              />
            </EuiFormRow>
          )}
          <EuiFormRow
            label={i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.stat', {
              defaultMessage: 'Stat',
            })}
            fullWidth
            helpText={
              statSelectionLocked ? metricStatSelectionLockHelpText(draftMetric) : undefined
            }
          >
            {/*
              Categorical metrics (Phase, Status, …) and instantaneous counts
              (node count, queue depth, …) only make sense as Last. Disable
              the control; stored stat preference is kept for other numerics.
            */}
            <EuiSelect
              fullWidth
              disabled={statSelectionLocked}
              options={statOptions}
              value={
                statSelectionLocked ? effectiveStatForMetric(draftMetric, draftStatId) : draftStatId
              }
              onChange={(event) => setDraftStatId(event.target.value as StatId)}
              aria-label={i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.controls.statAriaLabel',
                { defaultMessage: 'Stat' }
              )}
              data-test-subj={`entityCentricLabBucketStat-${bucketKey}`}
            />
          </EuiFormRow>
          <EuiHorizontalRule margin="m" />
          <EuiFormRow
            label={i18n.translate('xpack.streams.entityCentricLab.entities.bucket.controls.sort', {
              defaultMessage: 'Sort',
            })}
            helpText={i18n.translate(
              'xpack.streams.entityCentricLab.entities.bucket.controls.sortHelp',
              { defaultMessage: 'Show worst things first, best last' }
            )}
            fullWidth
          >
            <EuiSwitch
              label={i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.controls.sortReverse',
                { defaultMessage: 'Reverse order' }
              )}
              checked={draftColoring.sortReverse ?? false}
              onChange={(e) => updateColoring({ sortReverse: e.target.checked })}
              data-test-subj={`entityCentricLabBucketSort-${bucketKey}`}
            />
          </EuiFormRow>
          {showColoringSection ? (
            <>
              <EuiHorizontalRule margin="m" />
              <EuiFormRow
                label={i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.colorMode',
                  { defaultMessage: 'Coloring' }
                )}
                fullWidth
              >
                <EuiButtonGroup
                  isFullWidth
                  buttonSize="compressed"
                  legend={i18n.translate(
                    'xpack.streams.entityCentricLab.entities.bucket.controls.colorModeLegend',
                    { defaultMessage: 'Coloring mode' }
                  )}
                  idSelected={draftColoring.mode}
                  options={[
                    {
                      id: 'severity',
                      label: i18n.translate(
                        'xpack.streams.entityCentricLab.entities.bucket.controls.colorModeSeverity',
                        { defaultMessage: 'Automatic' }
                      ),
                    },
                    {
                      id: 'palette',
                      label: i18n.translate(
                        'xpack.streams.entityCentricLab.entities.bucket.controls.colorModePalette',
                        { defaultMessage: 'Custom' }
                      ),
                    },
                  ]}
                  onChange={(id) => {
                    const mode = id as ColorMode;
                    if (mode === 'palette') {
                      // Custom opens on Steps with a clean Automatic seed.
                      // Leaving type as Gradient (the storage default) is
                      // what previously painted the cool/warm ramp on Apply.
                      userEditedStepsRef.current = false;
                      updateColoring({
                        mode,
                        type: 'steps',
                        rules: undefined,
                        rulesVersion: undefined,
                        rulesMetricId: undefined,
                      });
                      return;
                    }
                    updateColoring({ mode });
                  }}
                  data-test-subj={`entityCentricLabBucketColorMode-${bucketKey}`}
                  name={colorModeGroupId}
                />
              </EuiFormRow>
              {showPaletteOptions ? (
                <>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.streams.entityCentricLab.entities.bucket.controls.paletteType',
                      { defaultMessage: 'Type' }
                    )}
                    fullWidth
                  >
                    <EuiButtonGroup
                      isFullWidth
                      buttonSize="compressed"
                      legend={i18n.translate(
                        'xpack.streams.entityCentricLab.entities.bucket.controls.paletteTypeLegend',
                        { defaultMessage: 'Palette type' }
                      )}
                      idSelected={draftColoring.type}
                      options={[
                        {
                          id: 'gradient',
                          label: i18n.translate(
                            'xpack.streams.entityCentricLab.entities.bucket.controls.paletteTypeGradient',
                            { defaultMessage: 'Gradient' }
                          ),
                        },
                        {
                          id: 'steps',
                          label: i18n.translate(
                            'xpack.streams.entityCentricLab.entities.bucket.controls.paletteTypeSteps',
                            { defaultMessage: 'Steps' }
                          ),
                        },
                      ]}
                      onChange={(id) => handleTypeChange(id as PaletteType)}
                      data-test-subj={`entityCentricLabBucketPaletteType-${bucketKey}`}
                      name={paletteTypeGroupId}
                    />
                  </EuiFormRow>
                  {draftColoring.type === 'gradient' ? (
                    <>
                      <EuiFormRow
                        label={i18n.translate(
                          'xpack.streams.entityCentricLab.entities.bucket.controls.palette',
                          { defaultMessage: 'Color palette' }
                        )}
                        fullWidth
                      >
                        <EuiColorPalettePicker
                          fullWidth
                          palettes={palettePickerPalettes}
                          valueOfSelected={draftColoring.paletteId}
                          onChange={(value) => updateColoring({ paletteId: value as PaletteId })}
                          selectionDisplay="palette"
                          data-test-subj={`entityCentricLabBucketPalette-${bucketKey}`}
                        />
                      </EuiFormRow>
                      <EuiFormRow
                        label={i18n.translate(
                          'xpack.streams.entityCentricLab.entities.bucket.controls.numberOfColors',
                          { defaultMessage: 'Number of colors' }
                        )}
                        fullWidth
                      >
                        <EuiRange
                          fullWidth
                          min={MIN_STEPS}
                          max={MAX_STEPS}
                          step={1}
                          showInput
                          value={draftColoring.steps}
                          onChange={(event) =>
                            updateColoring({ steps: Number(event.currentTarget.value) })
                          }
                          data-test-subj={`entityCentricLabBucketPaletteSteps-${bucketKey}`}
                        />
                      </EuiFormRow>
                      <EuiFormRow fullWidth>
                        <EuiSwitch
                          label={i18n.translate(
                            'xpack.streams.entityCentricLab.entities.bucket.controls.reverse',
                            { defaultMessage: 'Reverse direction' }
                          )}
                          checked={draftColoring.reverse}
                          onChange={(event) => updateColoring({ reverse: event.target.checked })}
                          data-test-subj={`entityCentricLabBucketPaletteReverse-${bucketKey}`}
                        />
                      </EuiFormRow>
                      <EuiFormRow fullWidth>
                        <EuiSwitch
                          label={i18n.translate(
                            'xpack.streams.entityCentricLab.entities.bucket.controls.autoRange',
                            { defaultMessage: 'Auto calculate range' }
                          )}
                          checked={draftColoring.autoRange}
                          onChange={(event) => updateColoring({ autoRange: event.target.checked })}
                          data-test-subj={`entityCentricLabBucketPaletteAutoRange-${bucketKey}`}
                        />
                      </EuiFormRow>
                      {draftColoring.autoRange ? null : (
                        <EuiFlexGroup gutterSize="m" responsive={false}>
                          <EuiFlexItem>
                            <EuiFormRow
                              label={i18n.translate(
                                'xpack.streams.entityCentricLab.entities.bucket.controls.min',
                                { defaultMessage: 'Minimum' }
                              )}
                              fullWidth
                            >
                              <EuiFieldNumber
                                fullWidth
                                value={draftColoring.min ?? ''}
                                onChange={(event) =>
                                  updateColoring({
                                    min:
                                      event.target.value === '' ? null : Number(event.target.value),
                                  })
                                }
                                data-test-subj={`entityCentricLabBucketPaletteMin-${bucketKey}`}
                              />
                            </EuiFormRow>
                          </EuiFlexItem>
                          <EuiFlexItem>
                            <EuiFormRow
                              label={i18n.translate(
                                'xpack.streams.entityCentricLab.entities.bucket.controls.max',
                                { defaultMessage: 'Maximum' }
                              )}
                              fullWidth
                            >
                              <EuiFieldNumber
                                fullWidth
                                value={draftColoring.max ?? ''}
                                onChange={(event) =>
                                  updateColoring({
                                    max:
                                      event.target.value === '' ? null : Number(event.target.value),
                                  })
                                }
                                data-test-subj={`entityCentricLabBucketPaletteMax-${bucketKey}`}
                              />
                            </EuiFormRow>
                          </EuiFlexItem>
                        </EuiFlexGroup>
                      )}
                    </>
                  ) : (
                    <EuiFormRow
                      label={i18n.translate(
                        'xpack.streams.entityCentricLab.entities.bucket.controls.thresholds',
                        { defaultMessage: 'Thresholds' }
                      )}
                      helpText={i18n.translate(
                        'xpack.streams.entityCentricLab.entities.bucket.controls.stepsHelp',
                        {
                          defaultMessage:
                            'A tile takes the colour of the highest threshold its value reaches.',
                        }
                      )}
                      fullWidth
                    >
                      <StepRulesEditor
                        bucketKey={bucketKey}
                        rules={
                          draftColoring.rules && draftColoring.rulesMetricId === draftMetricId
                            ? withCurrentStepLabels(draftColoring.rules)
                            : defaultStepRules
                        }
                        newStepColor={euiTheme.colors.textSubdued}
                        onChange={(rules) => {
                          userEditedStepsRef.current = true;
                          updateColoring({
                            rules,
                            rulesVersion: STEP_RULES_VERSION,
                            rulesMetricId: draftMetricId,
                          });
                        }}
                      />
                    </EuiFormRow>
                  )}
                </>
              ) : null}
            </>
          ) : null}
          <EuiHorizontalRule margin="m" />
          <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                onClick={handleResetToDefaults}
                data-test-subj={`entityCentricLabBucketControlsFlyoutReset-${bucketKey}`}
              >
                {i18n.translate(
                  'xpack.streams.entityCentricLab.entities.bucket.controls.flyoutResetDefaults',
                  { defaultMessage: 'Reset to defaults' }
                )}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              iconType="cross"
              onClick={onClose}
              data-test-subj={`entityCentricLabBucketControlsFlyoutCancel-${bucketKey}`}
            >
              {i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.controls.flyoutCancel',
                { defaultMessage: 'Cancel' }
              )}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow />
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              disabled={!isDirty}
              onClick={handleApply}
              data-test-subj={`entityCentricLabBucketControlsFlyoutApply-${bucketKey}`}
            >
              {i18n.translate(
                'xpack.streams.entityCentricLab.entities.bucket.controls.flyoutApply',
                { defaultMessage: 'Apply' }
              )}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};

// ---------------------------------------------------------------------------
// Alert count badge (red pill shown next to the resource count)
// ---------------------------------------------------------------------------

const ALERT_BADGE_COLOR = '#FFB5AD'; // red40 — matches the danger hex tile tone

const AlertCountBadge = ({ entities }: { readonly entities: readonly Entity[] }) => {
  const alertCount = useMemo(
    () => entities.filter((e) => (e.alerts?.active ?? 0) > 0).length,
    [entities]
  );
  if (alertCount === 0) return null;
  const tooltip = i18n.translate('xpack.streams.entityCentricLab.hexMap.alertCountTooltip', {
    defaultMessage: '{count} {count, plural, one {entity} other {entities}} with active alerts',
    values: { count: alertCount },
  });
  return (
    <EuiFlexItem grow={false}>
      <AlertStatusBadge
        color="danger"
        iconType="bell"
        label={alertCount.toLocaleString()}
        tooltip={tooltip}
        dataTestSubj="entityCentricLabHexAlertCountBadge"
      />
    </EuiFlexItem>
  );
};

interface CollapsedGaugeSegment {
  readonly key: string;
  readonly color: string;
  readonly label: string;
  readonly count: number;
}

const formatGaugeBound = (metric: MetricDescriptor, value: number): string => {
  if (metric.kind !== 'numeric') return String(Math.round(value));
  const precision = metric.precision ?? 0;
  const text = precision > 0 ? value.toFixed(precision) : String(Math.round(value));
  return metric.unit ? `${text}${metric.unit}` : text;
};

/** Counts behind the collapsed-group bar, in the same order as the color-by legend. */
const collapsedGaugeSegments = (
  entities: readonly Entity[],
  metric: MetricDescriptor,
  statId: StatId,
  coloring: ColoringConfig | null,
  paletteRange: { readonly min: number; readonly max: number } | null,
  euiTheme: EuiThemeComputed
): readonly CollapsedGaugeSegment[] => {
  const read = (entity: Entity): MetricReading =>
    resolveMetricReading(
      entity.name,
      metric,
      statId,
      entity.health,
      alertHintFromEntity(entity.alerts),
      entity.alerts?.active
    );

  if (
    coloring?.mode === 'palette' &&
    coloring.type === 'steps' &&
    hasCustomStepRules(coloring, metric.id)
  ) {
    const rules = [...effectiveStepRules(coloring, metric, euiTheme)].sort(
      (a, b) => a.value - b.value
    );
    const counts = rules.map(() => 0);
    let below = 0;
    for (const entity of entities) {
      const value = read(entity).rawValue ?? 0;
      let matched = -1;
      rules.forEach((rule, index) => {
        if (value >= rule.value) matched = index;
      });
      if (matched >= 0) counts[matched] = (counts[matched] ?? 0) + 1;
      else below += 1;
    }
    const segments: CollapsedGaugeSegment[] = rules.map((rule, index) => ({
      key: `${rule.value}-${index}`,
      color: flattenColor(rule.color, euiTheme.colors.emptyShade),
      label: rule.label,
      count: counts[index] ?? 0,
    }));
    if (below > 0) {
      segments.unshift({
        key: 'below',
        color: euiTheme.colors.lightShade,
        label: i18n.translate('xpack.streams.entityCentricLab.hexMap.collapsedGaugeBelow', {
          defaultMessage: 'Below {value}',
          values: { value: formatGaugeBound(metric, rules[0]?.value ?? 0) },
        }),
        count: below,
      });
    }
    return segments.filter((segment) => segment.count > 0);
  }

  if (coloring?.mode === 'palette' && coloring.type === 'gradient' && paletteRange) {
    const colors = getPaletteColors(coloring.paletteId, coloring.steps, coloring.reverse);
    const counts = colors.map(() => 0);
    const span = paletteRange.max - paletteRange.min;
    for (const entity of entities) {
      const value = read(entity).rawValue ?? 0;
      const fraction = span > 0 ? Math.min(1, Math.max(0, (value - paletteRange.min) / span)) : 0;
      const index = Math.min(colors.length - 1, Math.floor(fraction * colors.length));
      counts[index] = (counts[index] ?? 0) + 1;
    }
    return colors
      .map((color, index) => {
        const start = paletteRange.min + (span * index) / colors.length;
        const end = paletteRange.min + (span * (index + 1)) / colors.length;
        return {
          key: `gradient-${index}`,
          color,
          label: i18n.translate('xpack.streams.entityCentricLab.hexMap.collapsedGaugeRange', {
            defaultMessage: '{start} – {end}',
            values: {
              start: formatGaugeBound(metric, start),
              end: formatGaugeBound(metric, end),
            },
          }),
          count: counts[index] ?? 0,
        };
      })
      .filter((segment) => segment.count > 0);
  }

  const entries = getMetricLegend(metric);
  if (metric.kind === 'categorical') {
    const counts = new Map(entries.map((entry) => [entry.id ?? entry.label, 0]));
    for (const entity of entities) {
      const id = read(entity).categoryId;
      if (id && counts.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return entries
      .map((entry) => ({
        key: entry.id ?? entry.label,
        color: toneColor(entry.tone, euiTheme),
        label: entry.label,
        count: counts.get(entry.id ?? entry.label) ?? 0,
      }))
      .filter((segment) => segment.count > 0);
  }

  const counts = new Map(entries.map((entry) => [entry.tone, 0]));
  for (const entity of entities) {
    const tone = read(entity).tone;
    if (counts.has(tone)) counts.set(tone, (counts.get(tone) ?? 0) + 1);
  }
  return entries
    .map((entry) => ({
      key: `${entry.tone}-${entry.label}`,
      color: toneColor(entry.tone, euiTheme),
      label: entry.label,
      count: counts.get(entry.tone) ?? 0,
    }))
    .filter((segment) => segment.count > 0);
};

const collapsedGaugeClass = css`
  display: flex;
  width: 128px;
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
`;

const collapsedGaugeSegmentClass = css`
  display: flex;
  min-width: 4px;
  height: 100%;
`;

const collapsedGaugeAnchorClass = css`
  display: block;
  width: 100%;
  height: 100%;
`;

/** Proportional color-by bar shown while a hex group is collapsed. */
const CollapsedColorGauge = ({
  entities,
  metric,
  statId,
  coloring = null,
  paletteRange = null,
  refreshTick: refreshTickProp,
}: {
  readonly entities: readonly Entity[];
  readonly metric: MetricDescriptor;
  readonly statId: StatId;
  readonly coloring?: ColoringConfig | null;
  readonly paletteRange?: { readonly min: number; readonly max: number } | null;
  /** Overrides the hex-map refresh context when the gauge renders in the table. */
  readonly refreshTick?: number;
}) => {
  const { euiTheme } = useEuiTheme();
  const showGauge = useVariation('collapsedGauge') === 'on';
  const refreshTickFromContext = useContext(RefreshTickContext);
  const refreshTick = refreshTickProp ?? refreshTickFromContext;
  const segments = useMemo(() => {
    if (!showGauge) return [];
    setMetricRefreshSalt(refreshTick ? String(refreshTick) : '');
    return collapsedGaugeSegments(entities, metric, statId, coloring, paletteRange, euiTheme);
  }, [showGauge, entities, metric, statId, coloring, paletteRange, euiTheme, refreshTick]);
  if (!showGauge || segments.length === 0) return null;
  const summary = segments.map((segment) => `${segment.label} ${segment.count}`).join(', ');
  return (
    <EuiFlexItem grow={false}>
      <div
        className={collapsedGaugeClass}
        role="img"
        aria-label={i18n.translate('xpack.streams.entityCentricLab.hexMap.collapsedGaugeLabel', {
          defaultMessage: 'Color breakdown: {summary}',
          values: { summary },
        })}
        data-test-subj="entityCentricLabCollapsedColorGauge"
      >
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={collapsedGaugeSegmentClass}
            style={{ flex: `${segment.count} 1 0` }}
          >
            <EuiToolTip
              position="top"
              display="block"
              anchorClassName={collapsedGaugeAnchorClass}
              content={i18n.translate(
                'xpack.streams.entityCentricLab.hexMap.collapsedGaugeSegment',
                {
                  defaultMessage: '{label} ({count})',
                  values: { label: segment.label, count: segment.count },
                }
              )}
            >
              <span
                style={{
                  display: 'block',
                  width: '100%',
                  height: '100%',
                  background: segment.color,
                }}
              />
            </EuiToolTip>
          </span>
        ))}
      </div>
    </EuiFlexItem>
  );
};

// ---------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------

const CategoryHeader = ({
  category,
  total,
  label,
  entities,
}: {
  category: EntityCategoryId;
  total: number;
  /**
   * Overrides the category label. Used when a card is scoped to a single
   * sub-type (e.g. a Cloud page filtered to just EC2) so the header reads
   * "AWS EC2 instance" instead of the generic "Cloud".
   */
  label?: string;
  /** Entities in this group, used to compute alert count. */
  entities?: readonly Entity[];
}) => {
  const descriptor = getCategoryDescriptor(category);
  const heading = label ?? descriptor?.label ?? category;
  const icon = entityTypeLogo(heading) ?? descriptor?.icon;
  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      {icon ? (
        <EuiFlexItem grow={false}>
          <EuiIcon type={icon} size="m" aria-hidden />
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem grow={false}>
        <EuiTitle size="xs">
          <h4>{heading}</h4>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow">{total.toLocaleString()}</EuiBadge>
      </EuiFlexItem>
      {entities ? <AlertCountBadge entities={entities} /> : null}
    </EuiFlexGroup>
  );
};

// ---------------------------------------------------------------------------
// Sub-type row (controls + legend + tiles for one entity-type bucket)
// ---------------------------------------------------------------------------

/**
 * Resolve the low / high bounds for a bucket's palette ramp. Returns
 * null for categorical metrics (no numeric spread to stretch a ramp
 * across). Recomputes the same deterministic readings the tile row
 * uses, so the legend and the tiles always agree on the range.
 */
const computePaletteRange = (
  entities: readonly Entity[],
  metric: MetricDescriptor,
  statId: StatId,
  coloring: ColoringConfig
): { readonly min: number; readonly max: number } | null => {
  if (metric.kind !== 'numeric') return null;
  const effectiveStat = effectiveStatForMetric(metric, statId);
  const values = entities.map(
    (entity) =>
      resolveMetricReading(
        entity.name,
        metric,
        effectiveStat,
        entity.health,
        alertHintFromEntity(entity.alerts)
      ).rawValue ?? 0
  );
  return resolveColoringRange(values, metric.range, coloring);
};

interface SubTypeRowProps {
  /**
   * Persistence key for the per-row Color-by / Stat selection. Caller
   * computes it via {@link bucketKeyFor} so the same key is used in
   * both the K8s sub-row layout (`kubernetes:pods`) and the generic
   * non-K8s multi-type layout (`hosts:bare-metal`, `cloud:aws region`).
   */
  readonly bucketKey: BucketKey;
  readonly label: string;
  /** Provider logo when the label is a short cloud service name such as "Functions". */
  readonly icon?: string;
  readonly entities: readonly Entity[];
  readonly onSelectEntity: (entityName: string) => void;
}

/**
 * One sub-row inside a multi-type category card. Renders an inline
 * `<label> (<count>)` header, the per-bucket Color-by + Stat
 * controls, a compact legend and the tile row. Used by both
 * `KubernetesCard` (one row per K8s sub-type) and `MultiTypeCard` (one
 * row per non-K8s entity `.type`) so the two layouts stay
 * pixel-identical.
 */
const SubTypeRow = ({ bucketKey, label, icon, entities, onSelectEntity }: SubTypeRowProps) => {
  const paletteEnabled = useContext(PaletteColoringEnabledContext);
  const [isOpen, setIsOpen] = useState(true);
  const { selection, setSelection } = useBucketMetricSelection(bucketKey);
  const [customMetricsVersion, setCustomMetricsVersion] = useState(0);
  const bumpCustomMetrics = useCallback(() => setCustomMetricsVersion((v) => v + 1), []);
  // Validate metric against the current catalog; if a persisted id is
  // unknown (catalog drift) the hook returns the bucket default — fall
  // back gracefully so the row still renders.
  const metrics = getBucketMetrics(bucketKey, customMetricsVersion);
  const metric = findMetric(bucketKey, selection.metricId) ?? metrics[0];

  // Inline Color-by change (ElasticOn): apply immediately and clear
  // stale step rules that belonged to the previous metric.
  const handleInlineMetricChange = useCallback(
    (nextMetricId: string) => {
      const current = selection.coloring;
      const newColoring =
        current.rules && current.rulesMetricId !== nextMetricId
          ? { ...current, rules: undefined, rulesVersion: undefined, rulesMetricId: undefined }
          : current;
      setSelection({ ...selection, metricId: nextMetricId, coloring: newColoring });
    },
    [selection, setSelection]
  );
  const { coloring } = selection;
  // Steps no longer needs persisted rules to be active — unedited buckets
  // derive defaults from the metric (see `effectiveStepRules`).
  const paletteActive = paletteEnabled && coloring.mode === 'palette' && metric.kind === 'numeric';
  const paletteRange = useMemo(
    () =>
      paletteActive && coloring.type === 'gradient'
        ? computePaletteRange(entities, metric, selection.statId, coloring)
        : null,
    [paletteActive, coloring, entities, metric, selection.statId]
  );
  // Unedited Steps must render as Automatic (same tones, legend, sort).
  // Only Gradient or user-saved step rules take over the grid.
  const coloringForRender =
    paletteActive && (coloring.type === 'gradient' || hasCustomStepRules(coloring, metric.id))
      ? coloring
      : null;
  const typeLogo = entityTypeLogo(label) ?? icon;
  return (
    <div data-test-subj={`entityCentricLabBucket-${bucketKey}`}>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
            onClick={() => setIsOpen((v) => !v)}
            aria-label={isOpen ? 'Collapse group' : 'Expand group'}
            size="xs"
            color="text"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            {typeLogo ? (
              <EuiFlexItem grow={false}>
                <EuiIcon type={typeLogo} size="m" aria-hidden />
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <EuiTitle size="xxs">
                <h4>{label}</h4>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">{entities.length.toLocaleString()}</EuiBadge>
            </EuiFlexItem>
            <AlertCountBadge entities={entities} />
            {!isOpen ? (
              <CollapsedColorGauge
                entities={entities}
                metric={metric}
                statId={effectiveStatForMetric(metric, selection.statId)}
                coloring={coloringForRender}
                paletteRange={paletteRange}
              />
            ) : null}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem />
        <EuiFlexItem grow={false}>
          <BucketMetricControls
            bucketKey={bucketKey}
            label={label}
            metric={metric}
            metrics={metrics}
            statId={selection.statId}
            coloring={selection.coloring}
            enablePaletteColoring={paletteEnabled}
            onApply={setSelection}
            onMetricChange={handleInlineMetricChange}
            onCustomMetricsChange={bumpCustomMetrics}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {isOpen && (
        <>
          <EuiSpacer size="xs" />
          <BucketMetricLegend
            metric={metric}
            coloring={coloringForRender}
            paletteRange={paletteRange}
            entities={entities}
            statId={selection.statId}
          />
          <EuiSpacer size="s" />
          <BucketTileRow
            entities={entities}
            metric={metric}
            statId={selection.statId}
            onSelectEntity={onSelectEntity}
            bucketKey={bucketKey}
            coloring={coloringForRender}
            paletteRange={paletteRange}
            sortReverse={selection.coloring.sortReverse}
          />
        </>
      )}
    </div>
  );
};

/**
 * Group entities by their `.type` string and return them in a stable
 * order: largest groups first, ties broken alphabetically. The order
 * is deterministic across renders so re-renders never visually
 * shuffle the sub-rows.
 *
 * Caller is responsible for deciding *whether* to render sub-rows —
 * see {@link CategoryCard} for the "multi-type if > 1 distinct
 * `.type`" rule.
 */
const groupEntitiesByType = (
  entities: readonly Entity[]
): Array<{ label: string; rows: Entity[] }> => {
  const buckets = new Map<string, Entity[]>();
  for (const entity of entities) {
    const list = buckets.get(entity.type) ?? [];
    list.push(entity);
    buckets.set(entity.type, list);
  }
  return Array.from(buckets.entries())
    .map(([label, rows]) => ({ label, rows }))
    .sort((a, b) => {
      const sizeDelta = b.rows.length - a.rows.length;
      if (sizeDelta !== 0) return sizeDelta;
      return a.label.localeCompare(b.label);
    });
};

// ---------------------------------------------------------------------------
// Type-group section divider (e.g. "Workload Management")
// ---------------------------------------------------------------------------

const TypeGroupDivider = ({ label }: { label: string }) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiText size="xs" color="subdued">
        <strong>{label}</strong>
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiHorizontalRule margin="none" />
    </EuiFlexItem>
  </EuiFlexGroup>
);

/**
 * Quiet full-width rule between nested hex blocks. `indent` is the parent
 * inset (a CSS addition, e.g. size.xl + size.l) so the line spans the card.
 */
const nestedHexRuleClass = (euiTheme: EuiThemeComputed, indent: string, gap: string) => css`
  margin-top: ${gap};
  padding-top: ${gap};
  margin-left: calc(-1 * (${indent}));
  padding-left: calc(${indent});
  border-top: ${euiTheme.border.width.thin} solid ${euiTheme.colors.lightestShade};
`;

// ---------------------------------------------------------------------------
// Kubernetes card
// ---------------------------------------------------------------------------

const KubernetesCard = ({
  entities,
  onSelectEntity,
}: {
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
}) => {
  const paletteEnabled = useContext(PaletteColoringEnabledContext);
  const hideHeader = useContext(HideCategoryHeaderContext);
  const { euiTheme } = useEuiTheme();
  const nestedIndent = `${euiTheme.size.xl} + ${euiTheme.size.l}`;
  const subRowClass = css`
    padding: ${euiTheme.size.m} 0;
  `;
  const subRowRuleClass = nestedHexRuleClass(euiTheme, nestedIndent, euiTheme.size.m);
  const nestedContentClass = css`
    margin-left: ${euiTheme.size.xl};
    padding-left: ${euiTheme.size.l};
  `;

  // On the All Resources page only resource type + cluster are shown.
  // For deeper filtering (namespace, deployment, node) the user
  // navigates to the dedicated Kubernetes section.
  const [resourceType, setResourceType] = useState<KubernetesResourceType>(
    KUBERNETES_RESOURCE_TYPE_ALL
  );
  const [clusterFilter, setClusterFilter] = useState<string>(KUBERNETES_FILTER_ALL);
  const [groupBy, setGroupBy] = useState<KubernetesGroupBy>('subType');
  const [isOpen, setIsOpen] = useState(true);

  const clusterNames = useMemo(() => getKubernetesClusterNames(entities), [entities]);

  const afterResourceType = useMemo(
    () => filterEntitiesByResourceType(entities, resourceType),
    [entities, resourceType]
  );

  const visibleEntities = useMemo(
    () =>
      filterKubernetesEntities(
        afterResourceType,
        clusterFilter,
        KUBERNETES_FILTER_ALL,
        KUBERNETES_FILTER_ALL,
        KUBERNETES_FILTER_ALL,
        clusterNames
      ),
    [afterResourceType, clusterFilter, clusterNames]
  );

  // Group entities by the selected dimension.
  const orderedGroups = useMemo(
    () => groupKubernetesEntities(visibleEntities, groupBy),
    [visibleEntities, groupBy]
  );

  if (entities.length === 0) {
    return null;
  }

  const groupContent =
    orderedGroups.length === 0 ? (
      <EuiText size="s" color="subdued">
        {i18n.translate(
          'xpack.streams.entityCentricLab.entities.bucket.kubernetes.clusterFilter.empty',
          {
            defaultMessage: 'No Kubernetes {things} match the current filters.',
            values: { things: labThings(paletteEnabled) },
          }
        )}
      </EuiText>
    ) : (
      orderedGroups.map((group, index) => (
        <div
          key={group.label}
          className={index === 0 ? undefined : group.typeGroupLabel ? subRowClass : subRowRuleClass}
        >
          {group.typeGroupLabel ? (
            <>
              <EuiSpacer size="m" />
              <TypeGroupDivider label={group.typeGroupLabel} />
              <EuiSpacer size="s" />
            </>
          ) : null}
          <SubTypeRow
            bucketKey={bucketKeyFor('kubernetes', group.label)}
            label={kubernetesSubTypeDisplayLabel(group.label)}
            entities={group.rows}
            onSelectEntity={onSelectEntity}
          />
          {index === 0 ? <EuiSpacer size="s" /> : null}
        </div>
      ))
    );

  if (hideHeader) {
    return (
      <>
        {orderedGroups.map((group, index) => (
          <React.Fragment key={group.label}>
            {index > 0 ? <EuiSpacer size="s" /> : null}
            {group.typeGroupLabel ? (
              <>
                <EuiSpacer size="s" />
                <TypeGroupDivider label={group.typeGroupLabel} />
                <EuiSpacer size="s" />
              </>
            ) : null}
            <HexPanel>
              <SubTypeRow
                bucketKey={bucketKeyFor('kubernetes', group.label)}
                label={kubernetesSubTypeDisplayLabel(group.label)}
                entities={group.rows}
                onSelectEntity={onSelectEntity}
              />
            </HexPanel>
          </React.Fragment>
        ))}
      </>
    );
  }

  return (
    <HexPanel>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
            onClick={() => setIsOpen((v) => !v)}
            aria-label={isOpen ? 'Collapse group' : 'Expand group'}
            size="xs"
            color="text"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <CategoryHeader
            category="kubernetes"
            total={visibleEntities.length}
            entities={visibleEntities}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {isOpen && (
        <>
          <EuiSpacer size="m" />
          <div className={nestedContentClass}>{groupContent}</div>
        </>
      )}
    </HexPanel>
  );
};

// ---------------------------------------------------------------------------
// Multi-type category card (Hosts, Cloud, Networking, Messaging, AI/ML
// when they have entities of more than one `.type`)
// ---------------------------------------------------------------------------

/**
 * Same shell as `KubernetesCard` minus the cluster filter: one outer
 * panel with the category header at the top and a `SubTypeRow` per
 * distinct `.type`. Triggered by `CategoryCard` whenever a non-K8s
 * category has more than one `.type` value in its entity list (e.g.
 * Hosts → Bare-metal + VM, Cloud → AWS region + EC2 + Lambda + S3),
 * so the grouped grid mirrors what the user sees in the Type column
 * of the entities list.
 */
const MultiTypeCategoryCard = ({
  category,
  entities,
  onSelectEntity,
}: {
  category: EntityCategoryId;
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const hideHeader = useContext(HideCategoryHeaderContext);
  const subRowRuleClass = nestedHexRuleClass(
    euiTheme,
    `${euiTheme.size.xl} + ${euiTheme.size.l}`,
    euiTheme.size.m
  );
  const nestedContentClass = css`
    margin-left: ${euiTheme.size.xl};
    padding-left: ${euiTheme.size.l};
  `;

  const [typeFilter, setTypeFilter] = useState<string>(CATEGORY_RESOURCE_TYPE_ALL);
  const [isOpen, setIsOpen] = useState(true);
  const typeLabels = useMemo(() => getEntityTypeLabels(entities), [entities]);
  const visibleEntities = useMemo(
    () => filterEntitiesByCategoryType(entities, typeFilter),
    [entities, typeFilter]
  );
  const orderedTypes = useMemo(() => groupEntitiesByType(visibleEntities), [visibleEntities]);

  if (hideHeader) {
    return (
      <>
        {orderedTypes.map((group, index) => (
          <React.Fragment key={group.label}>
            {index > 0 ? <EuiSpacer size="s" /> : null}
            <HexPanel>
              <SubTypeRow
                bucketKey={bucketKeyFor(category, group.label)}
                label={group.label}
                entities={group.rows}
                onSelectEntity={onSelectEntity}
              />
            </HexPanel>
          </React.Fragment>
        ))}
      </>
    );
  }

  return (
    <HexPanel>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
            onClick={() => setIsOpen((v) => !v)}
            aria-label={isOpen ? 'Collapse group' : 'Expand group'}
            size="xs"
            color="text"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <CategoryHeader
            category={category}
            total={visibleEntities.length}
            entities={visibleEntities}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {isOpen && (
        <>
          <EuiSpacer size="m" />
          <div className={nestedContentClass}>
            {orderedTypes.map((group, index) => (
              <div key={group.label} className={index === 0 ? undefined : subRowRuleClass}>
                <SubTypeRow
                  bucketKey={bucketKeyFor(category, group.label)}
                  label={group.label}
                  entities={group.rows}
                  onSelectEntity={onSelectEntity}
                />
                {index === 0 ? <EuiSpacer size="s" /> : null}
              </div>
            ))}
          </div>
        </>
      )}
    </HexPanel>
  );
};

// ---------------------------------------------------------------------------
// Cloud provider card (Cloud > provider > service)
// ---------------------------------------------------------------------------

const CloudProviderHeader = ({
  provider,
  total,
  entities,
}: {
  provider: CloudProviderDescriptor;
  total: number;
  entities?: readonly Entity[];
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type={provider.icon} size="m" aria-hidden />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiTitle size="xxs">
        <h4>{provider.label}</h4>
      </EuiTitle>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiBadge color="hollow">{total.toLocaleString()}</EuiBadge>
    </EuiFlexItem>
    {entities ? <AlertCountBadge entities={entities} /> : null}
  </EuiFlexGroup>
);

/**
 * One panel per cloud provider, with a `SubTypeRow` per service in the
 * canonical descriptor order. Services with no entities in the current
 * (filtered) slice are skipped so the panel stays compact. Bucket keys
 * reuse the entity `.type` so AWS keeps its per-service metric catalogs
 * and GCP/Azure fall back to the shared Cloud catalog.
 */
const CloudProviderCard = ({
  provider,
  entities,
  onSelectEntity,
}: {
  provider: CloudProviderDescriptor;
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const subRowRuleClass = nestedHexRuleClass(
    euiTheme,
    `${euiTheme.size.xl} + ${euiTheme.size.l}`,
    euiTheme.size.m
  );
  const nestedContentClass = css`
    margin-left: ${euiTheme.size.xl};
    padding-left: ${euiTheme.size.l};
  `;

  const [isOpen, setIsOpen] = useState(true);
  const serviceGroups = useMemo(
    () =>
      provider.services
        .map((service) => ({
          service,
          rows: entities.filter((entity) => entity.type === service.entityType),
        }))
        .filter((group) => group.rows.length > 0),
    [provider.services, entities]
  );

  if (serviceGroups.length === 0) {
    return null;
  }

  return (
    <HexPanel>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
            onClick={() => setIsOpen((v) => !v)}
            aria-label={isOpen ? 'Collapse group' : 'Expand group'}
            size="xs"
            color="text"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <CloudProviderHeader provider={provider} total={entities.length} entities={entities} />
        </EuiFlexItem>
      </EuiFlexGroup>
      {isOpen && (
        <>
          <EuiSpacer size="m" />
          <div className={nestedContentClass}>
            {serviceGroups.map((group, index) => (
              <div key={group.service.id} className={index === 0 ? undefined : subRowRuleClass}>
                <SubTypeRow
                  bucketKey={bucketKeyFor('cloud', group.service.entityType)}
                  label={group.service.label}
                  icon={provider.icon}
                  entities={group.rows}
                  onSelectEntity={onSelectEntity}
                />
                {index === 0 ? <EuiSpacer size="s" /> : null}
              </div>
            ))}
          </div>
        </>
      )}
    </HexPanel>
  );
};

/**
 * Renders Cloud entities inside a single panel with a provider filter
 * dropdown (mirroring the Kubernetes cluster selector). When a provider
 * is selected, only that provider's services are shown.
 */
const CloudGroupedCards = ({
  entities,
  onSelectEntity,
}: {
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const hideHeader = useContext(HideCategoryHeaderContext);

  const [providerFilter, setProviderFilter] = useState<string>(CLOUD_PROVIDER_FILTER_ALL);
  const [isOpen, setIsOpen] = useState(true);

  const visibleEntities = useMemo(
    () => filterEntitiesByProvider(entities, providerFilter),
    [entities, providerFilter]
  );

  const providerGroups = useMemo(
    () =>
      CLOUD_PROVIDERS.map((provider) => ({
        provider,
        rows: visibleEntities.filter((entity) => entity.provider === provider.id),
      })).filter((group) => group.rows.length > 0),
    [visibleEntities]
  );

  const nestedContentClass = css`
    margin-left: ${euiTheme.size.xl};
    padding-left: ${euiTheme.size.l};
  `;

  // Flatten all provider groups into a single ordered list of service rows.
  const allServiceRows = useMemo(() => {
    const result: Array<{ label: string; entityType: string; rows: Entity[] }> = [];
    for (const group of providerGroups) {
      for (const service of group.provider.services) {
        const serviceEntities = group.rows.filter((entity) => entity.type === service.entityType);
        if (serviceEntities.length > 0) {
          result.push({
            label: service.label,
            entityType: service.entityType,
            rows: serviceEntities,
          });
        }
      }
    }
    return result;
  }, [providerGroups]);

  // On a category-scoped page, render each service type in its own panel
  // (matches the Kubernetes sub-type layout). When showing all providers,
  // add light provider sub-headers so users can tell which services
  // belong to which provider at a glance.
  if (hideHeader) {
    return (
      <>
        {providerGroups.map((group, index) => {
          const services = group.provider.services.filter((service) =>
            group.rows.some((entity) => entity.type === service.entityType)
          );
          if (services.length === 0) return null;
          return (
            <React.Fragment key={group.provider.id}>
              {providerFilter === CLOUD_PROVIDER_FILTER_ALL ? (
                <>
                  {index > 0 ? <EuiSpacer size="s" /> : null}
                  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiIcon type={group.provider.icon} size="m" />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiText size="xs" color="subdued">
                        <strong>{group.provider.label}</strong>
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  <EuiSpacer size="s" />
                </>
              ) : null}
              {services.map((service) => {
                const serviceRows = group.rows.filter(
                  (entity) => entity.type === service.entityType
                );
                return (
                  <HexPanel key={service.entityType}>
                    <SubTypeRow
                      bucketKey={bucketKeyFor('cloud', service.entityType)}
                      label={service.label}
                      icon={group.provider.icon}
                      entities={serviceRows}
                      onSelectEntity={onSelectEntity}
                    />
                  </HexPanel>
                );
              })}
            </React.Fragment>
          );
        })}
      </>
    );
  }

  return (
    <EuiFlexItem grow={false}>
      <HexPanel>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiButtonIcon
              iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
              onClick={() => setIsOpen((v) => !v)}
              aria-label={isOpen ? 'Collapse group' : 'Expand group'}
              size="xs"
              color="text"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <CategoryHeader
              category="cloud"
              total={visibleEntities.length}
              entities={visibleEntities}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        {isOpen && (
          <>
            <EuiSpacer size="m" />
            <div className={nestedContentClass}>
              {providerGroups.map((group, index) => (
                <React.Fragment key={group.provider.id}>
                  {index > 0 && providerFilter === CLOUD_PROVIDER_FILTER_ALL ? (
                    <>
                      <EuiSpacer size="m" />
                      <EuiHorizontalRule margin="none" />
                      <EuiSpacer size="m" />
                    </>
                  ) : index > 0 ? (
                    <div style={{ padding: `${euiTheme.size.m} 0` }} />
                  ) : null}
                  {providerFilter === CLOUD_PROVIDER_FILTER_ALL ? (
                    <>
                      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                        <EuiFlexItem grow={false}>
                          <EuiIcon type={group.provider.icon} size="m" />
                        </EuiFlexItem>
                        <EuiFlexItem grow={false}>
                          <EuiText size="xs" color="subdued">
                            <strong>{group.provider.label}</strong>
                          </EuiText>
                        </EuiFlexItem>
                      </EuiFlexGroup>
                      <EuiSpacer size="s" />
                    </>
                  ) : null}
                  {group.provider.services
                    .filter((service) =>
                      group.rows.some((entity) => entity.type === service.entityType)
                    )
                    .map((service, serviceIndex) => {
                      const serviceRows = group.rows.filter(
                        (entity) => entity.type === service.entityType
                      );
                      return (
                        <React.Fragment key={service.entityType}>
                          {serviceIndex > 0 ? <EuiSpacer size="m" /> : null}
                          <SubTypeRow
                            bucketKey={bucketKeyFor('cloud', service.entityType)}
                            label={service.label}
                            icon={group.provider.icon}
                            entities={serviceRows}
                            onSelectEntity={onSelectEntity}
                          />
                        </React.Fragment>
                      );
                    })}
                </React.Fragment>
              ))}
            </div>
          </>
        )}
      </HexPanel>
    </EuiFlexItem>
  );
};

// ---------------------------------------------------------------------------
// Non-Kubernetes category card
// ---------------------------------------------------------------------------

const CategoryCard = ({
  category,
  entities,
  onSelectEntity,
}: {
  category: EntityCategoryId;
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
}) => {
  if (category === 'kubernetes') {
    return <KubernetesCard entities={entities} onSelectEntity={onSelectEntity} />;
  }
  if (entities.length === 0) {
    return null;
  }
  // Detect "multi-type" via a tiny set scan instead of going through
  // `groupEntitiesByType` so we don't pay the sort cost just to
  // decide which card to render. Short-circuits on the second
  // distinct type — no allocations beyond the set itself.
  const distinctTypes = new Set<string>();
  for (const entity of entities) {
    distinctTypes.add(entity.type);
    if (distinctTypes.size > 1) break;
  }
  if (distinctTypes.size > 1) {
    return (
      <MultiTypeCategoryCard
        category={category}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    );
  }
  // Cloud is a container of services; when a page is scoped to a single
  // service (EC2 / Lambda / S3 / …) all rows share one `.type`, so key the
  // card on that type instead of the generic `cloud` bucket. This restores
  // the service label in the header *and* the service-specific metric catalog
  // (CLOUD_AWS_EC2_METRICS, …) — matching what a sub-type row would show in
  // the unscoped multi-service view.
  const single = entities[0];
  if (category === 'cloud' && single.subType) {
    return (
      <CategoryCardInner
        bucketKey={bucketKeyFor(category, single.type)}
        category={category}
        entities={entities}
        onSelectEntity={onSelectEntity}
        labelOverride={single.type}
      />
    );
  }
  const bucketKey = bucketKeyFor(category);
  return (
    <CategoryCardInner
      bucketKey={bucketKey}
      category={category}
      entities={entities}
      onSelectEntity={onSelectEntity}
    />
  );
};

interface CategoryCardInnerProps {
  readonly bucketKey: BucketKey;
  readonly category: EntityCategoryId;
  readonly entities: readonly Entity[];
  readonly onSelectEntity: (entityName: string) => void;
  /** Header/label override for single sub-type scoping (e.g. Cloud → EC2). */
  readonly labelOverride?: string;
}

/**
 * Inner card so the per-bucket selection hook is mounted in its own
 * component tree — keeps the hook call site cleanly scoped to the
 * bucket key (no conditional hook calls).
 */
const CategoryCardInner = ({
  bucketKey,
  category,
  entities,
  onSelectEntity,
  labelOverride,
}: CategoryCardInnerProps) => {
  const paletteEnabled = useContext(PaletteColoringEnabledContext);
  const hideHeader = useContext(HideCategoryHeaderContext);
  const [isOpen, setIsOpen] = useState(true);
  const { selection, setSelection } = useBucketMetricSelection(bucketKey);
  const [customMetricsVersion, setCustomMetricsVersion] = useState(0);
  const bumpCustomMetrics = useCallback(() => setCustomMetricsVersion((v) => v + 1), []);
  const metrics = getBucketMetrics(bucketKey, customMetricsVersion);
  const metric = findMetric(bucketKey, selection.metricId) ?? metrics[0];
  const categoryLabel = labelOverride ?? getCategoryDescriptor(category)?.label ?? category;

  // Inline Color-by change (ElasticOn): apply immediately and clear
  // stale step rules that belonged to the previous metric.
  const handleInlineMetricChange = useCallback(
    (nextMetricId: string) => {
      const current = selection.coloring;
      const newColoring =
        current.rules && current.rulesMetricId !== nextMetricId
          ? { ...current, rules: undefined, rulesVersion: undefined, rulesMetricId: undefined }
          : current;
      setSelection({ ...selection, metricId: nextMetricId, coloring: newColoring });
    },
    [selection, setSelection]
  );
  const { coloring } = selection;
  // Steps no longer needs persisted rules to be active — unedited buckets
  // derive defaults from the metric (see `effectiveStepRules`).
  const paletteActive = paletteEnabled && coloring.mode === 'palette' && metric.kind === 'numeric';
  const paletteRange = useMemo(
    () =>
      paletteActive && coloring.type === 'gradient'
        ? computePaletteRange(entities, metric, selection.statId, coloring)
        : null,
    [paletteActive, coloring, entities, metric, selection.statId]
  );
  // Unedited Steps must render as Automatic (same tones, legend, sort).
  // Only Gradient or user-saved step rules take over the grid.
  const coloringForRender =
    paletteActive && (coloring.type === 'gradient' || hasCustomStepRules(coloring, metric.id))
      ? coloring
      : null;

  // On a category-scoped page, show the entity *type* instead of the
  // category in the header row (e.g. "Postgres 3" instead of "Databases 3").
  const typeLabel = hideHeader ? (entities[0]?.type ?? categoryLabel) : undefined;
  const typeLogo = entityTypeLogo(typeLabel);

  const headerRow = (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        <EuiButtonIcon
          iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
          onClick={() => setIsOpen((v) => !v)}
          aria-label={isOpen ? 'Collapse group' : 'Expand group'}
          size="xs"
          color="text"
        />
      </EuiFlexItem>
      {hideHeader ? (
        <>
          {typeLogo ? (
            <EuiFlexItem grow={false}>
              <EuiIcon type={typeLogo} size="m" aria-hidden />
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            <EuiTitle size="xxs">
              <h5>{typeLabel}</h5>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{entities.length}</EuiBadge>
          </EuiFlexItem>
          <AlertCountBadge entities={entities} />
        </>
      ) : (
        <EuiFlexItem grow={false}>
          <CategoryHeader
            category={category}
            total={entities.length}
            label={labelOverride}
            entities={entities}
          />
        </EuiFlexItem>
      )}
      {!isOpen ? (
        <CollapsedColorGauge
          entities={entities}
          metric={metric}
          statId={effectiveStatForMetric(metric, selection.statId)}
          coloring={coloringForRender}
          paletteRange={paletteRange}
        />
      ) : null}
      <EuiFlexItem />
      <EuiFlexItem grow={false}>
        <BucketMetricControls
          bucketKey={bucketKey}
          label={categoryLabel}
          metric={metric}
          metrics={metrics}
          statId={selection.statId}
          coloring={selection.coloring}
          enablePaletteColoring={paletteEnabled}
          onApply={setSelection}
          onMetricChange={handleInlineMetricChange}
          onCustomMetricsChange={bumpCustomMetrics}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  const legendAndTiles = (
    <>
      <BucketMetricLegend
        metric={metric}
        coloring={coloringForRender}
        paletteRange={paletteRange}
        entities={entities}
        statId={selection.statId}
      />
      <EuiSpacer size="s" />
      <BucketTileRow
        entities={entities}
        metric={metric}
        statId={selection.statId}
        onSelectEntity={onSelectEntity}
        bucketKey={bucketKey}
        coloring={coloringForRender}
        paletteRange={paletteRange}
        sortReverse={selection.coloring.sortReverse}
      />
    </>
  );

  if (hideHeader) {
    return (
      <HexPanel data-test-subj={`entityCentricLabBucket-${bucketKey}`}>
        {headerRow}
        {isOpen && (
          <>
            <EuiSpacer size="xs" />
            {legendAndTiles}
          </>
        )}
      </HexPanel>
    );
  }

  return (
    <HexPanel data-test-subj={`entityCentricLabBucket-${bucketKey}`}>
      {headerRow}
      {isOpen && (
        <>
          <EuiSpacer size="xs" />
          {legendAndTiles}
        </>
      )}
    </HexPanel>
  );
};

// ---------------------------------------------------------------------------
// Custom "Group by" layout (ElasticOn)
// ---------------------------------------------------------------------------

/**
 * A generic health-coloured tile row for one bucket of a custom grouping.
 * Custom buckets can mix entity types (e.g. "group by Environment"), so there's
 * no single metric catalog to color by — tiles fall back to Entity health,
 * which is meaningful for every entity.
 */
const CustomGroupTiles = ({
  entities,
  onSelectEntity,
}: {
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
}) => {
  const fallbackMetric = useMemo(() => {
    try {
      const raw =
        typeof window !== 'undefined' ? window.localStorage.getItem('elasticOn_v_phase') : null;
      const phase = raw ?? 'phase1';
      if (phase === 'phase1') return ENTITY_ALERTS_METRIC;
    } catch {
      /* ignore */
    }
    return ENTITY_HEALTH_METRIC;
  }, []);

  return (
    <BucketTileRow
      entities={entities}
      metric={fallbackMetric}
      statId="last"
      onSelectEntity={onSelectEntity}
    />
  );
};

/** Section header for a custom-grouping bucket. Type labels pick up their logo (EC2, S3, Lambda, …). */
const GroupBucketHeader = ({
  label,
  total,
  size = 'xs',
  entities,
}: {
  label: string;
  total: number;
  /** EuiTitle size — `xs` for parent groups, `xxs` for children. */
  size?: 'xs' | 'xxs';
  /** Entities in this group, used to compute alert count. */
  entities?: readonly Entity[];
}) => {
  const logo = entityTypeLogo(label);
  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      {logo ? (
        <EuiFlexItem grow={false}>
          <EuiIcon type={logo} size="m" aria-hidden />
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem grow={false}>
        <EuiTitle size={size}>
          <h4>{label}</h4>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow">{total.toLocaleString()}</EuiBadge>
      </EuiFlexItem>
      {entities ? <AlertCountBadge entities={entities} /> : null}
    </EuiFlexGroup>
  );
};

/**
 * Derive the bucket key for a set of entities so custom-grouping buckets
 * can re-use the per-type metric catalog (Color by, legend, palette).
 *
 * 1. If all entities share the same category and type → that type's key.
 * 2. If they share a category and every type uses the same metric catalog
 *    (Hosts, Functions, Storage) → the category key when it lists that
 *    catalog, otherwise one member type. Color by then offers those metrics.
 * 3. If the types do not share a catalog (Kubernetes, mixed Cloud) → the
 *    category key, which does not inherit one subtype's metrics.
 * 4. If entities span multiple categories → `undefined` (health / alerts only).
 */
const inferBucketKey = (entities: readonly Entity[]): BucketKey | undefined => {
  if (entities.length === 0) return undefined;
  const category = entities[0].category;
  const typeKeys = new Set<BucketKey>();
  for (const entity of entities) {
    if (entity.category !== category) return undefined;
    const subType =
      entity.category === 'kubernetes' ? (entity.subType ?? entity.type) : entity.type;
    typeKeys.add(bucketKeyFor(category, subType));
  }
  const sorted = [...typeKeys].sort();
  if (sorted.length <= 1) return sorted[0];
  const signature = builtInMetricSignature(sorted[0]);
  const shared =
    signature.length > 0 && sorted.every((key) => builtInMetricSignature(key) === signature);
  if (!shared) return category as BucketKey;
  return builtInMetricSignature(category) === signature ? (category as BucketKey) : sorted[0];
};

const phaseFallbackMetric = (): MetricDescriptor => {
  try {
    const raw =
      typeof window !== 'undefined' ? window.localStorage.getItem('elasticOn_v_phase') : null;
    if ((raw ?? 'phase1') === 'phase1') return ENTITY_ALERTS_METRIC;
  } catch {
    /* ignore */
  }
  return ENTITY_HEALTH_METRIC;
};

/**
 * Collapsed color-by bar for one group, using the same Color by selection
 * the hex map stores for that entity type.
 */
const BucketCollapsedColorGauge = ({
  bucketKey,
  entities,
  refreshTick,
  paletteEnabled,
}: {
  readonly bucketKey: BucketKey;
  readonly entities: readonly Entity[];
  readonly refreshTick?: number;
  readonly paletteEnabled: boolean;
}) => {
  const { selection } = useBucketMetricSelection(bucketKey);
  const metric =
    findMetric(bucketKey, selection.metricId) ??
    getBucketMetrics(bucketKey)[0] ??
    ENTITY_ALERTS_METRIC;
  const { coloring } = selection;
  const paletteActive = paletteEnabled && coloring.mode === 'palette' && metric.kind === 'numeric';
  const paletteRange = useMemo(
    () =>
      paletteActive && coloring.type === 'gradient'
        ? computePaletteRange(entities, metric, selection.statId, coloring)
        : null,
    [paletteActive, coloring, entities, metric, selection.statId]
  );
  const coloringForRender =
    paletteActive && (coloring.type === 'gradient' || hasCustomStepRules(coloring, metric.id))
      ? coloring
      : null;
  return (
    <CollapsedColorGauge
      entities={entities}
      metric={metric}
      statId={effectiveStatForMetric(metric, selection.statId)}
      coloring={coloringForRender}
      paletteRange={paletteRange}
      refreshTick={refreshTick}
    />
  );
};

/** Color-by bar for a collapsed table or hex group. */
export const InventoryCollapsedColorGauge = ({
  entities,
  refreshTick,
  paletteEnabled = false,
}: {
  readonly entities: readonly Entity[];
  readonly refreshTick?: number;
  readonly paletteEnabled?: boolean;
}) => {
  const bucketKey = useMemo(() => inferBucketKey(entities), [entities]);
  const fallbackMetric = useMemo(() => phaseFallbackMetric(), []);
  if (!bucketKey) {
    return (
      <CollapsedColorGauge
        entities={entities}
        metric={fallbackMetric}
        statId="last"
        refreshTick={refreshTick}
      />
    );
  }
  return (
    <BucketCollapsedColorGauge
      bucketKey={bucketKey}
      entities={entities}
      refreshTick={refreshTick}
      paletteEnabled={paletteEnabled}
    />
  );
};

/**
 * Wrapper for custom-group buckets: when the bucket maps to a single
 * entity type, renders full metric controls + legend + colored tiles;
 * otherwise falls back to Health-only tiles.
 */
const CustomGroupBucketContent = ({
  entities,
  label,
  onSelectEntity,
  isTopLevel = false,
  hideHeader = false,
  leading,
  bodyHidden = false,
}: {
  entities: readonly Entity[];
  label: string;
  onSelectEntity: (entityName: string) => void;
  /** When true, use parent-level font size (xs) matching CategoryHeader. */
  isTopLevel?: boolean;
  /** When true, skip rendering the header (caller renders it separately). */
  hideHeader?: boolean;
  /** Collapse chevron, rendered on the same row as the title and controls. */
  leading?: React.ReactNode;
  /** Hide the legend and tiles while the group stays collapsed. */
  bodyHidden?: boolean;
}) => {
  const key = useMemo(() => inferBucketKey(entities), [entities]);

  // Fallback metric for mixed-category buckets — must match the metric
  // used by `CustomGroupTiles` so the legend explains the actual colors.
  const fallbackMetric = useMemo(() => {
    try {
      const raw =
        typeof window !== 'undefined' ? window.localStorage.getItem('elasticOn_v_phase') : null;
      const phase = raw ?? 'phase1';
      if (phase === 'phase1') return ENTITY_ALERTS_METRIC;
    } catch {
      /* ignore */
    }
    return ENTITY_HEALTH_METRIC;
  }, []);

  if (!key) {
    const header = hideHeader ? null : (
      <GroupBucketHeader
        label={label}
        total={entities.length}
        size={isTopLevel ? 'xs' : 'xxs'}
        entities={entities}
      />
    );
    return (
      <>
        {leading || header ? (
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            {leading ? <EuiFlexItem grow={false}>{leading}</EuiFlexItem> : null}
            {header ? <EuiFlexItem grow={false}>{header}</EuiFlexItem> : null}
            {bodyHidden ? (
              <CollapsedColorGauge entities={entities} metric={fallbackMetric} statId="last" />
            ) : null}
          </EuiFlexGroup>
        ) : null}
        {!bodyHidden && (
          <>
            {header ? <EuiSpacer size="xs" /> : null}
            <BucketMetricLegend metric={fallbackMetric} entities={entities} />
            <EuiSpacer size="s" />
            <CustomGroupTiles entities={entities} onSelectEntity={onSelectEntity} />
          </>
        )}
      </>
    );
  }

  return (
    <CustomGroupBucketWithControls
      bucketKey={key}
      label={label}
      entities={entities}
      onSelectEntity={onSelectEntity}
      isTopLevel={isTopLevel}
      hideHeader={hideHeader}
      leading={leading}
      bodyHidden={bodyHidden}
    />
  );
};

/**
 * Custom-group bucket that maps to a single entity type — renders the
 * header with metric controls + legend + per-metric colored tiles.
 */
const CustomGroupBucketWithControls = ({
  bucketKey,
  label,
  entities,
  onSelectEntity,
  isTopLevel = false,
  hideHeader = false,
  leading,
  bodyHidden = false,
}: {
  bucketKey: BucketKey;
  label: string;
  entities: readonly Entity[];
  onSelectEntity: (entityName: string) => void;
  isTopLevel?: boolean;
  hideHeader?: boolean;
  leading?: React.ReactNode;
  bodyHidden?: boolean;
}) => {
  const paletteEnabled = useContext(PaletteColoringEnabledContext);
  const { selection, setSelection } = useBucketMetricSelection(bucketKey);
  const [customMetricsVersion, setCustomMetricsVersion] = useState(0);
  const bumpCustomMetrics = useCallback(() => setCustomMetricsVersion((v) => v + 1), []);
  const metrics = getBucketMetrics(bucketKey, customMetricsVersion);
  const metric = findMetric(bucketKey, selection.metricId) ?? metrics[0];
  const { coloring } = selection;

  const handleInlineMetricChange = useCallback(
    (nextMetricId: string) => {
      const current = selection.coloring;
      const newColoring =
        current.rules && current.rulesMetricId !== nextMetricId
          ? { ...current, rules: undefined, rulesVersion: undefined, rulesMetricId: undefined }
          : current;
      setSelection({ ...selection, metricId: nextMetricId, coloring: newColoring });
    },
    [selection, setSelection]
  );

  const paletteActive = paletteEnabled && coloring.mode === 'palette' && metric.kind === 'numeric';
  const paletteRange = useMemo(
    () =>
      paletteActive && coloring.type === 'gradient'
        ? computePaletteRange(entities, metric, selection.statId, coloring)
        : null,
    [paletteActive, coloring, entities, metric, selection.statId]
  );
  const coloringForRender =
    paletteActive && (coloring.type === 'gradient' || hasCustomStepRules(coloring, metric.id))
      ? coloring
      : null;
  const effectiveStat = effectiveStatForMetric(metric, selection.statId);
  const sortReverse = coloring.sortReverse ?? false;

  return (
    <>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        {leading ? <EuiFlexItem grow={false}>{leading}</EuiFlexItem> : null}
        {!hideHeader && (
          <EuiFlexItem grow={false}>
            {leading ? (
              <GroupBucketHeader
                label={label}
                total={entities.length}
                size={isTopLevel ? 'xs' : 'xxs'}
                entities={entities}
              />
            ) : (
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiTitle size={isTopLevel ? 'xs' : 'xxs'}>
                    <h4>{label}</h4>
                  </EuiTitle>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{entities.length.toLocaleString()}</EuiBadge>
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
          </EuiFlexItem>
        )}
        {bodyHidden ? (
          <CollapsedColorGauge
            entities={entities}
            metric={metric}
            statId={effectiveStat}
            coloring={coloringForRender}
            paletteRange={paletteRange}
          />
        ) : null}
        <EuiFlexItem />
        <EuiFlexItem grow={false}>
          <BucketMetricControls
            bucketKey={bucketKey}
            label={label}
            metric={metric}
            metrics={metrics}
            statId={selection.statId}
            coloring={selection.coloring}
            enablePaletteColoring={paletteEnabled}
            onApply={setSelection}
            onMetricChange={handleInlineMetricChange}
            onCustomMetricsChange={bumpCustomMetrics}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {!bodyHidden && (
        <>
          <EuiSpacer size="xs" />
          <BucketMetricLegend
            metric={metric}
            coloring={coloringForRender}
            paletteRange={paletteRange}
            entities={entities}
            statId={effectiveStat}
          />
          <EuiSpacer size="xs" />
          <BucketTileRow
            entities={entities}
            metric={metric}
            statId={effectiveStat}
            coloring={coloringForRender}
            paletteRange={paletteRange}
            sortReverse={sortReverse}
            onSelectEntity={onSelectEntity}
            bucketKey={bucketKey}
          />
        </>
      )}
    </>
  );
};

/**
 * One card per level-1 bucket of a custom grouping. When a second grouping
 * field is active the card shows a sub-row per level-2 bucket; otherwise the
 * bucket's tiles span the card directly. When the bucket maps to a single
 * entity type, metric controls (Color by, legend) are surfaced.
 */
/** Renders level-2 children, possibly with level-3 grandchildren. */
const CustomGroupLevel2 = ({
  child,
  onSelectEntity,
}: {
  child: EntityGroupNode;
  onSelectEntity: (entityName: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const grandchildClass = css`
    margin-left: ${euiTheme.size.l};
    padding-left: ${euiTheme.size.m};
  `;
  const grandchildDividerClass = nestedHexRuleClass(
    euiTheme,
    `${euiTheme.size.l} + ${euiTheme.size.m}`,
    euiTheme.size.s
  );

  if (child.children.length > 0) {
    return (
      <>
        <GroupBucketHeader
          label={child.label}
          total={child.entities.length}
          size="xxs"
          entities={child.entities}
        />
        <EuiSpacer size="s" />
        <div className={grandchildClass}>
          {child.children.map((grandchild, gcIndex) => (
            <div
              key={grandchild.key}
              className={gcIndex === 0 ? undefined : grandchildDividerClass}
            >
              <CustomGroupBucketContent
                entities={grandchild.entities}
                label={grandchild.label}
                onSelectEntity={onSelectEntity}
              />
            </div>
          ))}
        </div>
      </>
    );
  }
  return (
    <CustomGroupBucketContent
      entities={child.entities}
      label={child.label}
      onSelectEntity={onSelectEntity}
    />
  );
};

const CustomGroupCard = ({
  node,
  hasSubLevel,
  onSelectEntity,
}: {
  node: EntityGroupNode;
  hasSubLevel: boolean;
  onSelectEntity: (entityName: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(true);
  const nestedChildClass = css`
    margin-left: ${euiTheme.size.xl};
    padding-left: ${euiTheme.size.l};
  `;
  const childDividerClass = nestedHexRuleClass(
    euiTheme,
    `${euiTheme.size.xl} + ${euiTheme.size.l}`,
    euiTheme.size.m
  );

  return (
    <HexPanel>
      {hasSubLevel && node.children.length > 0 ? (
        <>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonIcon
                iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
                onClick={() => setIsOpen((v) => !v)}
                aria-label={isOpen ? 'Collapse group' : 'Expand group'}
                size="xs"
                color="text"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <GroupBucketHeader
                label={node.label}
                total={node.entities.length}
                entities={node.entities}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          {isOpen && (
            <>
              <EuiSpacer size="m" />
              <div className={nestedChildClass}>
                {node.children.map((child, index) => (
                  <div key={child.key} className={index === 0 ? undefined : childDividerClass}>
                    <CustomGroupLevel2 child={child} onSelectEntity={onSelectEntity} />
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <CollapsibleBucketContent
          entities={node.entities}
          label={node.label}
          onSelectEntity={onSelectEntity}
          isTopLevel
        />
      )}
    </HexPanel>
  );
};

/** Wraps CustomGroupBucketContent with a collapse toggle. */
const CollapsibleBucketContent = ({
  entities,
  label,
  onSelectEntity,
  isTopLevel = false,
}: {
  entities: readonly Entity[];
  label: string;
  onSelectEntity: (entityName: string) => void;
  isTopLevel?: boolean;
}) => {
  const [isOpen, setIsOpen] = useState(true);

  return (
    <CustomGroupBucketContent
      entities={entities}
      label={label}
      onSelectEntity={onSelectEntity}
      isTopLevel={isTopLevel}
      bodyHidden={!isOpen}
      leading={
        <EuiButtonIcon
          iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
          onClick={() => setIsOpen((v) => !v)}
          aria-label={isOpen ? 'Collapse group' : 'Expand group'}
          size="xs"
          color="text"
        />
      }
    />
  );
};

// ---------------------------------------------------------------------------
// Public entry
// ---------------------------------------------------------------------------

export const GroupedGridView = ({
  entities,
  onSelectEntity,
  selectedEntityName = null,
  groupCloudByProvider = false,
  enablePaletteColoring = false,
  refreshTick = 0,
  customGroupBy,
  hideCategoryHeader = false,
  colorByTourStep,
  density = DEFAULT_LIST_DENSITY,
  onHexTileFilterFor,
  onHexTileRelatedFilter,
  k8sRelatedInventory = [],
}: Props) => {
  const tourClaimedRef = useRef(false);
  const [openColorByKey, setOpenColorByKey] = useState<BucketKey | null>(null);
  const colorByPopoverOpen = useMemo(
    () => ({ openBucketKey: openColorByKey, setOpenBucketKey: setOpenColorByKey }),
    [openColorByKey]
  );
  // Reset the claim flag when the tour step changes so it re-anchors
  // to the first Color By on each render cycle.
  useEffect(() => {
    tourClaimedRef.current = false;
  }, [colorByTourStep?.isOpen]);
  // Subscribe to chaos-mode flips so PayFlow storyline tiles can
  // swap colour the moment the user rolls back. `getEffectiveEntityHealth`
  // is a no-op for everything outside the storyline, so the rest of
  // the grid still honours dataset-defined health.
  const chaosOn = useChaosModeEnabled();
  // Tile colours read the Color palette variant during render.
  useVariation('colorPalette');
  const effectiveEntities = useMemo<Entity[]>(() => {
    const withHealth = entities.map((entity) => {
      const effective = getEffectiveEntityHealth(entity.name, entity.health, chaosOn);
      return effective === entity.health ? entity : { ...entity, health: effective };
    });
    if (!enablePaletteColoring) return withHealth;
    return withHealth.filter((entity) => !isCategoryHiddenInElasticOn(entity.category));
  }, [entities, chaosOn, enablePaletteColoring]);

  // `customGroupBy === undefined` keeps the built-in Category → Type layout;
  // an empty array means "no grouping" (a single flat "All entities" block);
  // 1–2 fields drive the generic grouping.
  const useCustomGrouping = customGroupBy !== undefined;
  const isFlatGrouping = customGroupBy?.length === 0;

  const customGroups = useMemo(() => {
    if (!useCustomGrouping) return [];
    if (isFlatGrouping) {
      return effectiveEntities.length === 0
        ? []
        : [
            {
              key: 'all',
              label: UNGROUPED_LABEL,
              entities: [...effectiveEntities],
              children: [] as EntityGroupNode[],
            },
          ];
    }
    return groupEntities(effectiveEntities, customGroupBy ?? []);
  }, [useCustomGrouping, isFlatGrouping, effectiveEntities, customGroupBy]);
  const hasCustomSubLevel = (customGroupBy?.length ?? 0) > 1;

  const grouped = useMemo(() => {
    const buckets = new Map<EntityCategoryId, Entity[]>();
    for (const entity of effectiveEntities) {
      const list = buckets.get(entity.category) ?? [];
      list.push(entity);
      buckets.set(entity.category, list);
    }
    // ElasticOn (`enablePaletteColoring`) hides infra-parked categories
    // such as APM Services so they cannot reappear as a hex-map row.
    return categoriesIncludingAws(
      getVisibleEntityCategories(enablePaletteColoring),
      effectiveEntities
    )
      .map((descriptor) => ({
        category: descriptor.id,
        rows: buckets.get(descriptor.id) ?? [],
      }))
      .filter((section) => section.rows.length > 0);
  }, [effectiveEntities, enablePaletteColoring]);

  const isEmpty = useCustomGrouping ? customGroups.length === 0 : grouped.length === 0;

  if (isEmpty) {
    return (
      <EuiEmptyPrompt
        iconType="filter"
        title={
          <h2>
            {i18n.translate('xpack.streams.entityCentricLab.entities.grid.empty.title', {
              defaultMessage: 'No {things} match your filters',
              values: { things: labThings(enablePaletteColoring) },
            })}
          </h2>
        }
        body={
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate('xpack.streams.entityCentricLab.entities.grid.empty.body', {
                defaultMessage: 'Try removing one or more filters to see {things}.',
                values: { things: labThings(enablePaletteColoring) },
              })}
            </p>
          </EuiText>
        }
      />
    );
  }

  return (
    <SelectedEntityContext.Provider value={selectedEntityName}>
      <HexTileFilterForContext.Provider value={onHexTileFilterFor}>
        <HexTileOpenEntityContext.Provider value={onSelectEntity}>
          <HexTileRelatedInventoryContext.Provider value={k8sRelatedInventory}>
            <HexTileRelatedFilterContext.Provider value={onHexTileRelatedFilter}>
              <PaletteColoringEnabledContext.Provider value={enablePaletteColoring}>
                <HideCategoryHeaderContext.Provider value={hideCategoryHeader}>
                  <RefreshTickContext.Provider value={refreshTick}>
                    <InventoryDensityContext.Provider value={density}>
                      <ColorByTourContext.Provider value={colorByTourStep}>
                        <ColorByTourClaimedContext.Provider value={tourClaimedRef}>
                          <ColorByPopoverOpenContext.Provider value={colorByPopoverOpen}>
                            <EuiFlexGroup direction="column" gutterSize="s">
                              {useCustomGrouping
                                ? customGroups.map((node) => (
                                    <EuiFlexItem key={node.key} grow={false}>
                                      <CustomGroupCard
                                        node={node}
                                        hasSubLevel={hasCustomSubLevel}
                                        onSelectEntity={onSelectEntity}
                                      />
                                    </EuiFlexItem>
                                  ))
                                : grouped.map((section) =>
                                    section.category === 'cloud' && groupCloudByProvider ? (
                                      <CloudGroupedCards
                                        key={section.category}
                                        entities={section.rows}
                                        onSelectEntity={onSelectEntity}
                                      />
                                    ) : (
                                      <EuiFlexItem key={section.category} grow={false}>
                                        <CategoryCard
                                          category={section.category}
                                          entities={section.rows}
                                          onSelectEntity={onSelectEntity}
                                        />
                                      </EuiFlexItem>
                                    )
                                  )}
                            </EuiFlexGroup>
                          </ColorByPopoverOpenContext.Provider>
                        </ColorByTourClaimedContext.Provider>
                      </ColorByTourContext.Provider>
                    </InventoryDensityContext.Provider>
                  </RefreshTickContext.Provider>
                </HideCategoryHeaderContext.Provider>
              </PaletteColoringEnabledContext.Provider>
            </HexTileRelatedFilterContext.Provider>
          </HexTileRelatedInventoryContext.Provider>
        </HexTileOpenEntityContext.Provider>
      </HexTileFilterForContext.Provider>
    </SelectedEntityContext.Provider>
  );
};
