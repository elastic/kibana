/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { SkippedAggregateFilter } from '@kbn/esql-utils';

/**
 * Says why one aggregate's displayed values did not narrow the documents behind the row, in terms of
 * what the user wrote rather than what the cascade could not build.
 */
export const describeUnconstrainedAggregate = (skipped: SkippedAggregateFilter): string => {
    switch (skipped.reason) {
      case 'over_cap':
        return i18n.translate(
          'discover.dataCascade.row.cell.toolbar.unconstrainedAggregates.overCap',
          {
            defaultMessage:
              '{aggregate} displays {valueCount} values, more than the {max} a single filter carries.',
            values: {
              aggregate: skipped.aggregate,
              valueCount: skipped.valueCount,
              max: skipped.maxValues,
            },
          }
        );
      case 'column_defined_by_query':
        return i18n.translate(
          'discover.dataCascade.row.cell.toolbar.unconstrainedAggregates.columnDefinedByQuery',
          {
            defaultMessage:
              'The query creates the column {aggregate} collects, so its values cannot be matched against the documents.',
            values: { aggregate: skipped.aggregate },
          }
        );
      case 'aggregate_over_expression':
        return i18n.translate(
          'discover.dataCascade.row.cell.toolbar.unconstrainedAggregates.overExpression',
          {
            defaultMessage:
              '{aggregate} collects the result of an expression, which the documents do not hold.',
            values: { aggregate: skipped.aggregate },
          }
        );
      case 'unsupported_field':
        return i18n.translate(
          'discover.dataCascade.row.cell.toolbar.unconstrainedAggregates.unsupportedField',
          {
            defaultMessage: 'The field {aggregate} collects cannot be filtered on.',
            values: { aggregate: skipped.aggregate },
          }
        );
      default: {
        const exhaustiveCheck: never = skipped;
        return exhaustiveCheck;
      }
    }
  };
  