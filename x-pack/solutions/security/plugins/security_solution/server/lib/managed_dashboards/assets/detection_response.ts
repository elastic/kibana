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
  DEFAULT_DATA_VIEW_ID_TEMPLATE,
  buildManagedDashboard,
  optionsListControl,
} from './dashboard';
import type { EsqlColumn, PanelGrid } from './panels';
import { TIME_RANGE_CONDITION, esqlPartitionPanel, esqlTablePanel, markdownPanel } from './panels';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

const alertsByStatusPanel = (id: string, title: string, status: string, grid: PanelGrid) =>
  esqlPartitionPanel({
    id,
    title,
    grid,
    index: ALERTS_INDEX_PLACEHOLDER,
    commands: [
      TIME_RANGE_CONDITION,
      `WHERE kibana.alert.workflow_status == "${status}"`,
      'STATS Alerts = COUNT(*) BY Severity = kibana.alert.severity',
    ],
    metric: { field: 'Alerts', type: 'number' },
    groupBy: { field: 'Severity', type: 'string' },
  });

/** Open alerts grouped by `groupByField`, with a count per severity, most severe first. */
const openAlertsBySeverityTable = ({
  id,
  title,
  grid,
  groupByField,
  groupByLabel,
  limit,
}: {
  id: string;
  title: string;
  grid: PanelGrid;
  groupByField: string;
  groupByLabel: string;
  limit: number;
}) => {
  const severityColumns: EsqlColumn[] = SEVERITIES.map((severity) => ({
    field: `${severity[0].toUpperCase()}${severity.slice(1)}`,
    type: 'number',
  }));

  return esqlTablePanel({
    id,
    title,
    grid,
    index: ALERTS_INDEX_PLACEHOLDER,
    commands: [
      TIME_RANGE_CONDITION,
      'WHERE kibana.alert.workflow_status == "open"',
      `WHERE ${groupByField} IS NOT NULL`,
      `${[
        'STATS Alerts = COUNT(*)',
        ...SEVERITIES.map(
          (severity, i) =>
            `${severityColumns[i].field} = COUNT(*) WHERE kibana.alert.severity == "${severity}"`
        ),
        '`Last alert` = MAX(@timestamp)',
      ].join(', ')} BY \`${groupByLabel}\` = ${groupByField}`,
      `SORT ${severityColumns.map(({ field }) => `${field} DESC`).join(', ')}`,
      `LIMIT ${limit}`,
    ],
    columns: [
      { field: groupByLabel, type: 'string' },
      { field: 'Last alert', type: 'date' },
      { field: 'Alerts', type: 'number' },
      ...severityColumns,
    ],
  });
};

/**
 * `[Elastic Security] Detection & Response`, a straight port of the Detection & Response page.
 *
 * Dropped from the page: the Cases widgets (cases are saved objects, which ES|QL can't query; a
 * link to Cases replaces them), and the row actions that open entity pages, rule details, the
 * Alerts page or Timeline. Added: a control to hide building-block alerts.
 */
export const buildDetectionResponseDashboard = (): ManagedAssetTemplate =>
  buildManagedDashboard({
    idPrefix: SECURITY_MANAGED_DASHBOARD_ID_PREFIXES.detectionResponse,
    title: 'Detection & Response',
    description:
      'Alerts by status and severity, and the rules, hosts and users with the most open alerts.',
    controls: [
      {
        id: 'building-block-control',
        ...optionsListControl({
          id: 'building-block-control',
          title: 'Building block alerts',
          fieldName: 'kibana.alert.building_block_type',
          dataViewId: DEFAULT_DATA_VIEW_ID_TEMPLATE,
          exclude: true,
        }),
      },
    ],
    panels: [
      alertsByStatusPanel('open-alerts', 'Open alerts', 'open', { x: 0, y: 0, w: 12, h: 10 }),
      alertsByStatusPanel('acknowledged-alerts', 'Acknowledged alerts', 'acknowledged', {
        x: 12,
        y: 0,
        w: 12,
        h: 10,
      }),
      alertsByStatusPanel('closed-alerts', 'Closed alerts', 'closed', {
        x: 24,
        y: 0,
        w: 12,
        h: 10,
      }),
      markdownPanel({
        id: 'cases-link',
        grid: { x: 36, y: 0, w: 12, h: 10 },
        content: [
          '### Cases',
          'Case status and recent cases are available on the Cases page.',
          '',
          '[View cases](security/cases)',
        ].join('\n'),
      }),
      openAlertsBySeverityTable({
        id: 'open-alerts-by-rule',
        title: 'Open alerts by rule',
        grid: { x: 0, y: 10, w: 48, h: 12 },
        groupByField: 'kibana.alert.rule.name',
        groupByLabel: 'Rule name',
        limit: 10,
      }),
      openAlertsBySeverityTable({
        id: 'hosts-by-alert-severity',
        title: 'Hosts by alert severity',
        grid: { x: 0, y: 22, w: 24, h: 14 },
        groupByField: 'host.name',
        groupByLabel: 'Host name',
        limit: 100,
      }),
      openAlertsBySeverityTable({
        id: 'users-by-alert-severity',
        title: 'Users by alert severity',
        grid: { x: 24, y: 22, w: 24, h: 14 },
        groupByField: 'user.name',
        groupByLabel: 'User name',
        limit: 100,
      }),
    ],
  });
