/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardSection } from '@kbn/as-code-dashboard-schema';
import { i18n } from '@kbn/i18n';
import { CORE_WEB_VITAL } from '../../../../common/core_web_vitals';
import { JS_ERRORS_PER_PAGE_LOAD_LABEL, SESSIONS_LABEL } from '../../../labels';
import {
  GRID_CHART_HEIGHT,
  LAYER_SETTINGS,
  buildDashboardSections,
  type LensPanelDefinition,
  type LensPanelGrid,
  type LensSectionDefinition,
} from '../../../utils/lens_dashboard';
import {
  jsErrorsByVersionQuery,
  sessionsByVersionQuery,
  vitalByVersionQuery,
  type VersionsQueryParams,
} from './versions_esql';

const OVERVIEW_TEXT = i18n.translate('xpack.digitalExperience.versionsDashboard.overview.text', {
  defaultMessage:
    'A version is a release of the application, as its `service.version`. The first time a version shows up marks its release, so a version that takes over from another is a rollout, and one that stays small is a canary. Compare versions in the Versions panel of the application’s Overview to see what a release changed.',
});

const VITALS_TEXT = i18n.translate('xpack.digitalExperience.versionsDashboard.vitals.text', {
  defaultMessage:
    'The 75th percentile of the Core Web Vitals of each version over time. A step at the time a version takes over points to the release.',
});

const SESSIONS_TITLE = i18n.translate('xpack.digitalExperience.versionsDashboard.sessions.title', {
  defaultMessage: 'Sessions by version',
});

const SESSIONS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.versionsDashboard.sessions.description',
  {
    defaultMessage:
      'The sessions with a page view or a page load in each interval, by version: how a release spreads and the version before it fades. Long-lived tabs and cached bundles keep reporting an old version for days.',
  }
);

const ADOPTION_TITLE = i18n.translate('xpack.digitalExperience.versionsDashboard.adoption.title', {
  defaultMessage: 'Version adoption',
});

const ADOPTION_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.versionsDashboard.adoption.description',
  {
    defaultMessage:
      'The share of the sessions in each interval that each version has: how fast traffic moves to a new release. A session that spans a release counts for both versions, and long-lived tabs keep an old version going for days.',
  }
);

const ERRORS_TITLE = i18n.translate('xpack.digitalExperience.versionsDashboard.errors.title', {
  defaultMessage: 'JS errors per page load by version',
});

const ERRORS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.versionsDashboard.errors.description',
  {
    defaultMessage:
      'The JS errors divided by the page loads of each version in each interval. An interval with few page loads swings with a single error.',
  }
);

const VITALS: ReadonlyArray<{
  vital: typeof CORE_WEB_VITAL.lcp | typeof CORE_WEB_VITAL.inp | typeof CORE_WEB_VITAL.cls;
  title: string;
  description: string;
  format: 'duration' | 'decimal';
}> = [
  {
    vital: CORE_WEB_VITAL.lcp,
    title: i18n.translate('xpack.digitalExperience.versionsDashboard.lcp.title', {
      defaultMessage: 'LCP (p75) by version',
    }),
    description: i18n.translate('xpack.digitalExperience.versionsDashboard.lcp.description', {
      defaultMessage:
        'The 75th percentile of the largest contentful paint of each version: how long the main content takes to show.',
    }),
    format: 'duration',
  },
  {
    vital: CORE_WEB_VITAL.inp,
    title: i18n.translate('xpack.digitalExperience.versionsDashboard.inp.title', {
      defaultMessage: 'INP (p75) by version',
    }),
    description: i18n.translate('xpack.digitalExperience.versionsDashboard.inp.description', {
      defaultMessage:
        'The 75th percentile of the interaction to next paint of each version: how quickly the page responds to input.',
    }),
    format: 'duration',
  },
  {
    vital: CORE_WEB_VITAL.cls,
    title: i18n.translate('xpack.digitalExperience.versionsDashboard.cls.title', {
      defaultMessage: 'CLS (p75) by version',
    }),
    description: i18n.translate('xpack.digitalExperience.versionsDashboard.cls.description', {
      defaultMessage:
        'The 75th percentile of the cumulative layout shift of each version: how much the page moves while it loads.',
    }),
    format: 'decimal',
  },
];

