/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertCountsError, CombinedAlertCounts } from '@kbn/entity-inventory-plugin/common';
import {
  ALERT_COUNT_COLUMN_ID,
  areAlertCountsIncomplete,
  areAlertCountsKnown,
  getAlertCountsProblem,
  getEntitiesWithAlertsCount,
  withAlertCounts,
} from './alert_counts';

const countError = (kind: AlertCountsError['kind']): AlertCountsError => ({
  indexPattern: '.alerts-*',
  kind,
  status: null,
  reason: kind,
});

const counts = (errors: AlertCountsError[] = []): CombinedAlertCounts => ({
  byEntityId: { 'host:a': 3 },
  inMaintenanceByEntityId: {},
  errors,
});

/** The counts of a response that has no `errors` list, which the type does not allow. */
const withoutErrorsList = (alertCounts: CombinedAlertCounts): CombinedAlertCounts => {
  Reflect.deleteProperty(alertCounts, 'errors');
  return alertCounts;
};

const ROWS = [
  { 'entity.id': 'host:a', 'host.name': 'a' },
  { 'entity.id': 'host:b', 'host.name': 'b' },
];

const countsOf = (alertCounts: CombinedAlertCounts | undefined) =>
  withAlertCounts(ROWS, alertCounts).map((row) => row[ALERT_COUNT_COLUMN_ID]);

describe('withAlertCounts', () => {
  it('adds each entity count to its row, and 0 for an entity the counts leave out', () => {
    expect(withAlertCounts(ROWS, counts())).toEqual([
      { 'entity.id': 'host:a', 'host.name': 'a', [ALERT_COUNT_COLUMN_ID]: 3 },
      { 'entity.id': 'host:b', 'host.name': 'b', [ALERT_COUNT_COLUMN_ID]: 0 },
    ]);
  });

  it.each(['partial', 'limitReached'] as const)(
    'keeps the counts and adds null for an entity the counts leave out when they are %s',
    (kind) => {
      expect(countsOf(counts([countError(kind)]))).toEqual([3, null]);
    }
  );

  it('adds null to every row when there are no counts', () => {
    expect(countsOf(undefined)).toEqual([null, null]);
  });

  it.each(['failed', 'unusable'] as const)('adds null to every row when the counts %s', (kind) => {
    expect(countsOf(counts([countError(kind)]))).toEqual([null, null]);
  });

  it('adds null to every row when the counts have no errors list', () => {
    expect(countsOf(withoutErrorsList(counts()))).toEqual([null, null]);
  });

  it('adds null to a row without an entity id', () => {
    expect(withAlertCounts([{ 'entity.id': null }], counts())).toEqual([
      { 'entity.id': null, [ALERT_COUNT_COLUMN_ID]: null },
    ]);
  });

  it('does not read an inherited property as a count', () => {
    expect(withAlertCounts([{ 'entity.id': 'constructor' }], counts())).toEqual([
      { 'entity.id': 'constructor', [ALERT_COUNT_COLUMN_ID]: 0 },
    ]);
  });
});

describe('areAlertCountsIncomplete', () => {
  it.each(['partial', 'limitReached'] as const)('is true when the counts are %s', (kind) => {
    expect(areAlertCountsIncomplete(counts([countError(kind)]))).toBe(true);
  });

  it('is false when the counts are complete', () => {
    expect(areAlertCountsIncomplete(counts())).toBe(false);
  });

  it('is false when there are no counts', () => {
    expect(areAlertCountsIncomplete(undefined)).toBe(false);
  });

  it('is false when the counts have no errors list', () => {
    expect(areAlertCountsIncomplete(withoutErrorsList(counts()))).toBe(false);
  });

  it.each(['failed', 'unusable'] as const)(
    'is false when the counts %s, as no count is shown',
    (kind) => {
      expect(areAlertCountsIncomplete(counts([countError('partial'), countError(kind)]))).toBe(
        false
      );
    }
  );
});

