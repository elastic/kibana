/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Registry of prototype variation dimensions.
 *
 * Each dimension is an independent axis the prototype can be switched along
 * (data profile, UI alternative, …). Dimensions are declared here once and
 * consumed by the {@link VariationProvider} (URL persistence) and the
 * {@link VariationSwitcher} popover (UI controls).
 */

export interface VariationOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

export interface VariationDimension {
  /** Short slug used as the URL param key (prefixed with `v_`). */
  readonly id: string;
  /** Human-readable label shown in the switcher popover. */
  readonly label: string;
  readonly options: readonly VariationOption[];
  /** Must match one of the option ids. */
  readonly defaultOption: string;
}

// ---------------------------------------------------------------------------
// Starter dimensions
// ---------------------------------------------------------------------------

export type DataVariation = 'default' | 'full' | 'overflow' | 'empty';

/** Maximum number of entities surfaced in the UI at once. */
export const MAX_VISIBLE_ENTITIES = 10_000;

export const DATA_DIMENSION: VariationDimension = {
  id: 'data',
  label: 'Data profile',
  defaultOption: 'default',
  options: [
    { id: 'default', label: 'Default', description: 'Standard demo dataset' },
    { id: 'full', label: 'Full', description: 'High entity counts across all categories' },
    {
      id: 'overflow',
      label: '10k+',
      description: 'More than 10,000 entities — tests truncation banner',
    },
    {
      id: 'empty',
      label: 'Empty',
      description: 'No data ingested yet — shows empty-state prompts',
    },
  ],
};

export type DetailVariation = 'flyout' | 'largeFlyout' | 'flyoutExpandable' | 'fullPage';

export const DETAIL_DIMENSION: VariationDimension = {
  id: 'detail',
  label: 'Detail view',
  defaultOption: 'flyoutExpandable',
  options: [
    { id: 'flyout', label: 'Flyout', description: 'Side flyout (current, size M)' },
    { id: 'largeFlyout', label: 'Large flyout', description: 'Wider flyout (size L)' },
    {
      id: 'flyoutExpandable',
      label: 'Expandable flyout',
      description: 'Flyout with an open-as-page button',
    },
    { id: 'fullPage', label: 'Full page', description: 'Dedicated detail page' },
  ],
};

export type PhaseVariation = 'phase1' | 'phase3';

/** Data profile default for ElasticOn (Phase 1 uses the standard demo dataset). */
export const getDataProfileDefaultForPhase = (_phase: PhaseVariation): DataVariation => 'default';

export const PHASE_DIMENSION: VariationDimension = {
  id: 'phase',
  label: 'Phase',
  defaultOption: 'phase1',
  options: [
    {
      id: 'phase1',
      label: 'Phase 1',
      description: 'Alerts-first — no health concept, alert count badges',
    },
    {
      id: 'phase3',
      label: 'Phase 3',
      description: 'Current — health + alerts side by side',
    },
  ],
};

/**
 * Who can switch the infrastructure experience, and what that switch changes.
 * Anyone is the default. Space (admin) stays available in the variant selector.
 */
export type ExperienceSwitchVariation = 'space' | 'personal';

export const EXPERIENCE_SWITCH_DIMENSION: VariationDimension = {
  id: 'experienceSwitch',
  label: 'Experience switch',
  defaultOption: 'personal',
  options: [
    {
      id: 'personal',
      label: 'Anyone',
      description:
        'Anyone can switch from the three dots menu. The choice is theirs. No Advanced Settings.',
    },
    {
      id: 'space',
      label: 'Space (admin)',
      description:
        'An admin switches this space. Everyone in the space sees it. Advanced Settings keeps the setting.',
    },
  ],
};

export type ScenarioVariation =
  | 'default'
  | 'transition'
  | 'banner-admin'
  | 'banner-user'
  | 'mvp'
  | 'ga'
  | 'deprecated';

export const SCENARIO_DIMENSION: VariationDimension = {
  id: 'scenario',
  label: 'Scenario',
  defaultOption: 'default',
  options: [
    { id: 'default', label: 'Default', description: 'Normal experience — no onboarding flow' },
    {
      id: 'transition',
      label: 'Case 1 — Admin (initiator)',
      description: 'Old experience → modal → new experience with feature tour',
    },
    {
      id: 'banner-admin',
      label: 'Case 2 — Admin (passive)',
      description: 'New experience with banner — another admin enabled it',
    },
    {
      id: 'banner-user',
      label: 'Case 3 — Non-admin',
      description: 'New experience with banner — no revert option',
    },
    {
      id: 'mvp',
      label: 'MVP',
      description: 'Switch modal, then the new experience',
    },
    {
      id: 'ga',
      label: 'GA-ready',
      description: 'Switch modal, then the new experience',
    },
    {
      id: 'deprecated',
      label: 'Deprecated',
      description: 'New experience with a banner and no modal',
    },
  ],
};

export type DashboardStyleVariation = 'embedded' | 'list' | 'listWithPreview';

