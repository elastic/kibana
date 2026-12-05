/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, act } from '@testing-library/react';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import { useEditorLatencyTracking } from './use_latency_tracking';

const createTelemetryService = () =>
  ({
    trackInitLatency: jest.fn(),
    trackInputLatency: jest.fn(),
    trackSuggestionsLatency: jest.fn(),
    trackValidationLatency: jest.fn(),
  }) as unknown as jest.Mocked<ESQLEditorTelemetryService>;

const renderTracking = (code = 'FROM a') => {
  const telemetryService = createTelemetryService();
  const hook = renderHook(
    ({ currentCode }) => useEditorLatencyTracking({ telemetryService, code: currentCode }),
    { initialProps: { currentCode: code } }
  );
  return { telemetryService, ...hook };
};

describe('useEditorLatencyTracking', () => {
  it('reports the init latency once', () => {
    const { telemetryService, result } = renderTracking();

    act(() => result.current.reportInitLatency());
    act(() => result.current.reportInitLatency());

    expect(telemetryService.trackInitLatency).toHaveBeenCalledTimes(1);
    expect(telemetryService.trackInitLatency).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(String)
    );
  });

  it('reports the input latency when the typed code reaches a commit, not before', () => {
    const { telemetryService, result, rerender } = renderTracking('FROM a');

    act(() => result.current.trackInputLatencyOnKeystroke('FROM a\n| LIMIT 1'));
    expect(telemetryService.trackInputLatency).not.toHaveBeenCalled();

    rerender({ currentCode: 'FROM a\n| LIMIT 1' });

    expect(telemetryService.trackInputLatency).toHaveBeenCalledTimes(1);
    expect(telemetryService.trackInputLatency).toHaveBeenCalledWith(
      expect.objectContaining({
        queryLength: 'FROM a\n| LIMIT 1'.length,
        queryLines: 2,
        isInitialLoad: true,
      })
    );
  });

  it('reports the suggestions latency', () => {
    const { telemetryService, result } = renderTracking();

    act(() => result.current.onSuggestionsReady(100, 130, 12, 2));

    expect(telemetryService.trackSuggestionsLatency).toHaveBeenCalledWith(
      expect.objectContaining({
        duration: 30,
        queryLength: 12,
        queryLines: 2,
        isInitialLoad: true,
      })
    );
  });

  it('reports the validation latency of an active validation, with the time spent in callbacks', () => {
    const { telemetryService, result } = renderTracking();

    act(() => result.current.trackValidationLatencyStart('FROM a'));
    act(() => result.current.trackValidationLatencyEnd(true, 7));

    expect(telemetryService.trackValidationLatency).toHaveBeenCalledWith(
      expect.objectContaining({ queryLength: 6, callbacksDuration: 7 })
    );
  });

  it('reports nothing when the validation is no longer active', () => {
    const { telemetryService, result } = renderTracking();

    act(() => result.current.trackValidationLatencyStart('FROM a'));
    act(() => result.current.trackValidationLatencyEnd(false));

    expect(telemetryService.trackValidationLatency).not.toHaveBeenCalled();
  });

  it('drops the measurement in progress when the pending tracking is reset', () => {
    const { telemetryService, result } = renderTracking();

    act(() => result.current.trackValidationLatencyStart('a'));
    act(() => result.current.resetPendingTracking());
    act(() => result.current.trackValidationLatencyStart('bbb'));
    act(() => result.current.trackValidationLatencyEnd(true));

    expect(telemetryService.trackValidationLatency).toHaveBeenCalledTimes(1);
    expect(telemetryService.trackValidationLatency).toHaveBeenCalledWith(
      expect.objectContaining({ queryLength: 3 })
    );
  });

  it('uses one session id for everything it reports', () => {
    const { telemetryService, result, rerender } = renderTracking();

    act(() => result.current.reportInitLatency());
    act(() => result.current.onSuggestionsReady(0, 10, 1, 1));
    act(() => result.current.trackInputLatencyOnKeystroke('x'));
    rerender({ currentCode: 'x' });

    const [, initSessionId] = telemetryService.trackInitLatency.mock.calls[0];
    expect(initSessionId).toEqual(expect.any(String));
    expect(telemetryService.trackSuggestionsLatency.mock.calls[0][0].sessionId).toBe(initSessionId);
    expect(telemetryService.trackInputLatency.mock.calls[0][0].sessionId).toBe(initSessionId);
  });
});