describe('getAlertCountsProblem', () => {
  it('is undefined when the counts are complete', () => {
    expect(getAlertCountsProblem(counts())).toBeUndefined();
  });

  it('is undefined when there are no counts', () => {
    expect(getAlertCountsProblem(undefined)).toBeUndefined();
  });

  it('is undefined when the counts have no errors list', () => {
    expect(getAlertCountsProblem(withoutErrorsList(counts()))).toBeUndefined();
  });

  it.each(['partial', 'limitReached'] as const)('is incomplete when the counts are %s', (kind) => {
    expect(getAlertCountsProblem(counts([countError(kind)]))).toBe('incomplete');
  });

  it('is failed when the counts failed, even when they are also partial', () => {
    expect(getAlertCountsProblem(counts([countError('partial'), countError('failed')]))).toBe(
      'failed'
    );
  });

  it('is unusable when the counts are unusable, even when they also failed', () => {
    expect(getAlertCountsProblem(counts([countError('failed'), countError('unusable')]))).toBe(
      'unusable'
    );
  });
});

describe('areAlertCountsKnown', () => {
  it('is true when the counts are complete', () => {
    expect(areAlertCountsKnown(counts())).toBe(true);
  });

  it.each(['partial', 'limitReached'] as const)('is true when the counts are %s', (kind) => {
    expect(areAlertCountsKnown(counts([countError(kind)]))).toBe(true);
  });

  it.each(['failed', 'unusable'] as const)('is false when the counts %s', (kind) => {
    expect(areAlertCountsKnown(counts([countError('partial'), countError(kind)]))).toBe(false);
  });

  it('is false when there are no counts', () => {
    expect(areAlertCountsKnown(undefined)).toBe(false);
  });

  it('is false when the counts have no errors list', () => {
    expect(areAlertCountsKnown(withoutErrorsList(counts()))).toBe(false);
  });
});

describe('getEntitiesWithAlertsCount', () => {
  const rows = [
    { 'entity.id': 'host:a', 'host.name': 'a' },
    { 'entity.id': 'host:b', 'host.name': 'b' },
    { 'entity.id': 'host:c', 'host.name': 'c' },
    { 'entity.id': null, 'host.name': 'no id' },
  ];
  const countsWith = (
    byEntityId: Record<string, number>,
    errors: AlertCountsError[] = []
  ): CombinedAlertCounts => ({ byEntityId, inMaintenanceByEntityId: {}, errors });

  it('counts the rows whose entity has at least one active alert', () => {
    expect(
      getEntitiesWithAlertsCount({
        rows,
        alertCounts: countsWith({ 'host:a': 3, 'host:b': 0, 'host:other': 7 }),
        truncated: false,
      })
    ).toEqual({ count: 1, truncated: false });
  });

  it('is 0 when no listed entity has an alert', () => {
    expect(
      getEntitiesWithAlertsCount({ rows, alertCounts: countsWith({}), truncated: false })
    ).toEqual({ count: 0, truncated: false });
  });

  it('is a lower bound when the list is truncated', () => {
    expect(
      getEntitiesWithAlertsCount({
        rows,
        alertCounts: countsWith({ 'host:a': 1, 'host:c': 2 }),
        truncated: true,
      })
    ).toEqual({ count: 2, truncated: true });
  });

  it.each(['partial', 'limitReached'] as const)(
    'is a lower bound when the counts are %s',
    (kind) => {
      expect(
        getEntitiesWithAlertsCount({
          rows,
          alertCounts: countsWith({ 'host:a': 1 }, [countError(kind)]),
          truncated: false,
        })
      ).toEqual({ count: 1, truncated: true });
    }
  );

  it.each(['failed', 'unusable'] as const)('is undefined when the counts %s', (kind) => {
    expect(
      getEntitiesWithAlertsCount({
        rows,
        alertCounts: countsWith({ 'host:a': 1 }, [countError(kind)]),
        truncated: false,
      })
    ).toBeUndefined();
  });

  it('is undefined when there are no counts', () => {
    expect(
      getEntitiesWithAlertsCount({ rows, alertCounts: undefined, truncated: false })
    ).toBeUndefined();
  });
});
