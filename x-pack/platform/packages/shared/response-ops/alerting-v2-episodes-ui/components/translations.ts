/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** --- Assignee cell --- */
export const ASSIGNEE_CELL_EMPTY = i18n.translate('xpack.alertingV2EpisodesUi.assigneeCell.empty', {
  defaultMessage: '—',
});

export const ASSIGNEE_CELL_PROFILE_LOAD_ERROR = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeCell.profileLoadError',
  {
    defaultMessage: 'Could not load profile',
  }
);

export const ASSIGNEE_CELL_UNKNOWN_USER = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeCell.unknownUser',
  {
    defaultMessage: 'Unknown user',
  }
);

/** --- Rule fetch hook --- */
export const FETCH_RULE_ERROR = i18n.translate(
  'xpack.alertingV2EpisodesUi.hooks.useFetchRule.errorMessage',
  {
    defaultMessage: 'Failed to load rule',
  }
);

/** --- Rule cell --- */
export const RULE_CELL_EMPTY_RULE = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleCell.emptyRule',
  {
    defaultMessage: '—',
  }
);

export const RULE_CELL_MISSING_RULE_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleCell.missingRuleLabel',
  {
    defaultMessage: 'Unavailable rule',
  }
);

export const RULE_CELL_MISSING_RULE_TOOLTIP = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleCell.missingRuleTooltip',
  {
    defaultMessage:
      'This rule is not available. It may have been deleted, or you may not have access to it.',
  }
);

export const getRuleCellCopyRuleIdTooltip = (ruleId: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.ruleCell.copyRuleIdTooltip', {
    defaultMessage: 'Click to copy the full rule ID: {ruleId}',
    values: { ruleId },
  });

export const getDurationLowerBoundLabel = (duration: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.durationCell.lowerBoundLabel', {
    defaultMessage: '≥ {duration}',
    values: { duration },
  });

export const DURATION_LOWER_BOUND_TOOLTIP = i18n.translate(
  'xpack.alertingV2EpisodesUi.durationCell.lowerBoundTooltip',
  {
    defaultMessage:
      'The alert started before the selected time range, so its actual duration is longer. Widen the time range or open the alert to see it.',
  }
);

export const RULE_CELL_RULE_ID_COPIED = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleCell.ruleIdCopied',
  {
    defaultMessage: 'Rule ID copied',
  }
);

export const RULE_CELL_DETAILS_QUERY_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleCell.detailsQueryLabel',
  {
    defaultMessage: 'Query',
  }
);

export const SUPPRESSED_BY_MAINTENANCE_WINDOW = i18n.translate(
  'xpack.alertingV2EpisodesUi.suppressedCell.suppressedByMWBadge',
  {
    defaultMessage: 'Suppressed by maintenance window',
  }
);

/** --- Episodes histogram --- */
export const EPISODES_HISTOGRAM_CAP_WARNING = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesHistogram.capWarning',
  {
    defaultMessage: 'Results may be incomplete — too many alerts in this time range.',
  }
);

export const EPISODES_HISTOGRAM_QUERY_ERROR = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesHistogram.queryError',
  { defaultMessage: 'Failed to load histogram data.' }
);

export const EPISODES_FETCH_ERROR_RETRY = i18n.translate(
  'xpack.alertingV2EpisodesUi.fetchError.retry',
  { defaultMessage: 'Retry' }
);

export const EPISODES_LIST_FETCH_ERROR = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesList.fetchError',
  { defaultMessage: 'Unable to load alerts' }
);

/** --- Episodes KPIs --- */
export const EPISODES_KPIS_ALERTS_PANEL_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.alertsPanelTitle',
  { defaultMessage: 'Alerts' }
);

export const EPISODES_KPIS_ALERT_ACTIONS_PANEL_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.alertActionsPanelTitle',
  { defaultMessage: 'Alert actions' }
);

export const EPISODES_KPIS_ALERTS_COUNT = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.alertsCount',
  { defaultMessage: 'Alerts count' }
);

export const EPISODES_KPIS_FIRING_RULES = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.firingRules',
  { defaultMessage: 'Firing rules' }
);

export const EPISODES_KPIS_ASSIGNED_TO_ME = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.assignedToMe',
  { defaultMessage: 'Assigned to me' }
);

export const EPISODES_KPIS_UNASSIGNED_ALERTS = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.unassignedAlerts',
  { defaultMessage: 'Unassigned alerts' }
);

export const EPISODES_KPIS_ACKNOWLEDGED = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.acknowledged',
  { defaultMessage: 'Acknowledged' }
);