/** Dashboard style default when no explicit prototype override is stored. */
export const getDashboardStyleDefaultForPhase = (phase: PhaseVariation): DashboardStyleVariation =>
  phase === 'phase1' ? 'listWithPreview' : 'list';

/**
 * Effective default for a variation dimension (may depend on other dimensions).
 */
export const resolveVariationDefaultOption = (
  dimensionId: string,
  selections: Readonly<Record<string, string>>
): string => {
  const dim = VARIATION_DIMENSIONS.find((d) => d.id === dimensionId);
  if (!dim) {
    return '';
  }
  const phase = (selections.phase ?? PHASE_DIMENSION.defaultOption) as PhaseVariation;
  if (dimensionId === 'dashboardStyle') {
    return getDashboardStyleDefaultForPhase(phase);
  }
  if (dimensionId === 'data') {
    return getDataProfileDefaultForPhase(phase);
  }
  return dim.defaultOption;
};

export const DASHBOARD_STYLE_DIMENSION: VariationDimension = {
  id: 'dashboardStyle',
  label: 'Dashboard style',
  defaultOption: 'list',
  options: [
    {
      id: 'embedded',
      label: 'Embedded',
      description: 'Live dashboard panels embedded in the flyout',
    },
    {
      id: 'list',
      label: 'List',
      description: 'Dashboard links with managed + custom sections',
    },
    {
      id: 'listWithPreview',
      label: 'List + Flyout preview',
      description: 'Dashboard list — clicking a name previews it inline in the flyout',
    },
  ],
};

export type DashboardThumbnailsVariation = 'hide' | 'show';

/** Toggle dashboard preview thumbnails in the flyout Dashboards list tab. */
export type FlyoutPresentationVariation = 'overlay' | 'push';

/** EUI flyout `type` — push (default) vs overlay (narrows page content). */
export const FLYOUT_PRESENTATION_DIMENSION: VariationDimension = {
  id: 'flyoutPresentation',
  label: 'Flyout presentation',
  defaultOption: 'push',
  options: [
    {
      id: 'overlay',
      label: 'Overlay',
      description: 'Flyout over the page (non-modal)',
    },
    {
      id: 'push',
      label: 'Push',
      description:
        'Insets the full inventory page (header + list/hex) by the flyout width (default)',
    },
  ],
};

export type NavBadgesVariation = 'off' | 'on';

export type AwsReinventVariation = 'off' | 'on';

/** One AWS entry in the left nav. That page groups by the three AWS types. */
export const AWS_REINVENT_DIMENSION: VariationDimension = {
  id: 'awsReinvent',
  label: 'AWS Re-invent',
  defaultOption: 'off',
  options: [
    {
      id: 'off',
      label: 'Off',
      description: 'AWS resources stay in Hosts, Functions, and Storage',
    },
    {
      id: 'on',
      label: 'On',
      description:
        'One AWS entry in the left nav. That page groups by type: EC2 instances, S3 buckets, Lambda functions',
    },
  ],
};

/** Inventory table type size. Small matches other Kibana data tables (0.75rem). */
export type TableFontSizeVariation = 'small' | 'medium';

export const TABLE_FONT_SIZE_DIMENSION: VariationDimension = {
  id: 'tableFontSize',
  label: 'Font size',
  defaultOption: 'small',
  options: [
    {
      id: 'small',
      label: 'Small',
      description: '12px table type, the same size as other Kibana tables',
    },
    {
      id: 'medium',
      label: 'Medium',
      description: '14px table type',
    },
  ],
};

/** Compact / Normal / Expanded control in the inventory toolbar. */
export type DensityPickerVariation = 'off' | 'on';

export const DENSITY_PICKER_DIMENSION: VariationDimension = {
  id: 'densityPicker',
  label: 'Density picker',
  defaultOption: 'off',
  options: [
    {
      id: 'off',
      label: 'Off',
      description: 'Hide the density picker and use Normal density',
    },
    {
      id: 'on',
      label: 'On',
      description: 'Show Compact, Normal, and Expanded in the inventory toolbar',
    },
  ],
};

/** Hex-map hover card. Charts is the default: a summary, with actions on right-click. */
export type HexTooltipVariation = 'card' | 'charts';

export const HEX_TOOLTIP_DIMENSION: VariationDimension = {
  id: 'hexTooltip',
  label: 'Hex tooltip',
  defaultOption: 'charts',
  options: [
    {
      id: 'charts',
      label: 'Charts',
      description: 'Hover shows the summary. Right-click opens actions.',
    },
    {
      id: 'card',
      label: 'Card',
      description: 'Hover shows the full card. Actions open after a short rest.',
    },
  ],
};

/** Color breakdown bar on a collapsed hex group or table section. */
export type CollapsedGaugeVariation = 'off' | 'on';

export const COLLAPSED_GAUGE_DIMENSION: VariationDimension = {
  id: 'collapsedGauge',
  label: 'Collapsed gauge',
  defaultOption: 'off',
  options: [
    {
      id: 'off',
      label: 'Off',
      description: 'Hide the color bar on collapsed groups',
    },
    {
      id: 'on',
      label: 'On',
      description: 'Show a color breakdown bar when a hex or table group is collapsed',
    },
  ],
};

