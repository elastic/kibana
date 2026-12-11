/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { reportOncePerDocument } from './report_once_per_document';

const createHit = () => ({ id: '1', raw: {}, flattened: {} }) as unknown as DataTableRecord;

describe('reportOncePerDocument', () => {
  it('should report a key only once for the same document', () => {
    const hit = createHit();
    const report = jest.fn();

    reportOncePerDocument(hit, 'table|user.name', report);
    reportOncePerDocument(hit, 'table|user.name', report);

    expect(report).toHaveBeenCalledTimes(1);
  });

  it('should report each key for the same document', () => {
    const hit = createHit();
    const report = jest.fn();

    reportOncePerDocument(hit, 'table|user.name', report);
    reportOncePerDocument(hit, 'overview|user.name', report);

    expect(report).toHaveBeenCalledTimes(2);
  });

  it('should report the same key again for another document', () => {
    const report = jest.fn();

    reportOncePerDocument(createHit(), 'table|user.name', report);
    reportOncePerDocument(createHit(), 'table|user.name', report);

    expect(report).toHaveBeenCalledTimes(2);
  });
});
