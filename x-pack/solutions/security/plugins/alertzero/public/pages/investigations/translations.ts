/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { QueueStatus } from './queue_state';

export const PAGE_TITLE = i18n.translate('xpack.alertzero.investigations.pageTitle', {
  defaultMessage: 'Investigations',
});

export const STATUS_LABELS: Readonly<Record<QueueStatus, string>> = Object.freeze({
  open: i18n.translate('xpack.alertzero.investigations.status.open', { defaultMessage: 'Open' }),
  in_progress: i18n.translate('xpack.alertzero.investigations.status.inProgress', {
    defaultMessage: 'In progress',
  }),
  closed: i18n.translate('xpack.alertzero.investigations.status.closed', {
    defaultMessage: 'Closed',
  }),
});

export const SEVERITY_NOT_SET = i18n.translate('xpack.alertzero.investigations.severity.notSet', {
  defaultMessage: 'Not set',
});

export const FILTERS = Object.freeze({
  searchPlaceholder: i18n.translate('xpack.alertzero.investigations.filters.searchPlaceholder', {
    defaultMessage: 'Search investigations, description, or impacted entities',
  }),
  status: i18n.translate('xpack.alertzero.investigations.filters.status', {
    defaultMessage: 'Status',
  }),
  severity: i18n.translate('xpack.alertzero.investigations.filters.severity', {
    defaultMessage: 'Severity',
  }),
  pendingProposals: i18n.translate('xpack.alertzero.investigations.filters.pendingProposals', {
    defaultMessage: 'Pending proposals',
  }),
  anyPendingProposal: i18n.translate('xpack.alertzero.investigations.filters.anyPendingProposal', {
    defaultMessage: 'Any pending proposal',
  }),
  noPendingProposal: i18n.translate('xpack.alertzero.investigations.filters.noPendingProposal', {
    defaultMessage: 'No pending proposals',
  }),
  assignee: i18n.translate('xpack.alertzero.investigations.filters.assignee', {
    defaultMessage: 'Assignee',
  }),
  assignedToMe: i18n.translate('xpack.alertzero.investigations.filters.assignedToMe', {
    defaultMessage: 'Assigned to me',
  }),
  you: (name: string) =>
    i18n.translate('xpack.alertzero.investigations.filters.you', {
      defaultMessage: '{name} (you)',
      values: { name },
    }),
  unassigned: i18n.translate('xpack.alertzero.investigations.filters.unassigned', {
    defaultMessage: 'Unassigned',
  }),
  unknownUser: i18n.translate('xpack.alertzero.investigations.filters.unknownUser', {
    defaultMessage: 'Unknown user',
  }),
  searchUsers: i18n.translate('xpack.alertzero.investigations.filters.searchUsers', {
    defaultMessage: 'Search users',
  }),
  scope: i18n.translate('xpack.alertzero.investigations.filters.scope', {
    defaultMessage: 'Scope',
  }),
  searchEntities: i18n.translate('xpack.alertzero.investigations.filters.searchEntities', {
    defaultMessage: 'Search entities',
  }),
  noOptions: i18n.translate('xpack.alertzero.investigations.filters.noOptions', {
    defaultMessage: 'No options',
  }),
  saveView: i18n.translate('xpack.alertzero.investigations.filters.saveView', {
    defaultMessage: 'Save view',
  }),
  previousRange: i18n.translate('xpack.alertzero.investigations.filters.previousRange', {
    defaultMessage: 'Previous time window',
  }),
  nextRange: i18n.translate('xpack.alertzero.investigations.filters.nextRange', {
    defaultMessage: 'Next time window',
  }),
  zoomOut: i18n.translate('xpack.alertzero.investigations.filters.zoomOut', {
    defaultMessage: 'Zoom out',
  }),
  timeControls: i18n.translate('xpack.alertzero.investigations.filters.timeControls', {
    defaultMessage: 'Time window controls',
  }),
  noProfileForMe: i18n.translate('xpack.alertzero.investigations.filters.noProfileForMe', {
    defaultMessage:
      'Your account has no user profile, so the "Assigned to me" filter is not applied.',
  }),
});

