/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { monaco, type MonacoMessage } from '@kbn/code-editor';

/** The warning shown when the query has no time field, so the time range does not apply to it. */
export const getNoTimeFieldWarning = (): MonacoMessage => ({
  message: i18n.translate('esqlEditor.query.noTimeFieldWarning', {
    defaultMessage:
      'No time field was detected for this data source, so the time range does not apply to it and the query runs over all of the data. To filter by time, add a condition on a date field that uses the ?_tstart and ?_tend parameters, for example: {example}',
    // Passed as a value, as `<date_field>` would be parsed as a tag by the i18n formatter.
    values: { example: '| WHERE <date_field> >= ?_tstart AND <date_field> < ?_tend' },
  }),
  startColumn: 1,
  startLineNumber: 1,
  endColumn: 1,
  endLineNumber: 1,
  severity: monaco.MarkerSeverity.Warning,
  code: 'noTimeField',
});
