/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useContext } from 'react';
import { act, render } from '@testing-library/react';
import { buildEmptyFilter, type Filter } from '@kbn/es-query';
import type { FilterableField, FilterableSource } from '@kbn/data-source';
import { FiltersBuilderContextType } from './context';
import type { FiltersBuilderActions } from './reducer';
import { isOperator } from '../filter_bar/filter_editor/lib/filter_operators';

let capturedDispatch: React.Dispatch<FiltersBuilderActions> | undefined;
let renderedFilters: Filter[] = [];

jest.mock('./filter_group', () => ({
  FilterGroup: ({ filters }: { filters: Filter[] }) => {
    const context = useContext(FiltersBuilderContextType);
    capturedDispatch = context.dispatch;
    renderedFilters = filters;
    return null;
  },
}));

// Import after mocking FilterGroup so FiltersBuilder uses the stubbed child.
// eslint-disable-next-line @kbn/compat/import-order
import { FiltersBuilder } from './filters_builder';

const mockField: FilterableField = {
  name: 'extension.raw',
  type: 'string',
  esTypes: ['keyword'],
  searchable: true,
  aggregatable: true,
  filterable: true,
};

const mockDataView = {
  id: 'dv-1',
  title: 'logstash-*',
  fields: [mockField],
  getFieldByName: (name: string) => (name === mockField.name ? mockField : undefined),
} as unknown as FilterableSource;

describe('FiltersBuilder', () => {
  beforeEach(() => {
    capturedDispatch = undefined;
    renderedFilters = [];
  });

  it('calls onChange synchronously inside dispatch before the next render', () => {
    const baseFilter = buildEmptyFilter(false, 'dv-1');
    const initialFilter: Filter = {
      ...baseFilter,
      meta: { ...baseFilter.meta, key: mockField.name },
    };
    const onChange = jest.fn();

    render(
      <FiltersBuilder filters={[initialFilter]} dataView={mockDataView} onChange={onChange} />
    );

    expect(onChange).not.toHaveBeenCalled();

    let calledBeforeRender = false;
    act(() => {
      capturedDispatch?.({
        type: 'updateFilter',
        payload: {
          dest: { path: '0', index: 0 },
          field: mockField,
          operator: isOperator,
          params: 'jpg',
        },
      });
      calledBeforeRender = onChange.mock.calls.length === 1;
    });

    expect(calledBeforeRender).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0][0].meta).toMatchObject({
      key: 'extension.raw',
      params: { query: 'jpg' },
    });
    expect(onChange.mock.calls[0][0][0].query).toEqual({
      match_phrase: { 'extension.raw': 'jpg' },
    });
  });

  it('does not call onChange when the filters prop updates internal state', () => {
    const firstFilter = buildEmptyFilter(false, 'dv-1');
    const secondFilter = buildEmptyFilter(false, 'dv-2');
    const onChange = jest.fn();

    const { rerender } = render(
      <FiltersBuilder filters={[firstFilter]} dataView={mockDataView} onChange={onChange} />
    );

    rerender(
      <FiltersBuilder filters={[secondFilter]} dataView={mockDataView} onChange={onChange} />
    );

    expect(onChange).not.toHaveBeenCalled();
    expect(renderedFilters).toEqual([secondFilter]);
  });

  it('builds consecutive synchronous dispatches on top of the latest reducer state', () => {
    const initialFilter = buildEmptyFilter(false, 'dv-1');
    const onChange = jest.fn();

    render(
      <FiltersBuilder filters={[initialFilter]} dataView={mockDataView} onChange={onChange} />
    );

    act(() => {
      capturedDispatch?.({
        type: 'updateFilter',
        payload: {
          dest: { path: '0', index: 0 },
          field: mockField,
        },
      });
      capturedDispatch?.({
        type: 'updateFilter',
        payload: {
          dest: { path: '0', index: 0 },
          field: mockField,
          operator: isOperator,
          params: 'png',
        },
      });
    });

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0][0].meta).toMatchObject({
      key: 'extension.raw',
      params: { query: 'png' },
    });
    expect(onChange.mock.calls[1][0][0].query).toEqual({
      match_phrase: { 'extension.raw': 'png' },
    });
    expect(renderedFilters[0].query).toEqual({
      match_phrase: { 'extension.raw': 'png' },
    });
  });
});
