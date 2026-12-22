/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const ALERT_TAGS_VALIDATION_ERROR = (duplicates: string) =>
  i18n.translate('xpack.securitySolution.api.alertTags.validationError', {
    values: { duplicates },
    defaultMessage:
      'Duplicate tags { duplicates } were found in the tags_to_add and tags_to_remove parameters.',
  });

export const NO_IDS_VALIDATION_ERROR = i18n.translate(
  'xpack.securitySolution.api.alertTags.noAlertIds',
  {
    defaultMessage: 'No alert ids were provided',
  }
);

export const ALERT_ASSIGNEES_VALIDATION_ERROR = (duplicates: string) =>
  i18n.translate('xpack.securitySolution.api.alertAssignees.validationError', {
    values: { duplicates },
    defaultMessage:
      'Duplicate assignees { duplicates } were found in the add and remove parameters.',
  });

export const ALERT_SELECTOR_VALIDATION_ERROR = i18n.translate(
  'xpack.securitySolution.api.alertAssignees.selectorValidationError',
  {
    defaultMessage: 'Either ids or query must be provided and not both in the same request.',
  }
);

export const ALERT_ASSIGNEES_COUNT_VALIDATION_ERROR = (maxAssignees: number) =>
  i18n.translate('xpack.securitySolution.api.alertAssignees.assigneesCountValidationError', {
    values: { maxAssignees },
    defaultMessage: 'A request can add or remove at most { maxAssignees } assignees.',
  });

export const ALERT_SELECTION_OVER_LIMIT_ERROR = (maxAlerts: number) =>
  i18n.translate('xpack.securitySolution.api.alertAssignees.selectionOverLimitError', {
    values: { maxAlerts },
    defaultMessage: 'The query matches more than { maxAlerts } alerts. Make the selection smaller.',
  });

export const ALERT_RUNTIME_FIELDS_COUNT_VALIDATION_ERROR = (maxFields: number) =>
  i18n.translate('xpack.securitySolution.api.alertQuery.runtimeFieldsCountValidationError', {
    values: { maxFields },
    defaultMessage: 'A request can hold at most { maxFields } runtime field names.',
  });

export const ALERT_CLOSING_REASON_VALIDATION_ERROR = (reason: string) =>
  i18n.translate('xpack.securitySolution.api.alertStatus.reason.validationError', {
    values: { reason },
    defaultMessage: '{reason} is an invalid closing reason.',
  });
