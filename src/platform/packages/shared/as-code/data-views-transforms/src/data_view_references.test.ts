/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AsCodeDataView } from '@kbn/as-code-data-views-schema';
import { extractDataViewReference, injectDataViewReference } from './data_view_references';

describe('data view references', () => {
  it('extracts the ID and restores the ID remapped on import', () => {
    const { dataView, references } = extractDataViewReference(
      { type: 'data_view_reference', ref_id: 'logs' },
      { refNamePrefix: 'tabs[0]' }
    );

    expect(dataView).toEqual({
      type: 'data_view_reference',
      ref_name: 'tabs[0].data_source.ref_id',
    });
    expect(references).toEqual([
      { name: 'tabs[0].data_source.ref_id', type: 'index-pattern', id: 'logs' },
    ]);
    const remapped = [{ ...references[0], id: 'imported-logs' }];
    expect(injectDataViewReference(dataView, remapped)).toEqual({
      type: 'data_view_reference',
      ref_id: 'imported-logs',
    });
  });

  it('keeps an inline data view and its runtime fields without extracting a reference', () => {
    const spec: AsCodeDataView = {
      type: 'data_view_spec',
      index_pattern: 'logs-*',
      field_settings: { status: { type: 'keyword', script: 'emit("ok")' } },
    };
    const { dataView, references } = extractDataViewReference(spec);

    expect(references).toEqual([]);
    expect(injectDataViewReference(dataView, references)).toEqual(spec);
  });

  it('requires a matching data view reference', () => {
    const { dataView } = extractDataViewReference({ type: 'data_view_reference', ref_id: 'logs' });
    const references = [{ name: 'data_source.ref_id', type: 'dashboard', id: '1' }];
    expect(() => injectDataViewReference(dataView, references)).toThrow(
      'Could not find reference for data_source.ref_id'
    );
  });
});
