/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FilterableSource } from '@kbn/data-source';
import { buildFilter as buildRangeSliderFilter, hasSelection } from './filter_utils';

describe('hasSelection', () => {
  it.each([
    ['both bounds', ['5', '10']],
    ['only a lower bound', ['5', '']],
    ['only an upper bound', ['', '10']],
    ['a bound of zero', ['0', '']],
    ['a decimal bound', ['1.5', '']],
  ])('has a selection with %s', (_, value) => {
    expect(hasSelection(value)).toBe(true);
  });

  it.each([
    ['no value', undefined],
    ['an empty value', []],
    ['empty bounds', ['', '']],
    ['bounds that are not numbers', ['abc', 'def']],
  ])('has no selection with %s', (_, value) => {
    expect(hasSelection(value)).toBe(false);
  });
});

describe('buildFilter - range slider', () => {
  const CONTROL_ID = 'myControlId';
  const bytesField = { name: 'bytes', type: 'number' };
  const dataSource = {
    id: 'myDataViewId',
    title: 'logs-*',
    fields: [],
    getFieldByName: (name: string) => (name === bytesField.name ? bytesField : undefined),
    isTimeBased: () => false,
  } as unknown as FilterableSource;

  const buildFilter = (filterState: Partial<Parameters<typeof buildRangeSliderFilter>[2]> = {}) =>
    buildRangeSliderFilter(dataSource, CONTROL_ID, {
      field_name: bytesField.name,
      ...filterState,
    });

  it('has no filter without a field name', () => {
    expect(buildFilter({ field_name: '', value: ['5', '10'] })).toBeUndefined();
  });

  it('has no filter when the data source does not have the field', () => {
    expect(buildFilter({ field_name: 'missing', value: ['5', '10'] })).toBeUndefined();
  });

  it('has no filter without a selection', () => {
    expect(buildFilter({ value: undefined })).toBeUndefined();
    expect(buildFilter({ value: ['', ''] })).toBeUndefined();
    expect(buildFilter({ value: ['abc', 'def'] })).toBeUndefined();
  });

  it('builds a range filter between both bounds', () => {
    expect(buildFilter({ value: ['5', '10'] })).toMatchObject({
      meta: { type: 'range', key: bytesField.name, params: { gte: 5, lte: 10 } },
      query: { range: { [bytesField.name]: { gte: 5, lte: 10 } } },
    });
  });

  it('builds an open-ended range filter with only a lower bound', () => {
    expect(buildFilter({ value: ['5', ''] })?.meta.params).toEqual({
      gte: 5,
      lte: Infinity,
    });
  });

  it('builds an open-ended range filter with only an upper bound', () => {
    expect(buildFilter({ value: ['', '10'] })?.meta.params).toEqual({
      gte: -Infinity,
      lte: 10,
    });
  });

  it('ignores a bound that is not a number', () => {
    expect(buildFilter({ value: ['abc', '10'] })?.meta.params).toEqual({
      gte: -Infinity,
      lte: 10,
    });
  });

  it('marks the filter as controlled by the control', () => {
    expect(buildFilter({ value: ['5', '10'] })?.meta.controlledBy).toBe(CONTROL_ID);
  });

  it('adds the filter to the section of the control, when it is in one', () => {
    expect(buildFilter({ value: ['5', '10'], sectionId: 'mySection' })?.meta.group).toBe(
      'mySection'
    );
    expect(buildFilter({ value: ['5', '10'] })?.meta.group).toBeUndefined();
  });
});
