/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
import type { ReactElement } from 'react';
import { clampSlackText } from '@elastic/isomer-sdk/slack';
import type { EvidenceChart } from '@kbn/agentic-investigations-impact';
import { i18n } from '@kbn/i18n';
import { oneLine } from '../../lib';
import { primitives } from '../../primitives';
import { DEFAULT_SHOWN_CHARTS } from '../constants';
import { entityCharts } from '../entity_charts';
import { evidenceChartToXyChart } from '../evidence_chart_node';
import type { NotifiableInvestigation } from '../types';

const { Context, Panel, XyChart } = primitives;

const MAX_CHART_TITLE_LENGTH = 50;
const MAX_PANEL_TITLE_LENGTH = 150;

const moreChartsLabel = (count: number): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.moreChartsLabel', {
    defaultMessage:
      '+{count, plural, one {# more chart} other {# more charts}} in the investigation',
    values: { count },
  });

const chartsLabel = (count: number): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.chartsLabel', {
    defaultMessage: '{count, plural, one {# chart} other {# charts}} in the investigation',
    values: { count },
  });

/**
 * A drawn chart is framed in a panel titled with its name, as in the flyout. Slack's chart block
 * carries its own title, and Slack draws a chart natively only unstacked, so it gets the same series as lines.
 */
const chartNode = (chart: EvidenceChart): ReactElement => {
  const node = evidenceChartToXyChart(chart);
  const stacked = node.layers.some((layer) => layer.kind === 'data' && layer.stack);
  const lines = stacked
    ? {
        ...node,
        layers: node.layers.map((layer) =>
          layer.kind === 'data' ? { ...layer, mark: 'line' as const, stack: undefined } : layer
        ),
      }
    : node;
  const title = chart.title && clampSlackText(oneLine(chart.title), MAX_PANEL_TITLE_LENGTH);
  return (
    <>
      <Panel {...(title && { title })} surfaces={['react', 'snapshot']}>
        <XyChart {...node} />
      </Panel>
      <XyChart {...lines} surfaces={['slack', 'text', 'markdown']} />
    </>
  );
};

/** Renders the impact chart, then the affected entities' charts, and counts those not shown. */
export const renderCharts = (
  { impact }: NotifiableInvestigation,
  shownCharts: readonly number[] = DEFAULT_SHOWN_CHARTS
): ReactElement => {
  const { chart, entities = [] } = impact ?? {};
  const charts = [...(chart ? [chart] : []), ...entityCharts(entities, MAX_CHART_TITLE_LENGTH)];
  const shown = charts.filter((_, index) => shownCharts.includes(index));
  const hidden = charts.length - shown.length;
  return (
    <>
      {shown.map((each, index) => (
        <Fragment key={index}>{chartNode(each)}</Fragment>
      ))}
      {hidden > 0 && (
        <Context>
          <Context.Item>
            {shown.length > 0 ? moreChartsLabel(hidden) : chartsLabel(hidden)}
          </Context.Item>
        </Context>
      )}
    </>
  );
};
