/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export * from '../../common/translations';
export * from '../user_profiles/translations';
export {
  OPEN as STATUS_OPEN,
  IN_PROGRESS as STATUS_IN_PROGRESS,
  CLOSED as STATUS_CLOSED,
} from '@kbn/cases-components/src/status/translations';

export const NO_CASES = i18n.translate('xpack.cases.similarCaseTable.noCases.title', {
  defaultMessage: 'No cases to display',
});

export const NO_CASES_BODY = i18n.translate('xpack.cases.similarCaseTable.noCases.readonly.body', {
  defaultMessage: 'Edit your filter settings.',
});

export const SIMILARITY_REASON = i18n.translate('xpack.cases.similarCaseTable.similarities.title', {
  defaultMessage: 'Shared observables',
});

export const SHARED_OBSERVABLES_COUNT = (count: number) =>
  i18n.translate('xpack.cases.similarCaseTable.similarities.count', {
    values: { count },
    defaultMessage: '{count, plural, one {# shared observable} other {# shared observables}}',
  });

export const SHARED_OBSERVABLES_FLYOUT_TITLE = i18n.translate(
  'xpack.cases.similarCaseTable.sharedObservablesFlyout.title',
  { defaultMessage: 'Shared observables' }
);

export const ONLY_FIRST_SHARED_LISTED = (listed: number) =>
  i18n.translate('xpack.cases.similarCaseTable.sharedObservablesFlyout.partialList', {
    values: { listed },
    defaultMessage:
      '{listed, plural, one {Only the first shared observable is listed here.} other {Only the first # shared observables are listed here.}}',
  });

export const SEARCH_SHARED_VALUES = i18n.translate(
  'xpack.cases.similarCaseTable.sharedObservablesFlyout.searchPlaceholder',
  { defaultMessage: 'Search values' }
);

export const NO_MATCHING_SHARED_OBSERVABLES = i18n.translate(
  'xpack.cases.similarCaseTable.sharedObservablesFlyout.noMatches',
  { defaultMessage: 'No shared observables match your search or type filter.' }
);

export const NO_MATCHING_LISTED_SHARED_OBSERVABLES = (listed: number) =>
  i18n.translate('xpack.cases.similarCaseTable.sharedObservablesFlyout.noListedMatches', {
    values: { listed },
    defaultMessage:
      '{listed, plural, one {The listed shared observable does not match your search or type filter.} other {None of the first # shared observables match your search or type filter.}}',
  });

export const SHARED_OBSERVABLES_LOAD_ERROR = i18n.translate(
  'xpack.cases.similarCaseTable.sharedObservablesFlyout.loadError',
  { defaultMessage: 'Shared observables could not be loaded. Close the flyout and try again.' }
);

export const COPY_VALUE = i18n.translate(
  'xpack.cases.similarCaseTable.sharedObservablesFlyout.copyValue',
  { defaultMessage: 'Copy value' }
);

export const COPIED = i18n.translate(
  'xpack.cases.similarCaseTable.sharedObservablesFlyout.copied',
  {
    defaultMessage: 'Copied',
  }
);

export const TABLE_CAPTION = i18n.translate('xpack.cases.similarCaseTable.tableCaption', {
  defaultMessage: 'Similar cases',
});
