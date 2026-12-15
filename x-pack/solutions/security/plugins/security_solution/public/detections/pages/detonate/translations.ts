/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const t = (key: string, defaultMessage: string) =>
  i18n.translate(`xpack.securitySolution.detonatePage.${key}`, { defaultMessage });

export const PAGE_TITLE = t('title', 'Detonate');
export const TABLE_CAPTION = t('tableCaption', 'Recent detonations');
export const COLUMN_FILE = t('columnFile', 'File');
export const COLUMN_VERDICT = t('columnVerdict', 'Verdict');
export const COLUMN_SUBMITTED = t('columnSubmitted', 'Submitted');
export const SUBMIT_FILE_URL = t('submitFileUrl', 'Submit file/URL');
export const COLUMN_DETONATION = t('columnDetonation', 'Submitted by');
export const COLUMN_ACTIONS = t('columnActions', 'Actions');
export const ORIGIN_AUTO = t('originAuto', 'Auto-detonated');
export const ORIGIN_MANUAL = t('originManual', 'Submitted manually');
export const ACTION_VIEW_REPORT = t('actionViewReport', 'View report');
export const ACTION_VIEW_CASE = t('actionViewCase', 'View case');
export const ACTION_REDETONATE = t('actionRedetonate', 'Redetonate');
export const ACTION_VIEW_REPORT_DESCRIPTION = t(
  'actionViewReportDescription',
  'Open the behavior report'
);
export const ACTION_VIEW_CASE_DESCRIPTION = t(
  'actionViewCaseDescription',
  'Open the case this report is attached to'
);
export const ACTION_REDETONATE_DESCRIPTION = t(
  'actionRedetonateDescription',
  'Run this file again in the sandbox'
);
export const ACTION_DELETE = t('actionDelete', 'Delete');
export const ACTION_DELETE_DESCRIPTION = t('actionDeleteDescription', 'Delete this detonation');
export const SELECTED_COUNT = (count: number) =>
  i18n.translate('xpack.securitySolution.detonate.selectedCount', {
    defaultMessage: '{count} selected',
    values: { count },
  });
export const DELETE_CONFIRM_TITLE = (count: number) =>
  i18n.translate('xpack.securitySolution.detonate.deleteConfirmTitle', {
    defaultMessage: 'Delete {count, plural, one {this detonation} other {# detonations}}?',
    values: { count },
  });
export const DELETE_CONFIRM_BODY_ONE = (fileName: string) =>
  i18n.translate('xpack.securitySolution.detonate.deleteConfirmBodyOne', {
    defaultMessage: 'The detonation of {fileName} and its report will be deleted.',
    values: { fileName },
  });
export const DELETE_CONFIRM_BODY_MANY = (count: number) =>
  i18n.translate('xpack.securitySolution.detonate.deleteConfirmBodyMany', {
    defaultMessage: '{count} detonations and their reports will be deleted.',
    values: { count },
  });
export const DELETE_CONFIRM_CANCEL = t('deleteConfirmCancel', 'Cancel');
export const COLUMN_HASH = t('columnHash', 'Hash');
export const COLUMN_STATUS = t('columnStatus', 'Status');
export const COLUMN_ENVIRONMENT = t('columnEnvironment', 'Environment');
export const STATUS_QUEUED = t('statusQueued', 'Pending');
export const STATUS_COMPLETE = t('statusComplete', 'Complete');
export const STATUS_ERROR = t('statusError', 'Error');
export const STATUS_IN_PROGRESS = t('statusInProgress', 'In progress');
export const COPY_HASH = t('copyHash', 'Copy hash');
export const STARTING_VM = t('startingVm', 'Starting VM');
export const SEARCH_PLACEHOLDER = t(
  'searchPlaceholder',
  'Search by file, hash, verdict, status or environment'
);

export const WIDGETS_COLLAPSE = t('widgetsCollapse', 'Collapse the summary charts');
export const WIDGETS_EXPAND = t('widgetsExpand', 'Expand the summary charts');
export const WIDGETS_TOP_GAP = t('widgetsTopGap', 'Top coverage gap: ');
export const WIDGETS_TOP_INDICATOR = t('widgetsTopIndicator', 'Top indicator: ');
export const WIDGET_VERDICTS = t('widgetVerdicts', 'Verdicts');
export const WIDGET_TOP_INDICATORS = t(
  'widgetTopIndicators',
  'Top indicators across malicious samples'
);
export const WIDGET_TOP_INDICATORS_SUBTITLE = t(
  'widgetTopIndicatorsSubtitle',
  'Domains, IPs, malware families and YARA matches'
);
export const WIDGET_COVERAGE_GAPS = t('widgetCoverageGaps', 'Detection coverage gaps');
export const WIDGET_COVERAGE_GAPS_SUBTITLE = t(
  'widgetCoverageGapsSubtitle',
  'Top rules that fired in detonations but are disabled in your environment'
);
export const FILTER_VERDICT = t('filterVerdict', 'Verdict');
export const FILTER_SUBMITTED_BY = t('filterSubmittedBy', 'Submitted by');
export const FILTER_STATUS = t('filterStatus', 'Status');
export const WIDGET_TREND = t('widgetTrend', 'Detonations by day');
export const WIDGET_DETONATIONS = t('widgetDetonations', 'Detonations');

