/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewSpec } from '@kbn/data-views-types';
import { cloneDeep } from 'lodash';
import { getInlineDataViewId } from './get_inline_data_view_id';
import { fromStoredDataView } from './from_stored_data_view';
import { toStoredDataView } from './to_stored_data_view';

const runtimeSpec: DataViewSpec = {
  title: 'logs-*',
  timeFieldName: '@timestamp',
  runtimeFieldMap: {
    bytes_runtime: { type: 'long', script: { source: 'emit(doc["bytes"].value)' } },
  },
};

// Fixed vectors extracted from #295658, with the shared inline- prefix.
const identityCases: Array<[string, DataViewSpec, string]> = [
  [
    'only a title',
    { title: 'logs-*' },
    'inline-ed31009dbebc01f5de69f9a1051cfea5838ac927f7894da9e63fa8e37a2c4566',
  ],
  [
    'a runtime field',
    runtimeSpec,
    'inline-6304de431ceaf4f5d9a8c49b99c634ec13a2a8a028c596c2c1d7940d8ef40731',
  ],
  [
    'field filters',
    { ...runtimeSpec, sourceFilters: [{ value: 'secret.*' }, { value: 'internal.*' }] },
    'inline-c6b93fda9f218052fae0dcbbd6fb080138fe83835da34d30da8ae796031a9810',
  ],
  [
    'a field format and label',
    {
      ...runtimeSpec,
      fieldFormats: { bytes_runtime: { id: 'number', params: { pattern: '0,0.00' } } },
      fieldAttrs: { bytes_runtime: { customLabel: 'Bytes transferred' } },
    },
    'inline-d81657e5864fbd6a85c17616c1e6bd55c0dd14b6a5905d53c25eb227cf37b98d',
  ],
  [
    'a composite runtime field',
    {
      ...runtimeSpec,
      runtimeFieldMap: {
        bytes_runtime: {
          type: 'composite',
          script: { source: 'emit("value", doc["bytes"].value)' },
          fields: { value: { type: 'long' } },
        },
      },
    },
    'inline-0ee83246d4554f45102127fe37796b40d39d1f3258f85a796b4adb078149bf5f',
  ],
];

describe('getInlineDataViewId', () => {
  it.each(identityCases)(
    'keeps the fixed ID for %s across serialization',
    (_description, spec, expectedId) => {
      const input = cloneDeep(spec);
      expect(getInlineDataViewId(input)).toBe(expectedId);
      expect(input).toEqual(spec);
      const restored = toStoredDataView(fromStoredDataView(spec));
      if (typeof restored === 'string') throw new Error('Expected an inline spec');
      expect(getInlineDataViewId(restored)).toBe(expectedId);
    }
  );

  it.each<[string, Partial<DataViewSpec>]>([
    ['an empty name', { name: '' }],
    ['the default name', { name: 'logs-*' }],
    ['default hidden indices', { allowHidden: false }],
    ['empty maps', { fieldAttrs: {}, fieldFormats: {}, sourceFilters: [] }],
    ['popularity only', { fieldAttrs: { bytes: { count: 3 } } }],
    ['empty settings', { fieldAttrs: { bytes: {} } }],
    ['local metadata', { id: 'uuid', version: 'version', managed: true, allowNoIndex: true }],
  ])('ignores %s', (_description, changes) => {
    expect(getInlineDataViewId({ ...runtimeSpec, ...changes })).toBe(
      getInlineDataViewId(runtimeSpec)
    );
  });

  it.each<[string, Partial<DataViewSpec>]>([
    ['index pattern', { title: 'other-*' }],
    ['time field', { timeFieldName: 'event.created' }],
    ['no time field', { timeFieldName: undefined }],
    ['name', { name: 'Other logs' }],
    ['hidden indices', { allowHidden: true }],
    ['field filters', { sourceFilters: [{ value: 'secret.*' }] }],
    ['field label', { fieldAttrs: { bytes: { customLabel: 'Bytes' } } }],
    ['field description', { fieldAttrs: { bytes: { customDescription: 'Response size' } } }],
    ['field format', { fieldFormats: { bytes: { id: 'number', params: { pattern: '0.00' } } } }],
    [
      'runtime script',
      { runtimeFieldMap: { bytes_runtime: { type: 'long', script: { source: 'emit(2)' } } } },
    ],
  ])('changes the ID for a different %s', (_description, changes) => {
    expect(getInlineDataViewId({ ...runtimeSpec, ...changes })).not.toBe(
      getInlineDataViewId(runtimeSpec)
    );
  });

  it('ignores object key order and field filter order without mutating the input', () => {
    const input: DataViewSpec = {
      sourceFilters: [{ value: 'secret.*' }, { value: 'internal.*' }],
      runtimeFieldMap: {
        bytes_runtime: { script: { source: 'emit(doc["bytes"].value)' }, type: 'long' },
      },
      title: 'logs-*',
      timeFieldName: '@timestamp',
    };
    const original = cloneDeep(input);
    expect(getInlineDataViewId(input)).toBe(
      getInlineDataViewId({
        ...runtimeSpec,
        sourceFilters: [{ value: 'internal.*' }, { value: 'secret.*' }],
      })
    );
    expect(input).toEqual(original);
  });

  it('normalizes format defaults', () => {
    expect(
      getInlineDataViewId({ ...runtimeSpec, fieldFormats: { bytes: { id: 'duration' } } })
    ).toBe(
      getInlineDataViewId({
        ...runtimeSpec,
        fieldFormats: {
          bytes: {
            id: 'duration',
            params: { inputFormat: 'seconds', outputFormat: 'humanize' },
          },
        },
      })
    );
  });

  it('includes scripted fields and ignores their popularity and cached non-scripted fields', () => {
    const scriptedField = {
      name: 'bytes',
      type: 'number',
      scripted: true,
      searchable: true,
      aggregatable: true,
      script: 'return 1',
      lang: 'painless',
    };
    const spec = { ...runtimeSpec, fields: { bytes: scriptedField } };
    const id = getInlineDataViewId(spec);
    expect(id).not.toBe(getInlineDataViewId(runtimeSpec));
    expect(id).not.toBe(
      getInlineDataViewId({ ...spec, fields: { bytes: { ...scriptedField, script: 'return 2' } } })
    );
    expect(id).not.toBe(
      getInlineDataViewId({ ...spec, fields: { bytes: { ...scriptedField, lang: 'expression' } } })
    );
    expect(id).toBe(
      getInlineDataViewId({
        ...spec,
        fieldAttrs: { bytes: { count: 42 } },
        fields: {
          ...spec.fields,
          cached: {
            name: 'cached',
            type: 'string',
            scripted: false,
            searchable: true,
            aggregatable: true,
          },
        },
      })
    );
  });

  it('rejects definitions without an index pattern', () => {
    expect(() => getInlineDataViewId({})).toThrow('without `title`');
  });
});
