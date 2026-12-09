/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const BULK_ADD_NOTE = i18n.translate('xpack.securitySolution.bulkActions.addNote.title', {
  defaultMessage: 'Add note',
});

export const BULK_ADD_NOTE_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.bulkActions.addNote.ariaLabel',
  { defaultMessage: 'Note to add to each selected alert' }
);

export const BULK_ADD_NOTE_SUBMIT = i18n.translate(
  'xpack.securitySolution.bulkActions.addNote.submitButton',
  { defaultMessage: 'Add note' }
);

export const BULK_ADD_NOTE_SUCCESS = (count: number) =>
  i18n.translate('xpack.securitySolution.bulkActions.addNote.successToast', {
    values: { count },
    defaultMessage: 'Added the note to {count} {count, plural, =1 {alert} other {alerts}}.',
  });

export const BULK_ADD_NOTE_PARTIAL_FAILURE = (created: number, failed: number) =>
  i18n.translate('xpack.securitySolution.bulkActions.addNote.partialFailureToast', {
    values: { created, failed },
    defaultMessage:
      'Added the note to {created} {created, plural, =1 {alert} other {alerts}}. {failed} {failed, plural, =1 {alert} other {alerts}} failed.',
  });

export const BULK_ADD_NOTE_FAILED_ALERTS = (alertIds: string, shown: number, failed: number) =>
  i18n.translate('xpack.securitySolution.bulkActions.addNote.failedAlerts', {
    values: { alertIds, shown, failed },
    defaultMessage: 'Failed alerts ({shown} of {failed} shown): {alertIds}',
  });

export const BULK_ADD_NOTE_FAILURE = i18n.translate(
  'xpack.securitySolution.bulkActions.addNote.failureToast',
  { defaultMessage: 'Failed to add the note' }
);

export const BULK_ADD_NOTE_SELECTION_TOO_LARGE = (limit: number) =>
  i18n.translate('xpack.securitySolution.bulkActions.addNote.selectionTooLarge', {
    values: { limit },
    defaultMessage: 'You can add a note to at most {limit} alerts at a time.',
  });
