/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertCounts, AlertCountsError } from '@kbn/entity-inventory-plugin/common';
import { QUERIES_FIXTURE } from '../performance_overlay/__fixtures__/list_diagnostics';
import {
  ALERT_COUNT_COLUMN_ID,
  areAlertCountsIncomplete,
  areAlertCountsKnown,
  combineAlertCounts,
  getAlertCountsProblem,
  withAlertCounts,
} from './alert_counts';

const countError = (kind: AlertCountsError['kind']): AlertCountsError => ({
  indexPattern: '.alerts-*',
  kind,
  status: null,
  reason: kind,
});

const counts = (errors: AlertCountsError[] = []): AlertCounts => ({
  byEntityId: { 'host:a': 3 },
  inMaintenanceByEntityId: {},
  query: null,
  errors,
});

/** The counts of a response that has no `errors` list, which the type does not allow. */
const withoutErrorsList = (alertCounts: AlertCounts): AlertCounts => {
  Reflect.deleteProperty(alertCounts, 'errors');
  return alertCounts;
};

const ROWS = [
  { 'entity.id': 'host:a', 'host.name': 'a' },
  { 'entity.id': 'host:b', 'host.name': 'b' },
];

const countsOf = (alertCounts: AlertCounts | undefined) =>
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

describe('combineAlertCounts', () => {
  const [CLASSIC_QUERY, V2_QUERY] = QUERIES_FIXTURE;

  const classicCounts = (overrides: Partial<AlertCounts> = {}): AlertCounts => ({
    byEntityId: { 'host:a': 2, 'host:b': 4 },
    inMaintenanceByEntityId: { 'host:a': 1 },
    query: CLASSIC_QUERY,
    errors: [],
    ...overrides,
  });

  const v2Counts = (overrides: Partial<AlertCounts> = {}): AlertCounts => ({
    byEntityId: { 'host:a': 3, 'host:c': 1 },
    inMaintenanceByEntityId: { 'host:a': 2, 'host:c': 1 },
    query: V2_QUERY,
    errors: [],
    ...overrides,
  });

  const kindsOf = (alertCounts: AlertCounts | undefined) =>
    alertCounts?.errors.map(({ kind }) => kind);

  it('returns the classic counts themselves when there are no v2 counts', () => {
    const classic = classicCounts();

    expect(combineAlertCounts(classic, undefined)).toBe(classic);
  });

  it('returns the v2 counts when there are no classic counts', () => {
    const v2 = v2Counts();

    expect(combineAlertCounts(undefined, v2)).toBe(v2);
  });

  it('returns nothing when there are no counts at all', () => {
    expect(combineAlertCounts(undefined, undefined)).toBeUndefined();
  });

  it('adds the counts of an entity that both systems count, and keeps the ones only one counts', () => {
    expect(combineAlertCounts(classicCounts(), v2Counts())).toEqual({
      byEntityId: { 'host:a': 5, 'host:b': 4, 'host:c': 1 },
      inMaintenanceByEntityId: { 'host:a': 3, 'host:c': 1 },
      query: CLASSIC_QUERY,
      errors: [],
    });
  });

  it('keeps every count when the two systems count different entities', () => {
    const combined = combineAlertCounts(
      classicCounts({ byEntityId: { 'host:a': 2 }, inMaintenanceByEntityId: {} }),
      v2Counts({ byEntityId: { 'host:c': 1 }, inMaintenanceByEntityId: {} })
    );

    expect(combined?.byEntityId).toEqual({ 'host:a': 2, 'host:c': 1 });
    expect(combined?.inMaintenanceByEntityId).toEqual({});
  });

  it('does not read an inherited property as a count', () => {
    const combined = combineAlertCounts(
      classicCounts({ byEntityId: { constructor: 1 } }),
      v2Counts({ byEntityId: { toString: 2 } })
    );

    expect(combined?.byEntityId).toEqual({ constructor: 1, toString: 2 });
  });

  it('adds the counts and keeps the errors of both when both are partial or limited', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('partial')] }),
      v2Counts({ errors: [countError('limitReached')] })
    );

    expect(combined?.byEntityId).toEqual({ 'host:a': 5, 'host:b': 4, 'host:c': 1 });
    expect(kindsOf(combined)).toEqual(['partial', 'limitReached']);
    expect(getAlertCountsProblem(combined)).toBe('incomplete');
  });

  it('shows the v2 counts as incomplete when the classic counts failed', () => {
    const combined = combineAlertCounts(
      classicCounts({
        byEntityId: {},
        inMaintenanceByEntityId: {},
        errors: [countError('failed')],
      }),
      v2Counts()
    );

    expect(combined).toEqual({
      byEntityId: { 'host:a': 3, 'host:c': 1 },
      inMaintenanceByEntityId: { 'host:a': 2, 'host:c': 1 },
      query: CLASSIC_QUERY,
      errors: [expect.objectContaining({ kind: 'partial', status: null })],
    });
    expect(getAlertCountsProblem(combined)).toBe('incomplete');
  });

  it('shows the classic counts as incomplete when the v2 counts failed', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('limitReached')] }),
      v2Counts({ errors: [countError('partial'), countError('failed')] })
    );

    expect(combined?.byEntityId).toEqual({ 'host:a': 2, 'host:b': 4 });
    expect(combined?.inMaintenanceByEntityId).toEqual({ 'host:a': 1 });
    expect(kindsOf(combined)).toEqual(['limitReached', 'partial']);
    expect(getAlertCountsProblem(combined)).toBe('incomplete');
  });

  it.each([
    ['classic', [countError('unusable')], [], v2Counts()],
    ['v2', [], [countError('unusable')], classicCounts()],
    ['partial classic', [countError('partial'), countError('unusable')], [], v2Counts()],
  ])(
    'shows the other counts as they are when the %s counts are unusable',
    (_system, classicErrors, v2Errors, known) => {
      const combined = combineAlertCounts(
        classicCounts({ errors: classicErrors }),
        v2Counts({ errors: v2Errors })
      );

      expect(combined?.byEntityId).toEqual(known.byEntityId);
      expect(combined?.inMaintenanceByEntityId).toEqual(known.inMaintenanceByEntityId);
      expect(combined?.errors).toEqual([]);
      expect(combined?.query).toBe(CLASSIC_QUERY);
      expect(getAlertCountsProblem(combined)).toBeUndefined();
    }
  );

  it('is unusable when both counts are unusable', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('unusable')] }),
      v2Counts({ errors: [countError('unusable')] })
    );

    expect(getAlertCountsProblem(combined)).toBe('unusable');
    expect(combined?.byEntityId).toEqual({});
  });

  it.each([
    ['classic', [countError('unusable')], [countError('failed')]],
    ['v2', [countError('failed')], [countError('unusable')]],
  ])(
    'is failed when the %s counts are unusable and the other ones failed',
    (_system, classicErrors, v2Errors) => {
      const combined = combineAlertCounts(
        classicCounts({ errors: classicErrors }),
        v2Counts({ errors: v2Errors })
      );

      expect(getAlertCountsProblem(combined)).toBe('failed');
      expect(kindsOf(combined)).toEqual(['failed']);
      expect(combined?.byEntityId).toEqual({});
    }
  );

  it('is failed when both counts failed', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('failed')] }),
      v2Counts({ errors: [countError('failed')] })
    );

    expect(getAlertCountsProblem(combined)).toBe('failed');
    expect(combined?.byEntityId).toEqual({});
  });

  it('treats counts without an errors list as failed', () => {
    const combined = combineAlertCounts(
      withoutErrorsList(classicCounts()),
      v2Counts({ errors: [countError('unusable')] })
    );

    expect(getAlertCountsProblem(combined)).toBe('failed');
  });

  it.each([
    ['both are known', [countError('partial')], [countError('limitReached')]],
    ['one failed', [countError('partial')], [countError('failed')]],
    ['one is unusable', [countError('unusable')], []],
  ])('does not change the counts it is given when %s', (_case, classicErrors, v2Errors) => {
    const classic = classicCounts({ errors: classicErrors });
    const v2 = v2Counts({ errors: v2Errors });
    const classicBefore = structuredClone(classic);
    const v2Before = structuredClone(v2);

    combineAlertCounts(classic, v2);

    expect(classic).toEqual(classicBefore);
    expect(v2).toEqual(v2Before);
  });
});
