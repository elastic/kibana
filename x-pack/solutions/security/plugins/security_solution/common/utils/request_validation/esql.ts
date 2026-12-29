/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqlSequenceSourceQuery } from '@kbn/securitysolution-utils';

export const ESQL_EQL_SEQUENCE_SUPPRESSION_ERROR =
  '"alert_suppression" is not supported for an ES|QL rule that runs an EQL sequence query';

interface ValidationPayload {
  type?: string;
  query?: string;
  alert_suppression?: unknown;
}

/**
 * The ES|QL rule type suppresses alerts row by row. An EQL sequence query, run with the `EQL`
 * source command, returns several rows for each sequence, and the rule type does not suppress
 * sequences. Reject the combination instead of creating alerts that are not suppressed.
 */
export const validateEsqlAlertSuppression = (props: ValidationPayload): string[] => {
  if (props.type !== 'esql' || props.alert_suppression == null) {
    return [];
  }

  return isEqlSequenceSourceQuery(props.query) ? [ESQL_EQL_SEQUENCE_SUPPRESSION_ERROR] : [];
};
