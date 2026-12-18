/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FilterableSource } from '@kbn/data-source';
import { buildFilter as buildOptionsListFilter } from './filter_utils';

describe('buildFilter - options list', () => {
  const CONTROL_ID = 'myControlId';
  const animalField = { name: 'animal.keyword', type: 'string' };
  const dataSource = {
    id: 'myDataViewId',
    title: 'animals-*',
    fields: [],
    getFieldByName: (name: string) => (name === animalField.name ? animalField : undefined),
    isTimeBased: () => false,
  } as unknown as FilterableSource;

  const buildFilter = (filterState: Partial<Parameters<typeof buildOptionsListFilter>[2]> = {}) =>
    buildOptionsListFilter(dataSource, CONTROL_ID, {
      field_name: animalField.name,
      ...filterState,
    });

  it('has no filter without a field name', () => {
    expect(buildFilter({ field_name: '', selected_options: ['dog'] })).toBeUndefined();
  });

  it('has no filter when the data source does not have the field', () => {
    expect(
      buildFilter({ field_name: 'missing.keyword', selected_options: ['dog'] })
    ).toBeUndefined();
  });

  it('has no filter without a selection', () => {
    expect(buildFilter({ selected_options: [] })).toBeUndefined();
    expect(buildFilter({ selected_options: undefined })).toBeUndefined();
  });

  it('builds a phrase filter for a single selection', () => {
    expect(buildFilter({ selected_options: ['dog'] })).toMatchObject({
      meta: { key: animalField.name },
      query: { match_phrase: { [animalField.name]: 'dog' } },
    });
  });

  it('builds a phrases filter for multiple selections', () => {
    expect(buildFilter({ selected_options: ['dog', 'cat'] })).toMatchObject({
      meta: { type: 'phrases', key: animalField.name, params: ['dog', 'cat'] },
    });
  });

  it('builds an exists filter when exists is selected, even when options are selected too', () => {
    expect(buildFilter({ exists_selected: true, selected_options: ['dog'] })).toMatchObject({
      meta: { key: animalField.name },
      query: { exists: { field: animalField.name } },
    });
  });

  it.each([
    ['a selection', { selected_options: ['dog'] }],
    ['multiple selections', { selected_options: ['dog', 'cat'] }],
    ['exists', { exists_selected: true }],
  ])('negates the filter for %s when the selections are excluded', (_, filterState) => {
    expect(buildFilter({ ...filterState, exclude: true })?.meta.negate).toBe(true);
    expect(buildFilter({ ...filterState, exclude: false })?.meta.negate).toBeFalsy();
  });

  it('marks the filter as controlled by the control', () => {
    expect(buildFilter({ selected_options: ['dog'] })?.meta.controlledBy).toBe(CONTROL_ID);
  });

  it('adds the section to the filter of the control, when it is in one', () => {
    expect(buildFilter({ selected_options: ['dog'], sectionId: 'mySection' })?.meta.group).toBe(
      'mySection'
    );
    expect(buildFilter({ selected_options: ['dog'] })?.meta.group).toBeUndefined();
  });
});
