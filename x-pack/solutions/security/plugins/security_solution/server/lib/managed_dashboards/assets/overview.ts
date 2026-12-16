/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_MANAGED_DASHBOARD_ID_PREFIXES } from '../../../../common/managed_dashboards';
import type { ManagedAssetTemplate } from '../install_managed_assets';
import {
  ALERTS_INDEX_PLACEHOLDER,
  EVENTS_INDEX_PLACEHOLDER,
  THREAT_INDEX_PLACEHOLDER,
  buildManagedDashboard,
} from './dashboard';
import { TIME_RANGE_CONDITION, esqlBarPanel, esqlTablePanel, markdownPanel } from './panels';

const TIME_BUCKET = 'Time = BUCKET(@timestamp, 50, ?_tstart, ?_tend)';

/**
 * `[Elastic Security] Overview`, a straight port of the Overview page.
 *
 * Dropped from the page: the Elastic Defend notice, recent cases, recent timelines, the news
 * feed, the stack-by selectors of both histograms, and the per-feed dashboard links of the
 * threat intelligence panel. The host and network event panels group events by module and
 * dataset, rather than by the fixed list of sources of the original panels.
 */
export const buildOverviewDashboard = (): ManagedAssetTemplate =>
  buildManagedDashboard({
    idPrefix: SECURITY_MANAGED_DASHBOARD_ID_PREFIXES.overview,
    title: 'Overview',
    description: 'Alert and event trends, host and network activity, and threat intelligence.',
    panels: [
      esqlBarPanel({
        id: 'alert-trend',
        title: 'Alert trend',
        description: 'Alerts over time by rule, excluding building-block alerts.',
        grid: { x: 0, y: 0, w: 36, h: 12 },
        index: ALERTS_INDEX_PLACEHOLDER,
        commands: [
          TIME_RANGE_CONDITION,
          'WHERE kibana.alert.building_block_type IS NULL',
          `STATS Alerts = COUNT(*) BY ${TIME_BUCKET}, Rule = kibana.alert.rule.name`,
        ],
        x: { field: 'Time', type: 'date' },
        y: { field: 'Alerts', type: 'number' },
        breakdown: { field: 'Rule', type: 'string' },
      }),
      markdownPanel({
        id: 'security-links',
        grid: { x: 36, y: 0, w: 12, h: 12 },
        content: [
          '### Investigate',
          '- [Alerts](security/alerts)',
          '- [Hosts](security/hosts)',
          '- [Network](security/network)',
          '- [Timelines](security/timelines)',
          '- [Cases](security/cases)',
          '- [Threat intelligence](security/threat_intelligence)',
        ].join('\n'),
      }),
      esqlBarPanel({
        id: 'events',
        title: 'Events',
        grid: { x: 0, y: 12, w: 48, h: 12 },
        index: EVENTS_INDEX_PLACEHOLDER,
        nullifyUnmappedFields: true,
        commands: [TIME_RANGE_CONDITION, `STATS Events = COUNT(*) BY ${TIME_BUCKET}`],
        x: { field: 'Time', type: 'date' },
        y: { field: 'Events', type: 'number' },
      }),
      esqlTablePanel({
        id: 'host-events',
        title: 'Host events',
        grid: { x: 0, y: 24, w: 24, h: 14 },
        index: EVENTS_INDEX_PLACEHOLDER,
        nullifyUnmappedFields: true,
        commands: [
          TIME_RANGE_CONDITION,
          'WHERE host.name IS NOT NULL',
          'STATS Events = COUNT(*) BY Module = event.module, Dataset = event.dataset',
          'SORT Events DESC',
          'LIMIT 20',
        ],
        columns: [
          { field: 'Module', type: 'string' },
          { field: 'Dataset', type: 'string' },
          { field: 'Events', type: 'number' },
        ],
      }),
      esqlTablePanel({
        id: 'network-events',
        title: 'Network events',
        grid: { x: 24, y: 24, w: 24, h: 14 },
        index: EVENTS_INDEX_PLACEHOLDER,
        nullifyUnmappedFields: true,
        commands: [
          TIME_RANGE_CONDITION,
          'WHERE source.ip IS NOT NULL OR destination.ip IS NOT NULL',
          'STATS Events = COUNT(*) BY Module = event.module, Dataset = event.dataset',
          'SORT Events DESC',
          'LIMIT 20',
        ],
        columns: [
          { field: 'Module', type: 'string' },
          { field: 'Dataset', type: 'string' },
          { field: 'Events', type: 'number' },
        ],
      }),
      esqlTablePanel({
        id: 'threat-intelligence',
        title: 'Threat intelligence',
        description: 'Indicators by feed, over all time.',
        grid: { x: 0, y: 38, w: 48, h: 12 },
        index: THREAT_INDEX_PLACEHOLDER,
        nullifyUnmappedFields: true,
        // The Overview page counts indicators regardless of the selected time range
        timeRange: { from: 'now-100y', to: 'now' },
        commands: [
          'STATS Indicators = COUNT(*) BY Feed = threat.feed.name, Dataset = event.dataset',
          'SORT Indicators DESC',
        ],
        columns: [
          { field: 'Feed', type: 'string' },
          { field: 'Dataset', type: 'string' },
          { field: 'Indicators', type: 'number' },
        ],
      }),
    ],
  });