export const EPISODES_KPIS_SNOOZED = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.snoozed',
  { defaultMessage: 'Snoozed' }
);

export const EPISODES_KPIS_ERROR_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodesKpis.errorTitle',
  {
    defaultMessage: 'Unable to load alert statistics',
  }
);

/** --- Classic alert details flyout --- */
export const CLASSIC_ALERT_DETAILS_CLOSE = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.closeButton',
  {
    defaultMessage: 'Close',
  }
);

export const CLASSIC_ALERT_DETAILS_ERROR_BODY = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.errorBody',
  {
    defaultMessage:
      'The classic alert could not be loaded. It may have been deleted, or you may not have access to it.',
  }
);

export const CLASSIC_ALERT_DETAILS_ERROR_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.errorTitle',
  {
    defaultMessage: 'Unable to load classic alert',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELDS_TAB = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.fieldsTab',
  {
    defaultMessage: 'Fields',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_DURATION = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.duration',
  {
    defaultMessage: 'Duration',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_LAST_UPDATED = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.lastUpdated',
  {
    defaultMessage: 'Last updated',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_REASON = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.reason',
  {
    defaultMessage: 'Reason',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_RULE = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.rule',
  {
    defaultMessage: 'Rule',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_SEVERITY = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.severity',
  {
    defaultMessage: 'Severity',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_STARTED = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.started',
  {
    defaultMessage: 'Triggered',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_STATUS = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.status',
  {
    defaultMessage: 'Status',
  }
);

export const CLASSIC_ALERT_DETAILS_FIELD_TAGS = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.field.tags',
  {
    defaultMessage: 'Tags',
  }
);
export const CLASSIC_ALERT_DETAILS_LOADING = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.loading',
  {
    defaultMessage: 'Loading classic alert',
  }
);

export const CLASSIC_ALERT_DETAILS_OVERVIEW_TAB = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.overviewTab',
  {
    defaultMessage: 'Overview',
  }
);

export const CLASSIC_ALERT_DETAILS_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.classicAlertDetails.title',
  {
    defaultMessage: 'Classic rule alert',
  }
);

/** --- Episodes table --- */
export const EPISODES_LIST_TABLE_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.tableAriaLabel',
  {
    defaultMessage: 'Alerts table',
  }
);

export const EPISODES_LIST_COLUMN_ALERT_TAGS = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.tags',
  {
    defaultMessage: 'Alert tags',
  }
);

export const EPISODES_LIST_COLUMN_RULE_TAGS = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.ruleTags',
  {
    defaultMessage: 'Rule tags',
  }
);

export const EPISODES_LIST_COLUMN_ASSIGNEES = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.assignees',
  {
    defaultMessage: 'Assignee',
  }
);

export const EPISODES_LIST_COLUMN_SOURCE = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.source',
  {
    defaultMessage: 'Source',
  }
);

export const EPISODES_LIST_COLUMN_SUPPRESSED = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.suppressed',
  {
    defaultMessage: 'Suppressed',
  }
);

export const EPISODES_LIST_COLUMN_REASON = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.reason',
  {
    defaultMessage: 'Reason',
  }
);

export const EPISODES_LIST_COLUMN_GROUPING = i18n.translate(
  'xpack.alertingV2EpisodesUi.episodes.columns.grouping',
  {
    defaultMessage: 'Grouping',
  }
);

export const EPISODES_LIST_ITEM_COUNT = (count: number) =>
  i18n.translate('xpack.alertingV2EpisodesUi.episodes.itemCount', {
    defaultMessage: 'Showing {count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });

export const EPISODES_LIST_ITEM_COUNT_CAPPED = (count: number) =>
  i18n.translate('xpack.alertingV2EpisodesUi.episodes.itemCountCapped', {
    defaultMessage: 'Showing first {count} alerts',
    values: { count },
  });

export const EPISODES_LIST_ITEM_COUNT_CAPPED_TOOLTIP = (count: number) =>
  i18n.translate('xpack.alertingV2EpisodesUi.episodes.itemCountCappedTooltip', {
    defaultMessage:
      'The table loads at most {count} alerts. Narrow the time range or filters to find others.',
    values: { count },
  });

export const ALERTS_LIST_ROW_HEIGHT_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.rowHeightLabel',
  {
    defaultMessage: 'Body cell lines',
  }
);

/** --- Alerts grouping --- */
export const ALERTS_GROUP_BY_OPTION_RULE = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.ruleDropDownOptionLabel',
  {
    defaultMessage: 'Rule',
  }
);

