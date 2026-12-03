/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { clearInferenceConnectorCache, useNlGeneration } from './use_nl_generation';
import { useNlToEsqlCheck } from '../hooks/use_nl_to_esql_check';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';

jest.mock('../hooks/use_nl_to_esql_check', () => ({
  useNlToEsqlCheck: jest.fn().mockReturnValue(false),
}));

describe('useNlGeneration', () => {
  const coreStart = coreMock.createStart();

  const createWrapper =
    () =>
    ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={{ core: coreStart }}>{children}</KibanaContextProvider>
    );

  const defaultParams = {
    query: 'FROM test_index',
    onUpdateAndSubmitQuery: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    clearInferenceConnectorCache();
  });

  it('onNlSubmit does nothing when nlValue is empty', async () => {
    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    await act(async () => {
      await result.current.onNlSubmit();
    });

    expect(coreStart.http.post).not.toHaveBeenCalled();
  });

  it('onNlSubmit calls onNlResult and keeps the prompt until the result is accepted', async () => {
    const onNlResult = jest.fn();
    (coreStart.http.post as jest.Mock).mockResolvedValue({ content: 'FROM logs | LIMIT 10' });

    const { result } = renderHook(() => useNlGeneration({ ...defaultParams, onNlResult }), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('show me logs'));
    await act(async () => {
      await result.current.onNlSubmit();
    });

    expect(onNlResult).toHaveBeenCalledWith(
      'FROM logs | LIMIT 10',
      expect.objectContaining({ onAccept: expect.any(Function) })
    );
    expect(defaultParams.onUpdateAndSubmitQuery).not.toHaveBeenCalled();
    expect(result.current.nlValue).toBe('show me logs');

    act(() => onNlResult.mock.calls[0][1].onAccept());

    expect(result.current.nlValue).toBe('');
  });

  it('onNlSubmit falls back to onUpdateAndSubmitQuery when onNlResult is not provided', async () => {
    (coreStart.http.post as jest.Mock).mockResolvedValue({ content: 'FROM logs | LIMIT 10' });

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('show me logs'));
    await act(async () => {
      await result.current.onNlSubmit();
    });

    expect(defaultParams.onUpdateAndSubmitQuery).toHaveBeenCalledWith('FROM logs | LIMIT 10');
    expect(result.current.nlValue).toBe('');
  });

  it('onNlSubmit shows the server error message on failure', async () => {
    (coreStart.http.post as jest.Mock).mockRejectedValue({
      body: { message: 'Connector unavailable', statusCode: 503 },
    });

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('show me logs'));
    await act(async () => {
      await result.current.onNlSubmit();
    });

    expect(coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith({
      title: 'Connector unavailable',
    });
    expect(result.current.nlValue).toBe('show me logs');
  });

  it('onNlSubmit shows the fallback message when the error has no body message', async () => {
    (coreStart.http.post as jest.Mock).mockRejectedValue(new Error('network error'));

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('show me logs'));
    await act(async () => {
      await result.current.onNlSubmit();
    });

    expect(coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith({
      title: 'Failed to generate ES|QL query',
    });
    expect(result.current.nlValue).toBe('show me logs');
  });

  it('onStopGeneration aborts the request, clears loading state and nlValue', async () => {
    (coreStart.http.post as jest.Mock).mockImplementation(() => new Promise(() => {}));

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('show me logs'));
    act(() => {
      result.current.onNlSubmit();
    });

    expect(result.current.isNlLoading).toBe(true);

    act(() => result.current.onStopGeneration());

    expect(result.current.isNlLoading).toBe(false);
    expect(result.current.nlValue).toBe('');
  });

  it('does not clear a new prompt when a stopped request later settles', async () => {
    let resolveFirst: (value: { content: string }) => void = () => {};
    (coreStart.http.post as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('first prompt'));
    act(() => {
      result.current.onNlSubmit();
    });
    act(() => result.current.onStopGeneration());
    act(() => result.current.setNlValue('second prompt'));

    await act(async () => {
      resolveFirst({ content: 'FROM first' });
    });

    expect(result.current.nlValue).toBe('second prompt');
    expect(result.current.isNlLoading).toBe(false);
  });

  it('does not reset an in-flight second request when a stopped request settles', async () => {
    let resolveFirst: (value: { content: string }) => void = () => {};
    (coreStart.http.post as jest.Mock)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(() => new Promise(() => {}));

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('first prompt'));
    act(() => {
      result.current.onNlSubmit();
    });
    act(() => result.current.onStopGeneration());
    act(() => result.current.setNlValue('second prompt'));
    act(() => {
      result.current.onNlSubmit();
    });

    expect(result.current.isNlLoading).toBe(true);

    await act(async () => {
      resolveFirst({ content: 'FROM first' });
    });

    expect(result.current.nlValue).toBe('second prompt');
    expect(result.current.isNlLoading).toBe(true);
  });

  it('onNlSubmit is a no-op when already loading', async () => {
    (coreStart.http.post as jest.Mock).mockImplementation(() => new Promise(() => {}));

    const { result } = renderHook(() => useNlGeneration(defaultParams), {
      wrapper: createWrapper(),
    });

    act(() => result.current.setNlValue('show me logs'));
    act(() => {
      result.current.onNlSubmit();
    });

    expect(result.current.isNlLoading).toBe(true);

    await act(async () => {
      await result.current.onNlSubmit();
    });

    expect(coreStart.http.post).toHaveBeenCalledTimes(1);
  });

  describe('esql.visor_nl_completed', () => {
    const createTelemetryService = () => ({
      trackVisorNlSubmitted: jest.fn(),
      trackVisorNlCompleted: jest.fn(),
    });

    const renderWithTelemetry = (params: Partial<Parameters<typeof useNlGeneration>[0]> = {}) => {
      const telemetry = createTelemetryService();
      const hook = renderHook(
        () =>
          useNlGeneration({
            ...defaultParams,
            telemetryService: telemetry as unknown as ESQLEditorTelemetryService,
            ...params,
          }),
        { wrapper: createWrapper() }
      );
      act(() => hook.result.current.setNlValue('show me logs'));
      return { ...hook, telemetry };
    };

    const submit = async (result: { current: ReturnType<typeof useNlGeneration> }) => {
      await act(async () => {
        await result.current.onNlSubmit();
      });
    };

    it('reports applied with the server status and attempts', async () => {
      (coreStart.http.post as jest.Mock).mockResolvedValue({
        content: 'FROM logs | LIMIT 10',
        status: 'invalid',
        pipeline: { attempts: 3 },
      });
      const { result, telemetry } = renderWithTelemetry();

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith({
        outcome: 'applied',
        status: 'invalid',
        attempts: 3,
        durationMs: expect.any(Number),
        contextQueryLength: defaultParams.query.length,
      });
      expect(telemetry.trackVisorNlSubmitted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlSubmitted).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, generatedQueryLength: 20 })
      );
    });

    it('reports unchanged when the query is the current one, and still hands it on', async () => {
      const onNlResult = jest.fn();
      (coreStart.http.post as jest.Mock).mockResolvedValue({
        content: `  ${defaultParams.query}\n`,
        status: 'valid',
      });
      const { result, telemetry } = renderWithTelemetry({ onNlResult });

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'unchanged', status: 'valid' })
      );
      expect(onNlResult).toHaveBeenCalledWith(`  ${defaultParams.query}\n`, expect.anything());
    });

    it('reports empty when the response has no query, without the submitted event', async () => {
      (coreStart.http.post as jest.Mock).mockResolvedValue({ status: 'no_query' });
      const { result, telemetry } = renderWithTelemetry();

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'empty', status: 'no_query' })
      );
      expect(telemetry.trackVisorNlSubmitted).not.toHaveBeenCalled();
      expect(defaultParams.onUpdateAndSubmitQuery).not.toHaveBeenCalled();
    });

    it('reports failed with the HTTP status and the server code', async () => {
      (coreStart.http.post as jest.Mock).mockRejectedValue({
        response: { status: 500 },
        body: {
          statusCode: 500,
          message: 'Could not discover a suitable index',
          attributes: { code: 'source_not_determined', stage: 'selection' },
        },
      });
      const { result, telemetry } = renderWithTelemetry();

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: 'failed',
          httpStatus: 500,
          errorCode: 'source_not_determined',
        })
      );
      expect(telemetry.trackVisorNlSubmitted).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, errorCode: '500' })
      );
    });

    it('reports failed with the HTTP status of a proxy error without a JSON body', async () => {
      (coreStart.http.post as jest.Mock).mockRejectedValue({ response: { status: 504 } });
      const { result, telemetry } = renderWithTelemetry();

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'failed', httpStatus: 504, errorCode: undefined })
      );
    });

    it('reports network_error when the request got no response', async () => {
      (coreStart.http.post as jest.Mock).mockRejectedValue(new Error('network error'));
      const { result, telemetry } = renderWithTelemetry();

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'network_error', httpStatus: undefined })
      );
    });

    it('reports aborted when Stop is clicked before the response arrives', async () => {
      (coreStart.http.post as jest.Mock).mockImplementation(
        (_path: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('Request was aborted')));
          })
      );
      const { result, telemetry } = renderWithTelemetry();

      let pending: Promise<void> = Promise.resolve();
      act(() => {
        pending = result.current.onNlSubmit();
      });
      await act(async () => {
        result.current.onStopGeneration();
        await pending;
      });

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'aborted' })
      );
      expect(telemetry.trackVisorNlSubmitted).not.toHaveBeenCalled();
    });

    it('reports aborted when the response arrives after Stop', async () => {
      let resolveRequest: (value: { content: string }) => void = () => {};
      (coreStart.http.post as jest.Mock).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRequest = resolve;
          })
      );
      const { result, telemetry } = renderWithTelemetry();

      act(() => {
        result.current.onNlSubmit();
      });
      act(() => result.current.onStopGeneration());
      await act(async () => {
        resolveRequest({ content: 'FROM logs' });
      });

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'aborted' })
      );
      expect(telemetry.trackVisorNlSubmitted).not.toHaveBeenCalled();
    });

    it('reports once when handing on the result throws', async () => {
      const onNlResult = jest.fn(() => {
        throw new Error('editor unavailable');
      });
      (coreStart.http.post as jest.Mock).mockResolvedValue({ content: 'FROM logs' });
      const { result, telemetry } = renderWithTelemetry({ onNlResult });

      await submit(result);

      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledTimes(1);
      expect(telemetry.trackVisorNlCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'applied' })
      );
    });
  });

  describe('connector check', () => {
    beforeEach(() => {
      (useNlToEsqlCheck as jest.Mock).mockReturnValue(true);
    });

    afterEach(() => {
      (useNlToEsqlCheck as jest.Mock).mockReturnValue(false);
    });

    it('hasConnector is true when the connectors endpoint returns a non-empty array', async () => {
      (coreStart.http.get as jest.Mock).mockResolvedValue({ connectors: [{ id: 'c1' }] });

      const { result } = renderHook(() => useNlGeneration(defaultParams), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.hasConnector).toBe(true));
    });

    it('hasConnector is false when the connectors endpoint returns an empty array', async () => {
      (coreStart.http.get as jest.Mock).mockResolvedValue({ connectors: [] });

      const { result } = renderHook(() => useNlGeneration(defaultParams), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.hasConnector).toBe(false));
    });

    it('hasConnector is false when the connectors endpoint throws', async () => {
      (coreStart.http.get as jest.Mock).mockRejectedValue(new Error('network error'));

      const { result } = renderHook(() => useNlGeneration(defaultParams), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.hasConnector).toBe(false));
    });

    it('reuses the connector result for the next editor', async () => {
      (coreStart.http.get as jest.Mock).mockResolvedValue({ connectors: [{ id: 'c1' }] });
      const wrapper = createWrapper();
      const first = renderHook(() => useNlGeneration(defaultParams), { wrapper });

      await waitFor(() => expect(first.result.current.hasConnector).toBe(true));

      const second = renderHook(() => useNlGeneration(defaultParams), { wrapper });
      expect(second.result.current.hasConnector).toBe(true);
      expect(coreStart.http.get).toHaveBeenCalledTimes(1);
    });
  });
});
