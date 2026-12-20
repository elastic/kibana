/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataSource } from '../../../common';
import { DataSourceClass } from './data_source_class';

describe('DataSourceClass', () => {
  it('exposes the wrapped data source', () => {
    const dataSource: DataSource = { name: 'source-1', type: 'gcs', description: '', settings: {} };
    const wrapped = new DataSourceClass(dataSource);

    expect(wrapped.dataSource).toBe(dataSource);
    expect(wrapped.name).toBe('source-1');
    expect(wrapped.type).toBe('gcs');
  });
});