export const ALERTS_GROUP_BY_OPTION_GROUP = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.groupDropDownOptionLabel',
  {
    defaultMessage: 'Group',
  }
);

export const ALERTS_GROUP_BY_OPTION_SOURCE = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.sourceDropDownOptionLabel',
  {
    defaultMessage: 'Source',
  }
);

export const ALERTS_GROUP_BY_UNGROUPED_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.ungroupedLabel',
  {
    defaultMessage: 'Ungrouped',
  }
);

export const ALERTS_GROUP_BY_BUTTON_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.groupByButtonLabel',
  {
    defaultMessage: 'Group by',
  }
);

export const getAlertsGroupByButtonTooltip = (selected: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.groupByButtonTooltip', {
    defaultMessage: 'Group alerts by: {selected}',
    values: { selected },
  });

export const ALERTS_GROUP_BY_POPOVER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.popoverAriaLabel',
  {
    defaultMessage: 'Group alerts by',
  }
);

export const getAlertsGroupByPanelTitle = (maxLevels: number) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.selectGroupingsTitle', {
    defaultMessage: 'Select up to {maxLevels} groupings',
    values: { maxLevels },
  });

export const ALERTS_GROUP_BY_OPTION_NONE = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.noneDropDownOptionLabel',
  {
    defaultMessage: 'None',
  }
);

export const ALERTS_GROUP_BY_OPTION_CUSTOM_FIELD = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.customFieldDropDownOptionLabel',
  {
    defaultMessage: 'Custom field',
  }
);

export const ALERTS_GROUP_BY_CUSTOM_PANEL_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.customFieldPanelTitle',
  {
    defaultMessage: 'Group by custom field',
  }
);

export const ALERTS_GROUP_BY_CUSTOM_FIELD_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.customFieldLabel',
  {
    defaultMessage: 'Field',
  }
);

export const ALERTS_GROUP_BY_CUSTOM_FIELD_HELP_TEXT = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.customFieldDescription',
  {
    defaultMessage: 'Select an alert data field or classic alert field to group by.',
  }
);

export const ALERTS_GROUP_BY_CUSTOM_FIELD_PLACEHOLDER = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.customFieldPlaceholder',
  {
    defaultMessage: 'Select a field',
  }
);

export const ALERTS_GROUP_BY_CUSTOM_FIELD_ADD_BUTTON = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.customFieldAddButtonLabel',
  {
    defaultMessage: 'Add',
  }
);

export const getAlertsGroupByDragHandleAriaLabel = (field: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.dragHandleAriaLabel', {
    defaultMessage: 'Reorder {field} grouping',
    values: { field },
  });

export const ALERTS_GROUP_BY_UNGROUPED_TOOLTIP = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.ungroupedTooltip',
  {
    defaultMessage: 'There is no "group by" field selected in the rule definition.',
  }
);

export const getAlertsGroupNullTooltip = (field: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.nullGroupTooltip', {
    defaultMessage:
      'The selected group by field, {field}, is missing a value for this group of alerts.',
    values: { field },
  });

export const getAlertsGroupCountLabel = (count: number) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.groupCountLabel', {
    defaultMessage: '{count, plural, one {# group} other {# groups}}',
    values: { count },
  });

export const ALERTS_GROUP_BY_EMPTY_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.emptyStateTitle',
  {
    defaultMessage: 'No alerts found',
  }
);

export const ALERTS_GROUP_BY_EMPTY_DESCRIPTION = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.emptyStateDescription',
  {
    defaultMessage: 'No alerts match the current filters and time range.',
  }
);

export const getAlertsGroupFieldPrefix = (field: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.fieldPrefixLabel', {
    defaultMessage: '{field}:',
    values: { field },
  });

export const ALERTS_GROUP_GROUPS_SLOT_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.groupsSlotLabel',
  {
    defaultMessage: 'Groups:',
  }
);

export const ALERTS_GROUP_ALERTS_SLOT_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.alertsSlotLabel',
  {
    defaultMessage: 'Alerts:',
  }
);

export const ALERTS_GROUP_TAKE_ACTION_BUTTON = i18n.translate(
  'xpack.alertingV2EpisodesUi.alerts.grouping.takeActionButtonLabel',
  {
    defaultMessage: 'Take action',
  }
);

export const getAlertsGroupTakeActionAriaLabel = (groupLabel: string) =>
  i18n.translate('xpack.alertingV2EpisodesUi.alerts.grouping.takeActionAriaLabel', {
    defaultMessage: 'Take action for {groupLabel}',
    values: { groupLabel },
  });
