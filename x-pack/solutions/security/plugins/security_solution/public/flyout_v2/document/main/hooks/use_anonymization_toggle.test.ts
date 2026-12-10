/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useAnonymizationToggle } from './use_anonymization_toggle';
import { useSpaceId } from '../../../../common/hooks/use_space_id';

jest.mock('../../../../common/hooks/use_space_id');

const STORAGE_KEY = 'securitySolution.aiAlertFlyout.showAnonymization.default';

describe('useAnonymizationToggle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    (useSpaceId as jest.Mock).mockReturnValue('default');
  });

  it('is undefined while the space id is not resolved', () => {
    (useSpaceId as jest.Mock).mockReturnValue(undefined);
    const { result } = renderHook(() => useAnonymizationToggle());
    expect(result.current.showAnonymizedValues).toBeUndefined();
  });

  it('defaults to false once the space id is known', () => {
    const { result } = renderHook(() => useAnonymizationToggle());
    expect(result.current.showAnonymizedValues).toBe(false);
  });

  it('reads the stored per-space preference', () => {
    localStorage.setItem(STORAGE_KEY, 'true');
    const { result } = renderHook(() => useAnonymizationToggle());
    expect(result.current.showAnonymizedValues).toBe(true);
  });

  it('does not share the preference across spaces', () => {
    localStorage.setItem(STORAGE_KEY, 'true');
    (useSpaceId as jest.Mock).mockReturnValue('other-space');
    const { result } = renderHook(() => useAnonymizationToggle());
    expect(result.current.showAnonymizedValues).toBe(false);
  });

  it('persists a value set directly', () => {
    const { result } = renderHook(() => useAnonymizationToggle());

    act(() => {
      result.current.setShowAnonymizedValues(true);
    });

    expect(result.current.showAnonymizedValues).toBe(true);
    expect(localStorage.getItem(STORAGE_KEY)).toBe('true');
  });

  it('passes the defaulted previous value (false) to a functional updater', () => {
    const { result } = renderHook(() => useAnonymizationToggle());
    const updater = jest.fn((prev: boolean | undefined) => !prev);

    act(() => {
      result.current.setShowAnonymizedValues(updater);
    });

    expect(updater).toHaveBeenCalledWith(false);
    expect(result.current.showAnonymizedValues).toBe(true);
  });

  it('passes undefined to a functional updater while the space id is unresolved', () => {
    (useSpaceId as jest.Mock).mockReturnValue(undefined);
    const { result } = renderHook(() => useAnonymizationToggle());
    const updater = jest.fn(() => true);

    act(() => {
      result.current.setShowAnonymizedValues(updater);
    });

    expect(updater).toHaveBeenCalledWith(undefined);
  });
});
