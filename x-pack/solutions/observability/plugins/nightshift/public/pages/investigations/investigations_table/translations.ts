/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const TABLE_TRANSLATIONS = {
  selectRow: (title: string) =>
    i18n.translate('xpack.nightshift.investigations.table.selectRow', {
      defaultMessage: 'Select {title}',
      values: { title },
    }),
  selected: (count: number) =>
    i18n.translate('xpack.nightshift.investigations.table.selected', {
      defaultMessage:
        '{count} {count, plural, one {investigation} other {investigations}} selected',
      values: { count },
    }),
  bulkAssign: i18n.translate('xpack.nightshift.investigations.table.bulkAssign', {
    defaultMessage: 'Assign',
  }),
  bulkAssignAriaLabel: i18n.translate('xpack.nightshift.investigations.table.bulkAssignAriaLabel', {
    defaultMessage: 'Assign selected investigations',
  }),
  bulkAssignSearch: i18n.translate('xpack.nightshift.investigations.table.bulkAssignSearch', {
    defaultMessage: 'Search users',
  }),
  bulkAssignHelp: (count: number) =>
    i18n.translate('xpack.nightshift.investigations.table.bulkAssignHelp', {
      defaultMessage:
        'Added to {count} {count, plural, one {investigation} other {investigations}}; current assignees stay.',
      values: { count },
    }),
  bulkClose: i18n.translate('xpack.nightshift.investigations.table.bulkClose', {
    defaultMessage: 'Close',
  }),
  bulkReopen: i18n.translate('xpack.nightshift.investigations.table.bulkReopen', {
    defaultMessage: 'Re-open',
  }),
  bulkFailed: (count: number) =>
    i18n.translate('xpack.nightshift.investigations.table.bulkFailed', {
      defaultMessage:
        'Unable to update {count} {count, plural, one {investigation} other {investigations}}. Investigations with pending proposals must be closed one at a time.',
      values: { count },
    }),
  filterStatus: i18n.translate('xpack.nightshift.investigations.table.filterStatus', {
    defaultMessage: 'Status',
  }),
  filterImpact: i18n.translate('xpack.nightshift.investigations.table.filterImpact', {
    defaultMessage: 'Impact',
  }),
  filterSeverity: i18n.translate('xpack.nightshift.investigations.table.filterSeverity', {
    defaultMessage: 'Severity',
  }),
  filterAssignee: i18n.translate('xpack.nightshift.investigations.table.filterAssignee', {
    defaultMessage: 'Assignee',
  }),
  statusOpen: i18n.translate('xpack.nightshift.investigations.table.statusOpen', {
    defaultMessage: 'Open',
  }),
  statusClosed: i18n.translate('xpack.nightshift.investigations.table.statusClosed', {
    defaultMessage: 'Closed',
  }),
  unassigned: i18n.translate('xpack.nightshift.investigations.table.unassigned', {
    defaultMessage: 'Unassigned',
  }),
  noServices: i18n.translate('xpack.nightshift.investigations.table.noServices', {
    defaultMessage: 'No services',
  }),
  filterBySeverity: (severity: string) =>
    i18n.translate('xpack.nightshift.investigations.table.filterBySeverity', {
      defaultMessage: 'Filter by {severity} severity',
      values: { severity },
    }),
  entity: i18n.translate('xpack.nightshift.investigations.table.entity', {
    defaultMessage: 'investigation',
  }),
  entityPlural: i18n.translate('xpack.nightshift.investigations.table.entityPlural', {
    defaultMessage: 'investigations',
  }),
  caption: i18n.translate('xpack.nightshift.investigations.table.caption', {
    defaultMessage: 'Investigations',
  }),
  searchPlaceholder: i18n.translate('xpack.nightshift.investigations.table.searchPlaceholder', {
    defaultMessage: 'Search investigations or descriptions',
  }),
  columnInvestigation: i18n.translate('xpack.nightshift.investigations.table.columnInvestigation', {
    defaultMessage: 'Investigation',
  }),
  columnImpact: i18n.translate('xpack.nightshift.investigations.table.columnImpact', {
    defaultMessage: 'Impact',
  }),
  columnSeverity: i18n.translate('xpack.nightshift.investigations.table.columnSeverity', {
    defaultMessage: 'Severity',
  }),
  columnCreated: i18n.translate('xpack.nightshift.investigations.table.columnCreated', {
    defaultMessage: 'Created',
  }),
  columnUpdated: i18n.translate('xpack.nightshift.investigations.table.columnUpdated', {
    defaultMessage: 'Last updated',
  }),
  columnAssignee: i18n.translate('xpack.nightshift.investigations.table.columnAssignee', {
    defaultMessage: 'Assignee',
  }),
  columnActions: i18n.translate('xpack.nightshift.investigations.table.columnActions', {
    defaultMessage: 'Actions',
  }),
  untitled: i18n.translate('xpack.nightshift.investigations.table.untitled', {
    defaultMessage: 'Untitled investigation',
  }),
  noSeverity: i18n.translate('xpack.nightshift.investigations.table.noSeverity', {
    defaultMessage: 'None',
  }),
  running: i18n.translate('xpack.nightshift.investigations.table.running', {
    defaultMessage: 'Running',
  }),
  noMatchesTitle: i18n.translate('xpack.nightshift.investigations.table.noMatchesTitle', {
    defaultMessage: 'No matching investigations',
  }),
  noMatchesBody: i18n.translate('xpack.nightshift.investigations.table.noMatchesBody', {
    defaultMessage: 'Try a different search term or adjust your filters.',
  }),
  loadError: i18n.translate('xpack.nightshift.investigations.table.loadError', {
    defaultMessage: 'Unable to load investigations',
  }),
  showing: (first: number, last: number, total: number) =>
    i18n.translate('xpack.nightshift.investigations.table.showing', {
      defaultMessage:
        'Showing {first}-{last} of {total} {total, plural, one {investigation} other {investigations}}',
      values: { first, last, total },
    }),
  showingAll: (total: number) =>
    i18n.translate('xpack.nightshift.investigations.table.showingAll', {
      defaultMessage: 'Showing {total} {total, plural, one {investigation} other {investigations}}',
      values: { total },
    }),
  impactMore: (count: number) =>
    i18n.translate('xpack.nightshift.investigations.table.impactMore', {
      defaultMessage: '{count} more impacted entities',
      values: { count },
    }),
  impactPending: i18n.translate('xpack.nightshift.investigations.table.impactPending', {
    defaultMessage: 'Identifying impact',
  }),
};
