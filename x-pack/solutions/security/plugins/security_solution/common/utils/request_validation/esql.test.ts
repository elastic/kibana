/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ESQL_EQL_SEQUENCE_SUPPRESSION_ERROR, validateEsqlAlertSuppression } from './esql';

const SEQUENCE_QUERY =
  'EQL logs-* "sequence by host.name [process where true] [network where true]" METADATA _id';
const EVENT_QUERY = 'EQL logs-* "process where true" METADATA _id';
const alertSuppression = { group_by: ['host.name'] };

describe('validateEsqlAlertSuppression', () => {
  it('rejects alert suppression on an EQL sequence query', () => {
    expect(
      validateEsqlAlertSuppression({
        type: 'esql',
        query: SEQUENCE_QUERY,
        alert_suppression: alertSuppression,
      })
    ).toEqual([ESQL_EQL_SEQUENCE_SUPPRESSION_ERROR]);
  });

  it('accepts an EQL sequence query without alert suppression', () => {
    expect(validateEsqlAlertSuppression({ type: 'esql', query: SEQUENCE_QUERY })).toEqual([]);
  });

  it('accepts alert suppression on an EQL event query', () => {
    expect(
      validateEsqlAlertSuppression({
        type: 'esql',
        query: EVENT_QUERY,
        alert_suppression: alertSuppression,
      })
    ).toEqual([]);
  });

  it('accepts alert suppression on a query without the EQL source command', () => {
    expect(
      validateEsqlAlertSuppression({
        type: 'esql',
        query: 'FROM logs-* METADATA _id',
        alert_suppression: alertSuppression,
      })
    ).toEqual([]);
  });

  it('does not apply to other rule types', () => {
    expect(
      validateEsqlAlertSuppression({
        type: 'eql',
        query: 'sequence by host.name [process where true] [network where true]',
        alert_suppression: alertSuppression,
      })
    ).toEqual([]);
  });
});