export const METRICS = Object.freeze({
  ariaLabel: i18n.translate('xpack.alertzero.investigations.metrics.ariaLabel', {
    defaultMessage: 'Queue summary',
  }),
  open: i18n.translate('xpack.alertzero.investigations.metrics.open', { defaultMessage: 'Open' }),
  unassigned: i18n.translate('xpack.alertzero.investigations.metrics.unassigned', {
    defaultMessage: 'Unassigned',
  }),
  highAndCritical: i18n.translate('xpack.alertzero.investigations.metrics.highAndCritical', {
    defaultMessage: 'High and critical',
  }),
  pendingProposals: i18n.translate('xpack.alertzero.investigations.metrics.pendingProposals', {
    defaultMessage: 'With pending proposals',
  }),
});

export const HEATMAP = Object.freeze({
  title: i18n.translate('xpack.alertzero.investigations.heatmap.title', {
    defaultMessage: 'Investigations count',
  }),
  less: i18n.translate('xpack.alertzero.investigations.heatmap.less', { defaultMessage: 'Less' }),
  more: i18n.translate('xpack.alertzero.investigations.heatmap.more', { defaultMessage: 'More' }),
  loadError: i18n.translate('xpack.alertzero.investigations.heatmap.loadError', {
    defaultMessage: 'Could not load the investigations count.',
  }),
  noData: i18n.translate('xpack.alertzero.investigations.heatmap.noData', {
    defaultMessage: 'No investigations to count.',
  }),
  count: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.heatmap.count', {
      defaultMessage: '{count} {count, plural, one {investigation} other {investigations}}',
      values: { count },
    }),
  cell: (severity: string, count: string, range: string) =>
    i18n.translate('xpack.alertzero.investigations.heatmap.cell', {
      defaultMessage: '{severity}: {count}, {range}. Select to show only this time window.',
      values: { severity, count, range },
    }),
  severityTotal: (severity: string, count: number) =>
    i18n.translate('xpack.alertzero.investigations.heatmap.severityTotal', {
      defaultMessage: '{count} {severity}',
      values: { severity, count },
    }),
  summary: (totals: string) =>
    i18n.translate('xpack.alertzero.investigations.heatmap.summary', {
      defaultMessage:
        'Investigations count by severity over time: {totals}. Use the arrow keys to move between cells.',
      values: { totals },
    }),
});

export const BULK = Object.freeze({
  ariaLabel: i18n.translate('xpack.alertzero.investigations.bulk.ariaLabel', {
    defaultMessage: 'Actions on the selected investigations',
  }),
  selected: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.bulk.selected', {
      defaultMessage: '{count} selected',
      values: { count },
    }),
  limitReached: (limit: number) =>
    i18n.translate('xpack.alertzero.investigations.bulk.limitReached', {
      defaultMessage: '(the most one action can change is {limit})',
      values: { limit },
    }),
  limitTooltip: (limit: number) =>
    i18n.translate('xpack.alertzero.investigations.bulk.limitTooltip', {
      defaultMessage: 'You can select up to {limit} investigations',
      values: { limit },
    }),
  selectRow: i18n.translate('xpack.alertzero.investigations.bulk.selectRow', {
    defaultMessage: 'Select this investigation',
  }),
  assign: i18n.translate('xpack.alertzero.investigations.bulk.assign', {
    defaultMessage: 'Assign',
  }),
  assignHelp: i18n.translate('xpack.alertzero.investigations.bulk.assignHelp', {
    defaultMessage: 'Replaces the current assignees of every selected investigation.',
  }),
  assignApply: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.bulk.assignApply', {
      defaultMessage:
        'Assign to {count} {count, plural, one {investigation} other {investigations}}',
      values: { count },
    }),
  searchUsers: i18n.translate('xpack.alertzero.investigations.bulk.searchUsers', {
    defaultMessage: 'Search users',
  }),
  setStatus: i18n.translate('xpack.alertzero.investigations.bulk.setStatus', {
    defaultMessage: 'Change status',
  }),
  setSeverity: i18n.translate('xpack.alertzero.investigations.bulk.setSeverity', {
    defaultMessage: 'Change severity',
  }),
  clear: i18n.translate('xpack.alertzero.investigations.bulk.clear', {
    defaultMessage: 'Clear selection',
  }),
  result: (succeeded: number, failed: number) =>
    i18n.translate('xpack.alertzero.investigations.bulk.result', {
      defaultMessage: '{succeeded} succeeded, {failed} failed',
      values: { succeeded, failed },
    }),
  skippedClose: (skipped: number) =>
    i18n.translate('xpack.alertzero.investigations.bulk.skippedClose', {
      defaultMessage:
        '{skipped} {skipped, plural, one {investigation was} other {investigations were}} not closed: declining the pending proposals needs a reason. Close {skipped, plural, one {it} other {them}} from the row.',
      values: { skipped },
    }),
  keptSelected: i18n.translate('xpack.alertzero.investigations.bulk.keptSelected', {
    defaultMessage: 'The investigations that were not changed are still selected.',
  }),
});

