/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AlertCounts,
  AlertCountsError,
  CombinedAlertCounts,
  ListQueryDiagnostic,
} from '../../../common';
import { uncountedAlertsReason } from '../reasons';
import { combineAlertCounts } from './combine_alert_counts';

const query = (indexPattern: string): ListQueryDiagnostic => ({
  indexPattern,
  engine: 'FROM',
  esql: `FROM ${indexPattern}`,
  params: [],
  rowCount: 1,
  error: null,
  took: null,
  documentsFound: null,
  valuesLoaded: null,
  rowsEmitted: null,
  cpuNanos: null,
  driverNanos: null,
  bytesRead: null,
  shards: null,
  isPartial: null,
});

const CLASSIC_QUERY = query('.alerts-*');
const V2_QUERY = query('.rule-events');

const countError = (
  kind: AlertCountsError['kind'],
  indexPattern = '.alerts-*'
): AlertCountsError => ({
  indexPattern,
  kind,
  status: null,
  reason: kind,
});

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

const kindsOf = ({ errors }: CombinedAlertCounts) => errors.map(({ kind }) => kind);

describe('combineAlertCounts', () => {
  it('returns the classic counts without their query when there are no v2 counts', () => {
    expect(combineAlertCounts(classicCounts(), undefined)).toEqual({
      byEntityId: { 'host:a': 2, 'host:b': 4 },
      inMaintenanceByEntityId: { 'host:a': 1 },
      errors: [],
    });
  });

  it('adds the counts of an entity that both systems count, and keeps the ones only one counts', () => {
    expect(combineAlertCounts(classicCounts(), v2Counts())).toEqual({
      byEntityId: { 'host:a': 5, 'host:b': 4, 'host:c': 1 },
      inMaintenanceByEntityId: { 'host:a': 3, 'host:c': 1 },
      errors: [],
    });
  });

  it('keeps every count when the two systems count different entities', () => {
    const combined = combineAlertCounts(
      classicCounts({ byEntityId: { 'host:a': 2 }, inMaintenanceByEntityId: {} }),
      v2Counts({ byEntityId: { 'host:c': 1 }, inMaintenanceByEntityId: {} })
    );

    expect(combined.byEntityId).toEqual({ 'host:a': 2, 'host:c': 1 });
    expect(combined.inMaintenanceByEntityId).toEqual({});
  });

  it('does not read an inherited property as a count', () => {
    const combined = combineAlertCounts(
      classicCounts({ byEntityId: { constructor: 1 } }),
      v2Counts({ byEntityId: { toString: 2 } })
    );

    expect(combined.byEntityId).toEqual({ constructor: 1, toString: 2 });
  });

  it('adds the counts and keeps the errors of both when both are partial or limited', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('partial')] }),
      v2Counts({ errors: [countError('limitReached')] })
    );

    expect(combined.byEntityId).toEqual({ 'host:a': 5, 'host:b': 4, 'host:c': 1 });
    expect(kindsOf(combined)).toEqual(['partial', 'limitReached']);
  });

  it('shows the v2 counts as partial when the classic counts failed', () => {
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
      errors: [
        {
          indexPattern: '.alerts-*',
          kind: 'partial',
          status: null,
          reason: uncountedAlertsReason(),
        },
      ],
    });
  });

  it('shows the classic counts as partial when the v2 counts failed', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('limitReached')] }),
      v2Counts({ errors: [countError('partial'), countError('failed', '.rule-events')] })
    );

    expect(combined.byEntityId).toEqual({ 'host:a': 2, 'host:b': 4 });
    expect(combined.inMaintenanceByEntityId).toEqual({ 'host:a': 1 });
    expect(kindsOf(combined)).toEqual(['limitReached', 'partial']);
  });

  it('names the index pattern of the failed error when the counts that failed have other errors first', () => {
    const combined = combineAlertCounts(
      classicCounts(),
      v2Counts({
        errors: [countError('unusable', '.alerts-v2-other'), countError('failed', '.rule-events')],
      })
    );

    expect(combined.errors).toEqual([
      {
        indexPattern: '.rule-events',
        kind: 'partial',
        status: null,
        reason: uncountedAlertsReason(),
      },
    ]);
  });

  it('words the error of the counts that failed without naming an alert system', () => {
    const reason = uncountedAlertsReason();

    expect(reason).toBe('some of the active alerts could not be counted');
    expect(reason).not.toMatch(/system|v2|classic/i);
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

      expect(combined.byEntityId).toEqual(known.byEntityId);
      expect(combined.inMaintenanceByEntityId).toEqual(known.inMaintenanceByEntityId);
      expect(combined.errors).toEqual([]);
      expect(combined).not.toHaveProperty('query');
    }
  );

  it('is unusable when both counts are unusable', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('unusable')] }),
      v2Counts({ errors: [countError('unusable')] })
    );

    expect(kindsOf(combined)).toEqual(['unusable', 'unusable']);
    expect(combined.byEntityId).toEqual({});
    expect(combined.inMaintenanceByEntityId).toEqual({});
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

      expect(kindsOf(combined)).toEqual(['failed']);
      expect(combined.byEntityId).toEqual({});
    }
  );

  it('is failed when both counts failed, keeping only their failed errors', () => {
    const combined = combineAlertCounts(
      classicCounts({ errors: [countError('partial'), countError('failed')] }),
      v2Counts({ errors: [countError('failed', '.rule-events')] })
    );

    expect(combined.errors).toEqual([countError('failed'), countError('failed', '.rule-events')]);
    expect(combined.byEntityId).toEqual({});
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
