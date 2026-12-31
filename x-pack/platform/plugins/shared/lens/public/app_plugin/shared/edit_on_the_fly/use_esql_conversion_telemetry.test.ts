/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { LENS_ESQL_CONVERSION_EVENT_TYPE } from '../../../lens_ui_telemetry/esql_conversion_events';
import { useEsqlConversionTelemetry } from './use_esql_conversion_telemetry';

const chartProps = { layer_count: 2, has_query_annotations: false, partial_rows: true };
const available = { isButtonShown: true, isLoading: false, isAvailable: true };

describe('useEsqlConversionTelemetry', () => {
  const setup = () => {
    const analytics = { reportEvent: jest.fn() };
    const hook = renderHook(() =>
      useEsqlConversionTelemetry({ analytics, visualizationType: 'lnsXY', isNewPanel: undefined })
    );
    const steps = () =>
      analytics.reportEvent.mock.calls.map(([eventType, params]) => {
        expect(eventType).toBe(LENS_ESQL_CONVERSION_EVENT_TYPE);
        return params.event_name;
      });
    return { analytics, hook, steps };
  };

  it('reports opened once, and only once the button is shown and the flyout loaded', () => {
    const { hook, steps } = setup();

    hook.result.current.syncAvailability({ ...available, isLoading: true });
    hook.result.current.syncAvailability({ ...available, isButtonShown: false });
    expect(steps()).toEqual([]);

    hook.result.current.syncAvailability(available);
    hook.result.current.syncAvailability(available);
    expect(steps()).toEqual(['opened']);
  });

  it('reports each unavailable reason once', () => {
    const { analytics, hook } = setup();
    const unavailable = { ...available, isAvailable: false };

    hook.result.current.syncAvailability({
      ...unavailable,
      failureReason: 'formula_not_supported',
    });
    hook.result.current.syncAvailability({
      ...unavailable,
      failureReason: 'formula_not_supported',
    });
    hook.result.current.syncAvailability({
      ...unavailable,
      failureReason: 'time_shift_not_supported',
    });

    expect(analytics.reportEvent.mock.calls.slice(1).map(([, params]) => params)).toEqual([
      expect.objectContaining({
        event_name: 'unavailable',
        failure_reason: 'formula_not_supported',
      }),
      expect.objectContaining({
        event_name: 'unavailable',
        failure_reason: 'time_shift_not_supported',
      }),
    ]);
  });

  it('reports saved only for a chart that was converted in the session and is ES|QL', () => {
    const { analytics, hook, steps } = setup();
    hook.result.current.syncAvailability(available);

    hook.result.current.reportSaved(true);
    expect(steps()).toEqual(['opened']);

    hook.result.current.reportInitiated(chartProps);
    hook.result.current.reportCompleted(chartProps);
    hook.result.current.reportSaved(false);
    hook.result.current.reportSaved(true);

    expect(steps()).toEqual(['opened', 'initiated', 'completed', 'saved']);
    expect(analytics.reportEvent).toHaveBeenLastCalledWith(
      LENS_ESQL_CONVERSION_EVENT_TYPE,
      expect.objectContaining({ ...chartProps, event_name: 'saved', visualization_type: 'lnsXY' })
    );
  });

  it('reports not_clicked once, with the availability, unless the button was clicked or never shown', () => {
    const neverShown = setup();
    neverShown.hook.result.current.reportClosedWithoutClick();
    expect(neverShown.steps()).toEqual([]);

    const clicked = setup();
    clicked.hook.result.current.syncAvailability(available);
    clicked.hook.result.current.reportInitiated(chartProps);
    clicked.hook.result.current.reportClosedWithoutClick();
    expect(clicked.steps()).toEqual(['opened', 'initiated']);

    const notClicked = setup();
    notClicked.hook.result.current.syncAvailability({
      ...available,
      isAvailable: false,
      failureReason: 'unknown',
    });
    notClicked.hook.result.current.reportClosedWithoutClick();
    notClicked.hook.result.current.reportClosedWithoutClick();
    expect(notClicked.analytics.reportEvent).toHaveBeenLastCalledWith(
      LENS_ESQL_CONVERSION_EVENT_TYPE,
      expect.objectContaining({
        event_name: 'not_clicked',
        is_available: false,
        failure_reason: 'unknown',
        is_new_panel: false,
      })
    );
    expect(notClicked.steps()).toEqual(['opened', 'unavailable', 'not_clicked']);
  });

  it('reports not_clicked when the page is hidden or the component unmounts, once', () => {
    const { hook, steps } = setup();
    hook.result.current.syncAvailability(available);

    window.dispatchEvent(new Event('pagehide'));
    hook.unmount();

    expect(steps()).toEqual(['opened', 'not_clicked']);
  });
});