export const TABLE = Object.freeze({
  caption: i18n.translate('xpack.alertzero.investigations.table.caption', {
    defaultMessage: 'Investigations',
  }),
  showing: (from: number, to: number, total: number) =>
    i18n.translate('xpack.alertzero.investigations.table.showing', {
      defaultMessage:
        'Showing {from}-{to} of {total} {total, plural, one {investigation} other {investigations}}',
      values: { from, to, total },
    }),
  showingNone: i18n.translate('xpack.alertzero.investigations.table.showingNone', {
    defaultMessage: 'Showing 0 investigations',
  }),
  investigation: i18n.translate('xpack.alertzero.investigations.table.investigation', {
    defaultMessage: 'Investigation',
  }),
  status: i18n.translate('xpack.alertzero.investigations.table.status', {
    defaultMessage: 'Status',
  }),
  severity: i18n.translate('xpack.alertzero.investigations.table.severity', {
    defaultMessage: 'Severity',
  }),
  scope: i18n.translate('xpack.alertzero.investigations.table.scope', {
    defaultMessage: 'Scope',
  }),
  noEntities: i18n.translate('xpack.alertzero.investigations.table.noEntities', {
    defaultMessage: 'No entities',
  }),
  moreEntities: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.table.moreEntities', {
      defaultMessage: '+{count}',
      values: { count },
    }),
  showMoreEntities: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.table.showMoreEntities', {
      defaultMessage: 'Show {count} more {count, plural, one {entity} other {entities}}',
      values: { count },
    }),
  filterByEntity: (entity: string) =>
    i18n.translate('xpack.alertzero.investigations.table.filterByEntity', {
      defaultMessage: 'Filter by entity: {entity}',
      values: { entity },
    }),
  removeFilter: (value: string) =>
    i18n.translate('xpack.alertzero.investigations.table.removeFilter', {
      defaultMessage: 'Remove filter: {value}',
      values: { value },
    }),
  runFailed: i18n.translate('xpack.alertzero.investigations.table.runFailed', {
    defaultMessage: 'Failed',
  }),
  runIncomplete: i18n.translate('xpack.alertzero.investigations.table.runIncomplete', {
    defaultMessage: 'Incomplete',
  }),
  pendingProposals: i18n.translate('xpack.alertzero.investigations.table.pendingProposals', {
    defaultMessage: 'Pending proposals',
  }),
  pendingProposal: (label: string, count: number) =>
    i18n.translate('xpack.alertzero.investigations.table.pendingProposal', {
      defaultMessage: '{label}: {count}',
      values: { label, count },
    }),
  created: i18n.translate('xpack.alertzero.investigations.table.created', {
    defaultMessage: 'Created',
  }),
  updated: i18n.translate('xpack.alertzero.investigations.table.updated', {
    defaultMessage: 'Last updated',
  }),
  assignee: i18n.translate('xpack.alertzero.investigations.table.assignee', {
    defaultMessage: 'Assignee',
  }),
  actions: i18n.translate('xpack.alertzero.investigations.table.actions', {
    defaultMessage: 'Actions',
  }),
  noItems: i18n.translate('xpack.alertzero.investigations.table.noItems', {
    defaultMessage: 'No investigations match the search and filters.',
  }),
  loadError: i18n.translate('xpack.alertzero.investigations.table.loadError', {
    defaultMessage: 'Could not load investigations',
  }),
  changeStatus: i18n.translate('xpack.alertzero.investigations.table.changeStatus', {
    defaultMessage: 'Change status',
  }),
  retry: (title: string) =>
    i18n.translate('xpack.alertzero.investigations.table.retry', {
      defaultMessage: 'Retry: {title}',
      values: { title },
    }),
  openInChat: i18n.translate('xpack.alertzero.investigations.table.openInChat', {
    defaultMessage: 'Open in chat',
  }),
  moreActions: (title: string) =>
    i18n.translate('xpack.alertzero.investigations.table.moreActions', {
      defaultMessage: 'More actions for {title}',
      values: { title },
    }),
  openDetails: i18n.translate('xpack.alertzero.investigations.table.openDetails', {
    defaultMessage: 'Open details',
  }),
  copyLink: i18n.translate('xpack.alertzero.investigations.table.copyLink', {
    defaultMessage: 'Copy link',
  }),
  investigating: i18n.translate('xpack.alertzero.investigations.table.investigating', {
    defaultMessage: 'Investigating',
  }),
  severityPending: i18n.translate('xpack.alertzero.investigations.table.severityPending', {
    defaultMessage: 'Pending',
  }),
  severityPendingTooltip: i18n.translate(
    'xpack.alertzero.investigations.table.severityPendingTooltip',
    { defaultMessage: 'The investigation has not set a severity yet' }
  ),
  filterBySeverity: (severity: string) =>
    i18n.translate('xpack.alertzero.investigations.table.filterBySeverity', {
      defaultMessage: 'Filter by severity: {severity}',
      values: { severity },
    }),
  filterByAssignee: (name: string) =>
    i18n.translate('xpack.alertzero.investigations.table.filterByAssignee', {
      defaultMessage: 'Filter by assignee: {name}',
      values: { name },
    }),
  filterByCategory: (category: string) =>
    i18n.translate('xpack.alertzero.investigations.table.filterByCategory', {
      defaultMessage: 'Filter by pending proposals: {category}',
      values: { category },
    }),
  close: i18n.translate('xpack.alertzero.investigations.table.close', {
    defaultMessage: 'Close investigation',
  }),
  reopen: i18n.translate('xpack.alertzero.investigations.table.reopen', {
    defaultMessage: 'Reopen investigation',
  }),
});