export const TOOLBAR_COLUMNS = t('toolbarColumns', 'Columns');
export const TOOLBAR_SORT_FIELDS = t('toolbarSortFields', 'Sort fields');
export const TOOLBAR_SORT_DIRECTION = t('toolbarSortDirection', 'Sort direction');
export const SORT_ASCENDING = t('sortAscending', 'Ascending');
export const SORT_DESCENDING = t('sortDescending', 'Descending');
export const CLEAR_SORT = (field: string) =>
  i18n.translate('xpack.securitySolution.detonate.clearSort', {
    defaultMessage: 'Clear sort by {field}',
    values: { field },
  });
export const TOOLBAR_FIELDS = t('toolbarFields', 'Fields');
export const TOOLBAR_FIND_FIELD = t('toolbarFindField', 'Find a field');
export const TOOLBAR_INSPECT = t('toolbarInspect', 'Inspect');
export const TOOLBAR_EXPORT = t('toolbarExport', 'Export detonations');
export const TOOLBAR_SHORTCUTS = t('toolbarShortcuts', 'Keyboard shortcuts');
export const TOOLBAR_DISPLAY = t('toolbarDisplay', 'Display settings');
export const TOOLBAR_FULL_SCREEN = t('toolbarFullScreen', 'Full screen');
export const TOOLBAR_EXIT_FULL_SCREEN = t('toolbarExitFullScreen', 'Exit full screen');
export const SHORTCUT_SEARCH = t('shortcutSearch', 'Focus the search');
export const SHORTCUT_EXIT_FULL_SCREEN = t('shortcutExitFullScreen', 'Exit full screen');
export const ROW_HEIGHT = t('rowHeight', 'Row height');
export const DENSITY_NORMAL = t('densityNormal', 'Normal');
export const DENSITY_COMPACT = t('densityCompact', 'Compact');
export const GROUP_NONE = t('groupNone', 'None');
export const GROUP_BY = (group: string) =>
  i18n.translate('xpack.securitySolution.detonate.groupBy', {
    defaultMessage: 'Group detonations by: {group}',
    values: { group },
  });
export const GROUP_NO_VERDICT = t('groupNoVerdict', 'No verdict yet');
export const DETONATIONS_COUNT = (count: number) =>
  i18n.translate('xpack.securitySolution.detonate.detonationsCount', {
    defaultMessage: '{count, plural, one {# detonation} other {# detonations}}',
    values: { count },
  });
export const UPDATED_JUST_NOW = t('updatedJustNow', 'Updated just now');
export const UPDATED_SECONDS_AGO = (seconds: number) =>
  i18n.translate('xpack.securitySolution.detonate.updatedSecondsAgo', {
    defaultMessage: 'Updated {seconds} seconds ago',
    values: { seconds },
  });
export const UPDATED_MINUTES_AGO = (minutes: number) =>
  i18n.translate('xpack.securitySolution.detonate.updatedMinutesAgo', {
    defaultMessage: 'Updated {minutes, plural, one {# minute} other {# minutes}} ago',
    values: { minutes },
  });

export const RANGE_TODAY = t('rangeToday', 'Today');
export const RANGE_LAST_7_DAYS = t('rangeLast7Days', 'Last 7 days');
export const RANGE_LAST_30_DAYS = t('rangeLast30Days', 'Last 30 days');
export const RANGE_LAST_90_DAYS = t('rangeLast90Days', 'Last 90 days');

export const FILTER_TIME = t('filterTime', 'Time');
export const RANGE_LAST_24_HOURS = t('rangeLast24Hours', 'Last 24 hours');
export const RANGE_CUSTOM = t('rangeCustom', 'Custom range');
export const RANGE_START = t('rangeStart', 'Start date');
export const RANGE_END = t('rangeEnd', 'End date');

export const GROUP_SELECT_UP_TO = (count: number) =>
  i18n.translate('xpack.securitySolution.detonate.groupSelectUpTo', {
    defaultMessage: 'Select up to {count} groupings',
    values: { count },
  });
export const GROUP_CUSTOM_FIELD = t('groupCustomField', 'Custom field');
export const GROUP_FILE_TYPE = t('groupFileType', 'File type');
export const GROUP_SUBMITTED_DAY = t('groupSubmittedDay', 'Submitted day');
