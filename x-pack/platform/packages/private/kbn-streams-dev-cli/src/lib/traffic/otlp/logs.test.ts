/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappedLog } from './logs';
import { buildOtlpLogsRequest, toSeverity } from './logs';

const createLog = (resourceKey: string): MappedLog => ({
  resourceKey,
  resourceAttributes: [{ key: 'service.name', value: { stringValue: 'payment' } }],
  scopeName: 'payment',
  record: {
    timeUnixNano: '1767225600123000000',
    observedTimeUnixNano: '1767225600123000000',
    ...toSeverity('info'),
    body: { stringValue: 'Payment authorized' },
    attributes: [],
  },
});

describe('toSeverity', () => {
  it('gives the number and the upper-case text of a level', () => {
    expect(toSeverity('warn')).toEqual({ severityNumber: 13, severityText: 'WARN' });
    expect(toSeverity('ERROR')).toEqual({ severityNumber: 17, severityText: 'ERROR' });
  });

  it('falls back to the number of INFO for a level it does not know', () => {
    expect(toSeverity('notice').severityNumber).toBe(9);
  });
});

describe('buildOtlpLogsRequest', () => {
  it('groups records by the resource that emitted them', () => {
    const { resourceLogs } = buildOtlpLogsRequest([
      createLog('production/payment/pod-a'),
      createLog('production/payment/pod-b'),
      createLog('production/payment/pod-a'),
    ]);

    expect(resourceLogs.map(({ scopeLogs }) => scopeLogs[0].logRecords.length)).toEqual([2, 1]);
    expect(resourceLogs[0].scopeLogs[0].scope).toEqual({ name: 'payment' });
  });
});