export const TOASTS = Object.freeze({
  assignSuccess: i18n.translate('xpack.alertzero.investigations.toasts.assignSuccess', {
    defaultMessage: 'Assignees updated',
  }),
  assignError: i18n.translate('xpack.alertzero.investigations.toasts.assignError', {
    defaultMessage: 'Could not update assignees',
  }),
  reopenSuccess: i18n.translate('xpack.alertzero.investigations.toasts.reopenSuccess', {
    defaultMessage: 'Investigation reopened',
  }),
  retrySuccess: i18n.translate('xpack.alertzero.investigations.toasts.retrySuccess', {
    defaultMessage: 'Retrying the investigation',
  }),
  retryError: i18n.translate('xpack.alertzero.investigations.toasts.retryError', {
    defaultMessage: 'Could not retry the investigation',
  }),
  reopenError: i18n.translate('xpack.alertzero.investigations.toasts.reopenError', {
    defaultMessage: 'Could not reopen the investigation',
  }),
  closed: (title: string) =>
    i18n.translate('xpack.alertzero.investigations.toasts.closed', {
      defaultMessage: 'Investigation closed: {title}',
      values: { title },
    }),
  closedMany: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.toasts.closedMany', {
      defaultMessage: '{count} {count, plural, one {investigation} other {investigations}} closed',
      values: { count },
    }),
  undo: i18n.translate('xpack.alertzero.investigations.toasts.undo', {
    defaultMessage: 'Undo',
  }),
  undoCloseSuccess: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.toasts.undoCloseSuccess', {
      defaultMessage: '{count, plural, one {Investigation} other {# investigations}} reopened',
      values: { count },
    }),
  undoCloseError: (count: number) =>
    i18n.translate('xpack.alertzero.investigations.toasts.undoCloseError', {
      defaultMessage:
        'Could not reopen {count, plural, one {the investigation} other {# investigations}}',
      values: { count },
    }),
  severitySuccess: i18n.translate('xpack.alertzero.investigations.toasts.severitySuccess', {
    defaultMessage: 'Severity updated',
  }),
  severityError: i18n.translate('xpack.alertzero.investigations.toasts.severityError', {
    defaultMessage: 'Could not change the severity',
  }),
  viewSaved: i18n.translate('xpack.alertzero.investigations.toasts.viewSaved', {
    defaultMessage: 'View saved',
  }),
  viewSaveError: i18n.translate('xpack.alertzero.investigations.toasts.viewSaveError', {
    defaultMessage: 'Could not save the view',
  }),
  viewDeleted: i18n.translate('xpack.alertzero.investigations.toasts.viewDeleted', {
    defaultMessage: 'View deleted',
  }),
  viewDeleteError: i18n.translate('xpack.alertzero.investigations.toasts.viewDeleteError', {
    defaultMessage: 'Could not delete the view',
  }),
  linkCopied: i18n.translate('xpack.alertzero.investigations.toasts.linkCopied', {
    defaultMessage: 'Link copied',
  }),
  agentBuilderRequired: i18n.translate(
    'xpack.alertzero.investigations.toasts.agentBuilderRequired',
    {
      defaultMessage:
        'You need the Agent Builder Kibana privilege to view this investigation. Ask an administrator to update your role.',
    }
  ),
});