const durationFormat = {
  type: 'duration',
  from: 'ms',
  to: 'ms',
  decimals: 0,
  compact: true,
} as const;
const decimalFormat = { type: 'number', decimals: 3, compact: false } as const;
const ratioFormat = { type: 'number', decimals: 2, compact: false } as const;

/** A chart of one value per version over the time range, a series per version. */
const versionSeriesPanel = (
  id: string,
  title: string,
  description: string,
  esql: string,
  grid: Pick<LensPanelGrid, 'x' | 'y' | 'w'>,
  {
    type,
    valueColumn,
    valueLabel,
    format,
  }: {
    type: 'bar_stacked' | 'area_percentage' | 'line';
    valueColumn: string;
    valueLabel: string;
    format?: typeof durationFormat | typeof decimalFormat | typeof ratioFormat;
  }
): LensPanelDefinition => ({
  id,
  title,
  description,
  grid: { ...grid, h: GRID_CHART_HEIGHT },
  config: {
    type: 'xy',
    title,
    legend: { visibility: 'visible', position: 'bottom' },
    axis: {
      x: { title: { visible: false }, scale: 'temporal' },
      y: { title: { visible: false } },
    },
    layers: [
      {
        type,
        ...LAYER_SETTINGS,
        data_source: { type: 'esql', query: esql },
        x: { column: 'time' },
        y: [{ column: valueColumn, label: valueLabel, ...(format ? { format } : {}) }],
        breakdown_by: { column: 'version' },
      },
    ],
  },
});

/** The sections of the dashboard and their Lens API configs, in layout order. */
export const versionsSectionConfigs = (params: VersionsQueryParams): LensSectionDefinition[] => [
  {
    id: 'versions-overview',
    title: i18n.translate('xpack.digitalExperience.versionsDashboard.overview.title', {
      defaultMessage: 'Versions',
    }),
    collapsed: false,
    text: OVERVIEW_TEXT,
    panels: [
      versionSeriesPanel(
        'versions-sessions',
        SESSIONS_TITLE,
        SESSIONS_DESCRIPTION,
        sessionsByVersionQuery(params),
        { x: 0, y: 0, w: 16 },
        { type: 'bar_stacked', valueColumn: 'sessions', valueLabel: SESSIONS_LABEL }
      ),
      // The same sessions, as each version's share of every interval
      versionSeriesPanel(
        'versions-adoption',
        ADOPTION_TITLE,
        ADOPTION_DESCRIPTION,
        sessionsByVersionQuery(params),
        { x: 16, y: 0, w: 16 },
        { type: 'area_percentage', valueColumn: 'sessions', valueLabel: SESSIONS_LABEL }
      ),
      versionSeriesPanel(
        'versions-js-errors',
        ERRORS_TITLE,
        ERRORS_DESCRIPTION,
        jsErrorsByVersionQuery(params),
        { x: 32, y: 0, w: 16 },
        {
          type: 'line',
          valueColumn: 'errors_per_load',
          valueLabel: JS_ERRORS_PER_PAGE_LOAD_LABEL,
          format: ratioFormat,
        }
      ),
    ],
  },
  {
    id: 'versions-web-vitals',
    title: i18n.translate('xpack.digitalExperience.versionsDashboard.vitals.title', {
      defaultMessage: 'Core Web Vitals',
    }),
    collapsed: false,
    text: VITALS_TEXT,
    panels: VITALS.map(({ vital, title, description, format }, index) =>
      versionSeriesPanel(
        `versions-${vital}`,
        title,
        description,
        vitalByVersionQuery(params, vital),
        { x: index * 16, y: 0, w: 16 },
        {
          type: 'line',
          valueColumn: 'p75',
          valueLabel: title,
          format: format === 'duration' ? durationFormat : decimalFormat,
        }
      )
    ),
  },
];

/** The dashboard sections of the versions page, with the attributes built from the configs. */
export const buildVersionsPanels = (params: VersionsQueryParams): DashboardSection[] =>
  buildDashboardSections(versionsSectionConfigs(params));
