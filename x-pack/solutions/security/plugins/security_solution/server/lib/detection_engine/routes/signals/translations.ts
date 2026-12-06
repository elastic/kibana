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

export const ALERT_QUERY_TOO_DEEP_VALIDATION_ERROR = (maxDepth: number) =>
  i18n.translate('xpack.securitySolution.api.alertAssignees.queryTooDeepValidationError', {
    values: { maxDepth },
    defaultMessage: 'The query is nested deeper than the limit of { maxDepth } levels.',
  });

export const ALERT_QUERY_TOO_LARGE_VALIDATION_ERROR = (maxBytes: number) =>
  i18n.translate('xpack.securitySolution.api.alertAssignees.queryTooLargeValidationError', {
    values: { maxBytes },
    defaultMessage: 'The query is larger than the limit of { maxBytes } bytes.',
  });

export const ALERT_CLOSING_REASON_VALIDATION_ERROR = (reason: string) =>
  i18n.translate('xpack.securitySolution.api.alertStatus.reason.validationError', {
    values: { reason },
    defaultMessage: '{reason} is an invalid closing reason.',
  });