/** Inventory summary cards above search and filters. */
export type SummaryCardsVariation = 'off' | 'on';

export const SUMMARY_CARDS_DIMENSION: VariationDimension = {
  id: 'summaryCards',
  label: 'Summary cards',
  defaultOption: 'off',
  options: [
    {
      id: 'off',
      label: 'Off',
      description: 'Hide the inventory summary cards',
    },
    {
      id: 'on',
      label: 'On',
      description: 'Show summary cards at the top of Inventory',
    },
  ],
};

/** Where saved views are listed. Save view itself stays in the header. */
export type SavedViewPlacementVariation = 'leftNav' | 'header';

export const SAVED_VIEW_PLACEMENT_DIMENSION: VariationDimension = {
  id: 'savedViewPlacement',
  label: 'Saved views',
  defaultOption: 'header',
  options: [
    {
      id: 'header',
      label: 'Header',
      description: 'View selector in the header. The left nav list is hidden.',
    },
    {
      id: 'leftNav',
      label: 'Left nav',
      description: 'List saved views in the left navigation',
    },
  ],
};

/** Inventory and alert counts on the Observability left-nav links. */
export const NAV_BADGES_DIMENSION: VariationDimension = {
  id: 'navBadges',
  label: 'Left nav badges',
  defaultOption: 'off',
  options: [
    {
      id: 'off',
      label: 'Off',
      description: 'Hide entity and alert counts on the Inventory links',
    },
    {
      id: 'on',
      label: 'On',
      description: 'Show entity totals and active-alert counts in the left navigation',
    },
  ],
};

/** Entity flyout and detail-page Traces tab. Off until the tab is ready to show. */
export type TracesTabVariation = 'off' | 'on';

export const TRACES_TAB_DIMENSION: VariationDimension = {
  id: 'tracesTab',
  label: 'Traces tab',
  defaultOption: 'off',
  options: [
    {
      id: 'off',
      label: 'Off',
      description: 'Hide the Traces tab on the entity flyout and detail page',
    },
    {
      id: 'on',
      label: 'On',
      description: 'Show the Traces tab after Logs',
    },
  ],
};

/** Tab ids hidden for the current phase and the Traces tab variation. */
export const hiddenEntityTabIds = (isPhase1: boolean, showTracesTab: boolean): string[] => [
  ...(isPhase1 ? ['custom', 'relationships', 'profiling'] : []),
  ...(showTracesTab ? [] : ['traces']),
];

export const DASHBOARD_THUMBNAILS_DIMENSION: VariationDimension = {
  id: 'dashboardThumbnails',
  label: 'Dashboard thumbnails',
  defaultOption: 'hide',
  options: [
    {
      id: 'hide',
      label: 'Hidden',
      description: 'Dashboards list without thumbnail previews',
    },
    {
      id: 'show',
      label: 'Shown',
      description: 'Show hover-to-enlarge thumbnail column in the Dashboards list',
    },
  ],
};

/** Hex-map tile colors and the matching Display options ramp. */
export type ColorPaletteVariation = 'muted' | 'accessibility';

export const COLOR_PALETTE_DIMENSION: VariationDimension = {
  id: 'colorPalette',
  label: 'Color palette',
  defaultOption: 'accessibility',
  options: [
    {
      id: 'accessibility',
      label: 'Accessibility',
      description: 'EUI severity colors: green, yellow, orange, and red',
    },
    {
      id: 'muted',
      label: 'Muted',
      description: 'Pale green, yellow, and red on the hex map',
    },
  ],
};

/**
 * True when the Color palette variant is Accessibility.
 * Accessibility is the default, so a missing key counts. Muted is stored explicitly.
 */
export const isAccessibilityColorPalette = (): boolean => {
  try {
    return localStorage.getItem('elasticOn_v_colorPalette') !== 'muted';
  } catch {
    return true;
  }
};

/** All registered dimensions, in display order. */
export const VARIATION_DIMENSIONS: readonly VariationDimension[] = [
  PHASE_DIMENSION,
  EXPERIENCE_SWITCH_DIMENSION,
  SCENARIO_DIMENSION,
  DATA_DIMENSION,
  DETAIL_DIMENSION,
  FLYOUT_PRESENTATION_DIMENSION,
  TRACES_TAB_DIMENSION,
  COLOR_PALETTE_DIMENSION,
  TABLE_FONT_SIZE_DIMENSION,
  NAV_BADGES_DIMENSION,
  SAVED_VIEW_PLACEMENT_DIMENSION,
  SUMMARY_CARDS_DIMENSION,
  COLLAPSED_GAUGE_DIMENSION,
  HEX_TOOLTIP_DIMENSION,
  DENSITY_PICKER_DIMENSION,
  AWS_REINVENT_DIMENSION,
  DASHBOARD_STYLE_DIMENSION,
  DASHBOARD_THUMBNAILS_DIMENSION,
];
