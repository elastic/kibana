/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { act, renderHook } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { Toast } from '@kbn/core/public';
import { ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS } from '../constants';
import { TIME_RANGE_NOT_ALLOWED_TOAST_TITLE } from '../translations';
import { useTimeRangeLimitToast } from './use_time_range_limit_toast';

const OVER_LIMIT = { from: 'now-5d', to: 'now' };
const WITHIN_LIMIT = { from: 'now-2h', to: 'now' };

const setup = (initialProps: { maxDays?: number; resetKey?: string } = {}) => {
  const { toasts } = coreMock.createStart().notifications;
  let created = 0;
  toasts.addWarning.mockImplementation(() => ({ id: `toast-${(created += 1)}` }) as Toast);

  const { result, rerender, unmount } = renderHook(
    (props: { maxDays: number; resetKey?: string }) => useTimeRangeLimitToast({ toasts, ...props }),
    { initialProps: { maxDays: ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS, ...initialProps } }
  );

  return { toasts, result, rerender, unmount };
};

describe('useTimeRangeLimitToast', () => {
  it('shows no toast for a range within the limit', () => {
    const { toasts, result } = setup();

    act(() => result.current.onRangeChange(WITHIN_LIMIT));

    expect(toasts.addWarning).not.toHaveBeenCalled();
  });

  it.each([
    ['a relative range that starts before the limit', OVER_LIMIT],
    [
      'an absolute date older than the limit',
      { from: moment().subtract(10, 'days').toISOString(), to: 'now' },
    ],
    ['a range that lies entirely beyond the limit', { from: 'now-10d', to: 'now-5d' }],
  ])('shows the toast of the submission for %s', (_label, range) => {
    const { toasts, result } = setup();

    act(() => result.current.onRangeChange(range));

    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    expect(toasts.addWarning).toHaveBeenCalledWith({ title: TIME_RANGE_NOT_ALLOWED_TOAST_TITLE });
  });

  it('does not show the toast again while the same range stays in the picker', () => {
    const { toasts, result } = setup();

    act(() => result.current.onRangeChange(OVER_LIMIT));
    act(() => result.current.onRangeChange({ ...OVER_LIMIT }));

    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    expect(toasts.remove).not.toHaveBeenCalled();
  });

  it('replaces the toast when the picker goes to another range over the limit', () => {
    const { toasts, result } = setup();

    act(() => result.current.onRangeChange(OVER_LIMIT));
    act(() => result.current.onRangeChange({ from: 'now-6d', to: 'now' }));

    expect(toasts.addWarning).toHaveBeenCalledTimes(2);
    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
  });

  it('removes the toast when the range is back within the limit', () => {
    const { toasts, result } = setup();
    act(() => result.current.onRangeChange(OVER_LIMIT));

    act(() => result.current.onRangeChange(WITHIN_LIMIT));

    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
  });

  it('removes the toast when it is dismissed, and shows it again for the same range after that', () => {
    const { toasts, result } = setup();
    act(() => result.current.onRangeChange(OVER_LIMIT));

    act(() => result.current.dismiss());
    act(() => result.current.onRangeChange(OVER_LIMIT));

    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
    expect(toasts.addWarning).toHaveBeenCalledTimes(2);
  });

  it('removes nothing when it is dismissed and there is no toast', () => {
    const { toasts, result } = setup();

    act(() => result.current.dismiss());

    expect(toasts.remove).not.toHaveBeenCalled();
  });

  it('removes nothing when a range within the limit follows another one', () => {
    const { toasts, result } = setup();

    act(() => result.current.onRangeChange(WITHIN_LIMIT));
    act(() => result.current.onRangeChange({ from: 'now-1h', to: 'now' }));

    expect(toasts.remove).not.toHaveBeenCalled();
  });

  it('shows no toast for a range that is not valid for another reason', () => {
    const { toasts, result } = setup();

    act(() => result.current.onRangeChange({ from: 'now', to: 'now-1d' }));

    expect(toasts.addWarning).not.toHaveBeenCalled();
  });

  it('shows no toast when the time range limit is disabled', () => {
    const { toasts, result } = setup({ maxDays: Infinity });

    act(() => result.current.onRangeChange({ from: 'now-30d', to: 'now' }));

    expect(toasts.addWarning).not.toHaveBeenCalled();
  });

  it('removes the toast when the reset key changes', () => {
    const { toasts, result, rerender } = setup({ resetKey: 'hosts' });
    act(() => result.current.onRangeChange(OVER_LIMIT));

    rerender({ maxDays: ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS, resetKey: 'all' });

    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
  });

  it('keeps the toast when it renders again with the same reset key', () => {
    const { toasts, result, rerender } = setup({ resetKey: 'hosts' });
    act(() => result.current.onRangeChange(OVER_LIMIT));

    rerender({ maxDays: ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS, resetKey: 'hosts' });

    expect(toasts.remove).not.toHaveBeenCalled();
  });

  it('removes the toast when the component goes away', () => {
    const { toasts, result, unmount } = setup();
    act(() => result.current.onRangeChange(OVER_LIMIT));

    unmount();

    expect(toasts.remove).toHaveBeenCalledTimes(1);
    expect(toasts.remove).toHaveBeenCalledWith({ id: 'toast-1' });
  });
});
