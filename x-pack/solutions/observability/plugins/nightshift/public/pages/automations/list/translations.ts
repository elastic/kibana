/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const listLabels = {
  title: i18n.translate('xpack.nightshift.automations.pageTitle', {
    defaultMessage: 'Automations',
  }),
  create: i18n.translate('xpack.nightshift.automations.createButton', {
    defaultMessage: 'Create automation',
  }),
  search: i18n.translate('xpack.nightshift.automations.search', {
    defaultMessage: 'Search automations',
  }),
  status: i18n.translate('xpack.nightshift.automations.statusFilter', { defaultMessage: 'Status' }),
  team: i18n.translate('xpack.nightshift.automations.teamColumn', { defaultMessage: 'Team' }),
  tag: i18n.translate('xpack.nightshift.automations.tagFilter', { defaultMessage: 'Tag' }),
  author: i18n.translate('xpack.nightshift.automations.authorFilter', { defaultMessage: 'Author' }),
  trigger: i18n.translate('xpack.nightshift.automations.triggerFilter', {
    defaultMessage: 'Trigger',
  }),
  automationColumn: i18n.translate('xpack.nightshift.automations.automationColumn', {
    defaultMessage: 'Automations',
  }),
  destinationColumn: i18n.translate('xpack.nightshift.automations.destinationColumnLabel', {
    defaultMessage: 'Destination',
  }),
  slackThreadDestination: i18n.translate(
    'xpack.nightshift.automations.slackThreadDestinationLabel',
    {
      defaultMessage: 'Original Slack thread',
    }
  ),
  noDestination: i18n.translate('xpack.nightshift.automations.noDestinationLabel', {
    defaultMessage: 'No destination',
  }),
  lastRunColumn: i18n.translate('xpack.nightshift.automations.lastRunColumnLabel', {
    defaultMessage: 'Last run',
  }),
  lastRunTooltip: i18n.translate('xpack.nightshift.automations.lastRunColumnTooltip', {
    defaultMessage:
      'Start time of the latest recorded run, including skipped runs. The selected time range does not affect this value.',
  }),
  loadingLastRun: i18n.translate('xpack.nightshift.automations.loadingLastRunLabel', {
    defaultMessage: 'Loading last run',
  }),
  noRunsRecorded: i18n.translate('xpack.nightshift.automations.noRunsRecordedLabel', {
    defaultMessage: 'No runs recorded',
  }),
  lastRunUnavailable: i18n.translate('xpack.nightshift.automations.lastRunUnavailableLabel', {
    defaultMessage: 'Unavailable',
  }),
  lastRunLoadErrorTitle: i18n.translate('xpack.nightshift.automations.lastRunLoadErrorTitle', {
    defaultMessage: 'Could not load last run times',
  }),
  lastRunLoadErrorDescription: i18n.translate(
    'xpack.nightshift.automations.lastRunLoadErrorDescription',
    { defaultMessage: 'This only affects the Last run column.' }
  ),
  enabled: i18n.translate('xpack.nightshift.automations.enabledColumn', {
    defaultMessage: 'Enabled',
  }),
  rateLimitBody: i18n.translate('xpack.nightshift.automations.rateLimitBannerBody', {
    defaultMessage:
      'Further triggers will be skipped until the limit resets at midnight (UTC). Already started investigations will continue. You can still trigger investigations manually',
  }),
  showRateLimited: i18n.translate('xpack.nightshift.automations.rateLimitBannerShowRateLimited', {
    defaultMessage: 'Show rate-limited automations',
  }),
  limitReached: i18n.translate('xpack.nightshift.automations.limitReached', {
    defaultMessage: 'Daily trigger limit reached for today',
  }),
  usage: i18n.translate('xpack.nightshift.automations.usageColumn', {
    defaultMessage: "Today's usage",
  }),
  usageTooltip: i18n.translate('xpack.nightshift.automations.usageColumnTooltip', {
    defaultMessage:
      'Triggers used today of out the Daily trigger limit set on the automation. Resets at midnight (UTC).',
  }),
  any: i18n.translate('xpack.nightshift.automations.anyFilter', { defaultMessage: 'Any' }),
  last48Hours: i18n.translate('xpack.nightshift.automations.last48Hours', {
    defaultMessage: 'Last 48 hours',
  }),
  clone: i18n.translate('xpack.nightshift.automations.cloneAction', { defaultMessage: 'Clone' }),
  delete: i18n.translate('xpack.nightshift.automations.deleteAction', { defaultMessage: 'Delete' }),
  cancel: i18n.translate('xpack.nightshift.automations.cancelButton', { defaultMessage: 'Cancel' }),
  deleteBody: i18n.translate('xpack.nightshift.automations.deleteConfirmBody', {
    defaultMessage:
      "This automation and its backing workflow will be deleted. You can't undo this action.",
  }),
  emptyTitle: i18n.translate('xpack.nightshift.automations.emptyTitle', {
    defaultMessage: 'Automations run on triggers you define',
  }),
  emptyBody: i18n.translate('xpack.nightshift.automations.emptyBody', {
    defaultMessage:
      'When something happens in Slack, PagerDuty, or your stack, nightshift can investigate and respond automatically.',
  }),
  createCustom: i18n.translate('xpack.nightshift.automations.createCustomButton', {
    defaultMessage: 'Create custom automation',
  }),
  filteredEmptyTitle: i18n.translate('xpack.nightshift.automations.filteredEmptyTitle', {
    defaultMessage: 'No matching automations',
  }),
  filteredEmptyBody: i18n.translate('xpack.nightshift.automations.filteredEmptyBody', {
    defaultMessage: 'Try clearing search or filters.',
  }),
  clearSelection: i18n.translate('xpack.nightshift.automations.clearSelection', {
    defaultMessage: 'Clear selection',
  }),
  findTag: i18n.translate('xpack.nightshift.automations.findTag', {
    defaultMessage: 'Find tag...',
  }),
  findAuthor: i18n.translate('xpack.nightshift.automations.findAuthor', {
    defaultMessage: 'Find author...',
  }),
  clearFilters: i18n.translate('xpack.nightshift.automations.clearFilters', {
    defaultMessage: 'Clear filters',
  }),
  clearSearchAndFilters: i18n.translate('xpack.nightshift.automations.clearSearchAndFilters', {
    defaultMessage: 'Clear search and filters',
  }),
  noTagsYet: i18n.translate('xpack.nightshift.automations.noTagsYet', {
    defaultMessage: 'No tags yet',
  }),
  filterByStatus: i18n.translate('xpack.nightshift.automations.filterByStatus', {
    defaultMessage: 'Filter by status',
  }),
  filterByTags: i18n.translate('xpack.nightshift.automations.filterByTags', {
    defaultMessage: 'Filter by tags',
  }),
  filterByAuthor: i18n.translate('xpack.nightshift.automations.filterByAuthor', {
    defaultMessage: 'Filter by author',
  }),
  filterByTrigger: i18n.translate('xpack.nightshift.automations.filterByTrigger', {
    defaultMessage: 'Filter by trigger',
  }),
};

