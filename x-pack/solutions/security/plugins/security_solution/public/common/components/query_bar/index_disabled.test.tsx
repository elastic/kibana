/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { DataView } from '@kbn/data-views-plugin/public';
import { FilterManager } from '@kbn/data-plugin/public';
import { QueryBar } from '.';
import type { QueryBarComponentProps } from '.';
import { useKibana } from '../../lib/kibana';

jest.mock('../../lib/kibana');

const mockSearchBarRender = jest.fn();
jest.mock('@kbn/unified-search-plugin/public', () => ({
  SearchBar: (props: { isDisabled?: boolean }) => {
    mockSearchBarRender(props.isDisabled);
    return null;
  },
}));

const createDeferred = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe('QueryBar disabled state while it creates a data view', () => {
  const mockDataViewCreate = jest.fn();

  const getProps = (title: string): QueryBarComponentProps => ({
    indexPattern: { title, fields: [] },
    filterQuery: { query: 'here: query', language: 'kuery' },
    filterManager: new FilterManager(coreMock.createStart().uiSettings),
    filters: [],
    onSubmitQuery: jest.fn(),
    onSavedQuery: jest.fn(),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        data: {
          dataViews: { create: mockDataViewCreate, clearInstanceCache: jest.fn() },
        },
      },
    });
  });

  it('is never enabled in a render that already has the index pattern title', async () => {
    const creation = createDeferred<DataView>();
    mockDataViewCreate.mockReturnValue(creation.promise);

    // The rule form first renders the query bar without a title, then passes it in once the index
    // fields are fetched.
    const { rerender } = render(<QueryBar {...getProps('')} />);
    expect(mockSearchBarRender).toHaveBeenLastCalledWith(false);

    mockSearchBarRender.mockClear();
    rerender(<QueryBar {...getProps('logs-*')} />);

    expect(mockSearchBarRender.mock.calls.length).toBeGreaterThan(0);
    expect(mockSearchBarRender.mock.calls.every(([isDisabled]) => isDisabled === true)).toBe(true);

    mockSearchBarRender.mockClear();
    creation.resolve({ id: 'logs-*', title: 'logs-*' } as DataView);

    await waitFor(() => expect(mockSearchBarRender).toHaveBeenLastCalledWith(false));
  });
});
