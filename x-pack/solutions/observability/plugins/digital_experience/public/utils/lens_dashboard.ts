/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardPanel, DashboardSection } from '@kbn/as-code-dashboard-schema';
import { MARKDOWN_EMBEDDABLE_TYPE } from '@kbn/dashboard-markdown-schemas';
import type { TextBasedLayer } from '@kbn/lens-common';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import type {
  DatatableConfigESQL,
  LensAttributes,
  MetricConfigESQL,
  XYConfigESQL,
} from '@kbn/lens-embeddable-utils';

// The sections of the app's portable dashboards (frustration, versions): Lens panels built as
// code from ES|QL, each section starting with a markdown panel.

export type LensPanelConfig = MetricConfigESQL | XYConfigESQL | DatatableConfigESQL;

export interface LensPanelGrid {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What clicking a row of a table panel opens: a URL, built from the row's cell values. */
export interface LensPanelUrlDrilldown {
  type: 'url_drilldown';
  trigger: 'on_click_row';
  label: string;
  url: string;
  encode_url: boolean;
  open_in_new_tab: boolean;
}

export interface LensPanelDefinition {
  id: string;
  title: string;
  /** What the panel measures: the dashboard shows it as an info icon tooltip by the title. */
  description?: string;
  /** The position in the section, below its text. */
  grid: LensPanelGrid;
  config: LensPanelConfig;
  /** What clicking a row of a table opens. */
  drilldowns?: [LensPanelUrlDrilldown];
}

export interface LensSectionDefinition {
  id: string;
  title: string;
  collapsed: boolean;
  /** Markdown across the top of the section. */
  text?: string;
  panels: LensPanelDefinition[];
}

export const GRID_COLUMNS = 48;
export const GRID_TEXT_HEIGHT = 3;
export const GRID_CHART_HEIGHT = 14;
export const GRID_TABLE_HEIGHT = 16;

/** The layer settings of every panel's data layer. */
export const LAYER_SETTINGS = { sampling: 1, ignore_global_filters: false } as const;

const withTextBasedLayers = (
  attributes: LensAttributes,
  update: (layer: TextBasedLayer) => TextBasedLayer
): LensAttributes => {
  const { textBased } = attributes.state.datasourceStates;
  if (!textBased) {
    return attributes;
  }
  return {
    ...attributes,
    state: {
      ...attributes.state,
      datasourceStates: {
        ...attributes.state.datasourceStates,
        textBased: {
          ...textBased,
          layers: Object.fromEntries(
            Object.entries(textBased.layers).map(([layerId, layer]) => [layerId, update(layer)])
          ),
        },
      },
    },
  };
};

/**
 * Lens drops the time buckets that extend past the dashboard's time range, which hides the
 * latest data whenever the ES|QL bucket is wider than Lens' own interval. The as-code API has
 * no option for it on ES|QL columns, so with `lens.apiFormat` on the dashboard loses it.
 */
const keepPartialTimeBuckets = (attributes: LensAttributes): LensAttributes =>
  withTextBasedLayers(attributes, (layer) => ({
    ...layer,
    columns: layer.columns.map((column) =>
      column.meta?.type === 'date'
        ? { ...column, params: { ...column.params, dropPartials: false } }
        : column
    ),
  }));

const textPanel = (id: string, content: string): DashboardPanel => ({
  type: MARKDOWN_EMBEDDABLE_TYPE,
  id,
  grid: { x: 0, y: 0, w: GRID_COLUMNS, h: GRID_TEXT_HEIGHT },
  config: { content, settings: { open_links_in_new_tab: true }, hide_title: true },
});

/**
 * The dashboard sections of a page: a by-value markdown panel with the section's text, then its
 * Lens panels, with the attributes built from the configs.
 */
export const buildDashboardSections = (sections: LensSectionDefinition[]): DashboardSection[] => {
  const builder = new LensConfigBuilder();

  return sections.map(({ id, title, collapsed, text, panels }, index): DashboardSection => {
    const top = text ? GRID_TEXT_HEIGHT : 0;
    return {
      id,
      title,
      collapsed,
      grid: { y: index },
      panels: [
        ...(text ? [textPanel(`${id}-text`, text)] : []),
        ...panels.map(
          ({
            id: panelId,
            title: panelTitle,
            description,
            grid,
            config,
            drilldowns,
          }): DashboardPanel => ({
            type: 'lens',
            grid: { ...grid, y: grid.y + top },
            id: panelId,
            config: {
              title: panelTitle,
              ...(description ? { description } : {}),
              ...(drilldowns ? { drilldowns } : {}),
              attributes: keepPartialTimeBuckets(builder.fromAPIFormat(config)),
            },
          })
        ),
      ],
    };
  });
};