export const getDeleteConfirmTitle = (name: string) =>
  i18n.translate('xpack.nightshift.automations.deleteConfirmTitle', {
    defaultMessage: 'Delete "{name}"?',
    values: { name },
  });

export const getRateLimitTitle = (count: number) =>
  i18n.translate('xpack.nightshift.automations.rateLimitBannerTitle', {
    defaultMessage:
      '{count, plural, one {# automation} other {# automations}} reached daily run limit',
    values: { count },
  });

export const globalLimitLabels = {
  getTitle: (limit: number) =>
    i18n.translate('xpack.nightshift.automations.globalLimitBannerTitle', {
      defaultMessage: 'Automations reached a daily run limit of {limit} for this deployment',
      values: { limit },
    }),
  body: i18n.translate('xpack.nightshift.automations.globalLimitBannerBody', {
    defaultMessage:
      'Further triggers will be skipped until the limit resets at midnight (UTC). Already started investigations will continue.',
  }),
  zeroBody: i18n.translate('xpack.nightshift.automations.globalLimitBannerZeroBody', {
    defaultMessage:
      'Further triggers will be skipped until the limit is changed or enforcement is turned off. Already started investigations will continue.',
  }),
  zeroTotalBody: i18n.translate('xpack.nightshift.automations.totalLimitBannerZeroBody', {
    defaultMessage:
      'The limit covers automatic and manual investigations together. Further triggers will be skipped until the limit is changed or enforcement is turned off. Already started investigations will continue.',
  }),
  getTotalTitle: (limit: number) =>
    i18n.translate('xpack.nightshift.automations.totalLimitBannerTitle', {
      defaultMessage: 'Investigations reached a daily limit of {limit} for this deployment',
      values: { limit },
    }),
  totalBody: i18n.translate('xpack.nightshift.automations.totalLimitBannerBody', {
    defaultMessage:
      'The limit covers automatic and manual investigations together. Further triggers will be skipped until it resets at midnight (UTC). Already started investigations will continue.',
  }),
  goToSettings: i18n.translate('xpack.nightshift.automations.globalLimitBannerGoToSettings', {
    defaultMessage: 'Open settings',
  }),
};

export const runCountColumns = [
  {
    status: 'succeeded',
    name: i18n.translate('xpack.nightshift.automations.successfulColumn', {
      defaultMessage: 'Successful',
    }),
    tooltip: i18n.translate('xpack.nightshift.automations.successfulColumnTooltip', {
      defaultMessage: 'Successful runs in the selected time range.',
    }),
    width: '94px',
    getViewLabel: (count: number) =>
      i18n.translate('xpack.nightshift.automations.viewSuccessfulRuns', {
        defaultMessage: 'View {count} successful in run history',
        values: { count },
      }),
  },
  {
    status: 'failed',
    name: i18n.translate('xpack.nightshift.automations.failedColumn', {
      defaultMessage: 'Failed',
    }),
    tooltip: i18n.translate('xpack.nightshift.automations.failedColumnTooltip', {
      defaultMessage: 'Failed runs in the selected time range.',
    }),
    width: '64px',
    getViewLabel: (count: number) =>
      i18n.translate('xpack.nightshift.automations.viewFailedRuns', {
        defaultMessage: 'View {count} failed in run history',
        values: { count },
      }),
  },
  {
    status: 'skipped',
    name: i18n.translate('xpack.nightshift.automations.skippedColumn', {
      defaultMessage: 'Skipped',
    }),
    tooltip: i18n.translate('xpack.nightshift.automations.skippedColumnTooltip', {
      defaultMessage: 'Triggers skipped by the Daily trigger limit in the selected time range.',
    }),
    width: '76px',
    getViewLabel: (count: number) =>
      i18n.translate('xpack.nightshift.automations.viewSkippedRuns', {
        defaultMessage: 'View {count} skipped in run history',
        values: { count },
      }),
  },
] as const;
