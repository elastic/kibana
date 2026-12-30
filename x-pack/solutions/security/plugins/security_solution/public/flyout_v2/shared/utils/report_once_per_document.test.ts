/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { MAX_REPORTED_KEYS, reportOncePerDocument } from './report_once_per_document';

const createHit = (id: string) => ({ id, raw: {}, flattened: {} }) as unknown as DataTableRecord;

describe('reportOncePerDocument', () => {
  it('should report a key only once for the same document', () => {
    const report = jest.fn();

    reportOncePerDocument(createHit('same'), 'table|user.name', report);
    reportOncePerDocument(createHit('same'), 'table|user.name', report);

    expect(report).toHaveBeenCalledTimes(1);
  });

  it('should report each key for the same document', () => {
    const report = jest.fn();

    reportOncePerDocument(createHit('keys'), 'table|user.name', report);
    reportOncePerDocument(createHit('keys'), 'overview|user.name', report);

    expect(report).toHaveBeenCalledTimes(2);
  });

  it('should report the same key again for another document', () => {
    const report = jest.fn();

    reportOncePerDocument(createHit('first'), 'table|user.name', report);
    reportOncePerDocument(createHit('second'), 'table|user.name', report);

    expect(report).toHaveBeenCalledTimes(2);
  });

  it('should report the oldest key again once the cap is exceeded', () => {
    const report = jest.fn();

    reportOncePerDocument(createHit('oldest'), 'table|user.name', report);
    for (let i = 0; i < MAX_REPORTED_KEYS; i++) {
      reportOncePerDocument(createHit(`cap-${i}`), 'table|user.name', report);
    }
    reportOncePerDocument(createHit('oldest'), 'table|user.name', report);

    expect(report).toHaveBeenCalledTimes(MAX_REPORTED_KEYS + 2);
  });
});
