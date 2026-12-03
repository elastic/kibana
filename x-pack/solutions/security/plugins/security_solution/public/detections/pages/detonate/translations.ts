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
export const STATUS_QUEUED = t('statusQueued', 'Queued');
export const STATUS_COMPLETE = t('statusComplete', 'Complete');
export const STATUS_ERROR = t('statusError', 'Error');
export const STATUS_IN_PROGRESS = t('statusInProgress', 'In progress');
export const COPY_HASH = t('copyHash', 'Copy hash');
export const STARTING_VM = t('startingVm', 'Starting VM');
export const SEARCH_PLACEHOLDER = t(
  'searchPlaceholder',
  'Search by file, hash, verdict, status or environment'
);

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