export const VIEWS = Object.freeze({
  title: i18n.translate('xpack.alertzero.investigations.views.title', {
    defaultMessage: 'Saved views',
  }),
  manage: i18n.translate('xpack.alertzero.investigations.views.manage', {
    defaultMessage: 'Rename or delete saved views',
  }),
  saveCurrent: i18n.translate('xpack.alertzero.investigations.views.saveCurrent', {
    defaultMessage: 'Save the current search and filters as a view',
  }),
  loadError: i18n.translate('xpack.alertzero.investigations.views.loadError', {
    defaultMessage: 'Could not load your saved views.',
  }),
  edit: (name: string) =>
    i18n.translate('xpack.alertzero.investigations.views.edit', {
      defaultMessage: 'Edit view {name}',
      values: { name },
    }),
  delete: (name: string) =>
    i18n.translate('xpack.alertzero.investigations.views.delete', {
      defaultMessage: 'Delete view {name}',
      values: { name },
    }),
  saveModalTitle: i18n.translate('xpack.alertzero.investigations.views.saveModalTitle', {
    defaultMessage: 'Save view',
  }),
  editModalTitle: i18n.translate('xpack.alertzero.investigations.views.editModalTitle', {
    defaultMessage: 'Edit view',
  }),
  nameLabel: i18n.translate('xpack.alertzero.investigations.views.nameLabel', {
    defaultMessage: 'Name',
  }),
  nameRequired: i18n.translate('xpack.alertzero.investigations.views.nameRequired', {
    defaultMessage: 'Enter a name.',
  }),
  saveHelp: i18n.translate('xpack.alertzero.investigations.views.saveHelp', {
    defaultMessage: 'The view keeps the current search, filters, date range and sort.',
  }),
  replaceState: i18n.translate('xpack.alertzero.investigations.views.replaceState', {
    defaultMessage: 'Replace what the view shows with the current search, filters and sort',
  }),
  save: i18n.translate('xpack.alertzero.investigations.views.save', { defaultMessage: 'Save' }),
  cancel: i18n.translate('xpack.alertzero.investigations.views.cancel', {
    defaultMessage: 'Cancel',
  }),
  deleteModalTitle: (name: string) =>
    i18n.translate('xpack.alertzero.investigations.views.deleteModalTitle', {
      defaultMessage: 'Delete view "{name}"?',
      values: { name },
    }),
  deleteModalBody: i18n.translate('xpack.alertzero.investigations.views.deleteModalBody', {
    defaultMessage: 'Only the view is deleted. Its investigations are not affected.',
  }),
  deleteConfirm: i18n.translate('xpack.alertzero.investigations.views.deleteConfirm', {
    defaultMessage: 'Delete',
  }),
});

export const GATES = Object.freeze({
  unavailableTitle: i18n.translate('xpack.alertzero.investigations.gates.unavailableTitle', {
    defaultMessage: 'Investigations are unavailable',
  }),
  unavailableBody: i18n.translate('xpack.alertzero.investigations.gates.unavailableBody', {
    defaultMessage: 'The Agentic Investigations plugin is not enabled in this deployment.',
  }),
  privilegesTitle: i18n.translate('xpack.alertzero.investigations.gates.privilegesTitle', {
    defaultMessage: 'Contact your administrator for access',
  }),
  privilegesBody: i18n.translate('xpack.alertzero.investigations.gates.privilegesBody', {
    defaultMessage:
      'To view investigations in this space, you need the Agentic Investigations Read privilege.',
  }),
});
