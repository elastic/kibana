/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, waitFor, act } from '@testing-library/react';
import type { HttpStart } from '@kbn/core/public';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import { EsqlSource, registerEsqlSourceInDataViewsCache } from '@kbn/data-source';
import { useKqlDataView } from './use_kql_data_view';

jest.mock('@kbn/data-source', () => ({
  EsqlSource: { create: jest.fn() },
  registerEsqlSourceInDataViewsCache: jest.fn(),
}));

const mockCreate = EsqlSource.create as jest.Mock;
const mockRegister = registerEsqlSourceInDataViewsCache as jest.Mock;

const http = {} as HttpStart;
const dataViews = {} as DataViewsPublicPluginStart;
const dataViewOf = (id: string) => ({ id }) as unknown as DataView;

type Props = Parameters<typeof useKqlDataView>[0];
const baseProps: Props = {
  query: 'FROM logs-* | LIMIT 10',
  isVisible: true,
  isKqlFocused: true,
  http,
  dataViews,
  pickerProjectRouting: undefined,
};

const renderKqlDataView = (props: Partial<Props> = {}) =>
  renderHook((current: Props) => useKqlDataView(current), {
    initialProps: { ...baseProps, ...props },
  });

// A lookup that answers when the test says so
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('useKqlDataView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreate.mockImplementation(async ({ query }: { query: string }) => ({ query }));
    mockRegister.mockImplementation(async (_dataViews: unknown, source: { query: string }) =>
      dataViewOf(source.query)
    );
  });

  it('loads the fields of the source of the query once the KQL input is focused', async () => {
    const { result } = renderKqlDataView();

    await waitFor(() => expect(result.current).toEqual(dataViewOf('FROM logs-*')));
    expect(mockCreate).toHaveBeenCalledWith({
      query: 'FROM logs-*',
      http,
      projectRouting: undefined,
      // Only the fields are needed, so the time field is not requested
      resolveTimeField: false,
    });
    expect(mockRegister).toHaveBeenCalledWith(dataViews, { query: 'FROM logs-*' }, http);
  });

  it('looks nothing up while the KQL input is not focused', () => {
    const { result } = renderKqlDataView({ isKqlFocused: false });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(result.current).toBeUndefined();
  });

  it('looks the source up with the project routing chosen in the picker', async () => {
    const { result } = renderKqlDataView({ pickerProjectRouting: '_alias:space1' });

    await waitFor(() => expect(result.current).toBeDefined());
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ projectRouting: '_alias:space1' })
    );
  });

  it('keeps the fields after blur, and while the query reads from the same source', async () => {
    const { result, rerender } = renderKqlDataView();
    await waitFor(() => expect(result.current).toBeDefined());

    rerender({ ...baseProps, isKqlFocused: false, query: 'FROM logs-* | LIMIT 10 | WHERE a > 1' });
    expect(result.current).toEqual(dataViewOf('FROM logs-*'));
    rerender({ ...baseProps, isKqlFocused: true, query: 'FROM logs-* | WHERE a > 1' });

    expect(result.current).toEqual(dataViewOf('FROM logs-*'));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
  });

  it('drops the fields of another source at once, then loads those of the new source', async () => {
    const { result, rerender } = renderKqlDataView();
    await waitFor(() => expect(result.current).toEqual(dataViewOf('FROM logs-*')));
    const metrics = deferred<{ query: string }>();
    mockCreate.mockReturnValueOnce(metrics.promise);

    rerender({ ...baseProps, query: 'FROM metrics-*' });
    expect(result.current).toBeUndefined();

    await act(async () => metrics.resolve({ query: 'FROM metrics-*' }));
    await waitFor(() => expect(result.current).toEqual(dataViewOf('FROM metrics-*')));
  });

  it('ignores an answer that arrives after the source has changed', async () => {
    const logs = deferred<{ query: string }>();
    mockCreate.mockReturnValueOnce(logs.promise);
    const { result, rerender } = renderKqlDataView();

    rerender({ ...baseProps, query: 'FROM metrics-*' });
    await waitFor(() => expect(result.current).toEqual(dataViewOf('FROM metrics-*')));

    await act(async () => logs.resolve({ query: 'FROM logs-*' }));

    expect(result.current).toEqual(dataViewOf('FROM metrics-*'));
  });

  it('drops the fields it had when looking the same source up again fails', async () => {
    const { result, rerender } = renderKqlDataView();
    await waitFor(() => expect(result.current).toEqual(dataViewOf('FROM logs-*')));
    rerender({ ...baseProps, isKqlFocused: false });
    mockCreate.mockRejectedValueOnce(new Error('no such index'));

    rerender({ ...baseProps, isKqlFocused: true });

    await waitFor(() => expect(result.current).toBeUndefined());
  });

  it('shows no fields when the first lookup fails', async () => {
    mockCreate.mockRejectedValueOnce(new Error('no such index'));
    const { result } = renderKqlDataView();

    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    await act(async () => undefined);

    expect(result.current).toBeUndefined();
  });

  it('has no fields, and looks nothing up, when the query has no source', async () => {
    const { result, rerender } = renderKqlDataView();
    await waitFor(() => expect(result.current).toBeDefined());
    mockCreate.mockClear();

    rerender({ ...baseProps, query: 'ROW x = 1' });

    expect(result.current).toBeUndefined();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('forgets the fields when the visor is hidden', async () => {
    const { result, rerender } = renderKqlDataView();
    await waitFor(() => expect(result.current).toBeDefined());

    rerender({ ...baseProps, isVisible: false });

    expect(result.current).toBeUndefined();
  });
});
