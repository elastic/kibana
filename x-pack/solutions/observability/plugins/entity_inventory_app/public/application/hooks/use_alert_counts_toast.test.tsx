/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { Toast } from '@kbn/core/public';
import type {
  AlertCounts,
  AlertCountsError,
  ListResponse,
} from '@kbn/entity-inventory-plugin/common';
import { buildScenarioListResponse } from '../../__fixtures__/inventory_scenarios';
import { MISSING_ALERTS_TOAST_TEXT, MISSING_ALERTS_TOAST_TITLE } from '../translations';
import { hasMissingAlertCounts, useAlertCountsToast } from './use_alert_counts_toast';

const counts = (kinds: Array<AlertCountsError['kind']> = []): AlertCounts => ({
  byEntityId: {},
  inMaintenanceByEntityId: {},
  query: null,
  errors: kinds.map((kind) => ({ indexPattern: '.rule-events', kind, status: null, reason: kind })),
});

const getHostList = (): ListResponse => {
  const list = buildScenarioListResponse('host', 'normal');
  if (!list) {
    throw new Error('Missing host fixture');
  }
  return list;
};

describe('hasMissingAlertCounts', () => {
  it.each(['failed', 'partial', 'limitReached'] as const)(
    'is true when the v2 counts are %s',
    (kind) => {
      expect(
        hasMissingAlertCounts({
          ...getHostList(),
          alertCounts: counts(),
          alertCountsV2: counts([kind]),
        })
      ).toBe(true);
    }
  );

  it('is false when the v2 counts are unusable, as they can never show', () => {
    expect(
      hasMissingAlertCounts({
        ...getHostList(),
        alertCounts: counts(),
        alertCountsV2: counts(['unusable']),
      })
    ).toBe(false);
  });

  it('is false when the v2 counts are complete', () => {
    expect(
      hasMissingAlertCounts({ ...getHostList(), alertCounts: counts(), alertCountsV2: counts() })
    ).toBe(false);
  });

  it('is false when the response has no v2 counts, even when the classic counts failed', () => {
    expect(hasMissingAlertCounts({ ...getHostList(), alertCounts: counts(['failed']) })).toBe(
      false
    );
  });

  it('is false when the classic counts have a problem and the v2 counts are complete', () => {
    expect(
      hasMissingAlertCounts({
        ...getHostList(),
        alertCounts: counts(['partial']),
        alertCountsV2: counts(),
      })
    ).toBe(false);
  });

  it('is false when the list has no rows, as no count is shown', () => {
    expect(
      hasMissingAlertCounts({
        ...getHostList(),
        rows: [],
        alertCounts: counts(),
        alertCountsV2: counts(['failed']),
      })
    ).toBe(false);
  });
});

describe('useAlertCountsToast', () => {
  const setup = () => {
    const { toasts } = coreMock.createStart().notifications;
    let created = 0;
    toasts.addWarning.mockImplementation(() => ({ id: `toast-${(created += 1)}` }) as Toast);
    const { result, unmount } = renderHook(() => useAlertCountsToast(toasts));
    return { toasts, result, unmount };
  };

  it('shows one warning that some alerts may not be showing when a section reports it', () => {
    const { toasts, result } = setup();

    act(() => result.current('host', true));

    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    expect(toasts.addWarning).toHaveBeenCalledWith({
      title: MISSING_ALERTS_TOAST_TITLE,
      text: MISSING_ALERTS_TOAST_TEXT,
    });
  });

  it('does not show it again when the same section reports it again', () => {
    const { toasts, result } = setup();

    act(() => result.current('host', true));
    act(() => result.current('host', true));

    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
  });

  it('shows one toast when several sections report it', () => {
    const { toasts, result } = setup();

    act(() => result.current('host', true));
    act(() => result.current('k8s.deployment', true));

    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
  });

  it('keeps the toast until no section reports it any more', () => {
    const { toasts, result } = setup();
    act(() => result.current('host', true));
    act(() => result.current('k8s.deployment', true));

    act(() => result.current('host', false));
    expect(toasts.remove).not.toHaveBeenCalled();

    act(() => result.current('k8s.deployment', false));
    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
  });

  it('shows it again when a section reports it after it cleared', () => {
    const { toasts, result } = setup();
    act(() => result.current('host', true));
    act(() => result.current('host', false));

    act(() => result.current('host', true));

    expect(toasts.addWarning).toHaveBeenCalledTimes(2);
  });

  it('shows nothing and removes nothing when a section reports no problem', () => {
    const { toasts, result } = setup();

    act(() => result.current('host', false));

    expect(toasts.addWarning).not.toHaveBeenCalled();
    expect(toasts.remove).not.toHaveBeenCalled();
  });

  it('removes the toast when the page goes away', () => {
    const { toasts, result, unmount } = setup();
    act(() => result.current('host', true));

    unmount();

    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
  });

  it('does not show the toast again when sections take their reports back after the page went away', () => {
    const { toasts, result, unmount } = setup();
    act(() => result.current('host', true));
    act(() => result.current('k8s.deployment', true));

    // React runs the page's cleanup before the cleanups of its sections.
    unmount();
    result.current('host', false);
    result.current('k8s.deployment', false);

    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledTimes(1);
  });

  it('keeps the same callback across renders', () => {
    const { toasts } = coreMock.createStart().notifications;
    const { result, rerender } = renderHook(() => useAlertCountsToast(toasts));
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
