/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useSandboxAlertsFlyoutApi } from './use_sandbox_alerts_flyout_api';
import { useOpenFlyout } from '../../shared/hooks/use_open_flyout';
import { SANDBOX_ALERTS } from './data';

jest.mock('../../shared/hooks/use_open_flyout', () => ({ useOpenFlyout: jest.fn() }));
jest.mock('../../shared/hooks/use_default_flyout_properties', () => ({
  useDefaultDocumentFlyoutProperties: () => ({ size: 'm', resizable: true }),
}));
jest.mock('../../session_context', () => ({
  useFlyoutSessionContext: () => ({ historyKey: Symbol.for('history') }),
}));

describe('useSandboxAlertsFlyoutApi', () => {
  const openFlyout = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useOpenFlyout).mockReturnValue(openFlyout);
  });

  it('opens the list of detonation alerts as a main flyout, at the default size', () => {
    const { result } = renderHook(() => useSandboxAlertsFlyoutApi());

    result.current.openSandboxAlertsFlyout();

    expect(openFlyout.mock.calls[0][1]).toEqual(
      expect.objectContaining({ size: 'm', session: 'start' })
    );
  });

  it('opens a single detonation alert as a child flyout of size S', () => {
    const { result } = renderHook(() => useSandboxAlertsFlyoutApi());

    result.current.openSandboxAlertFlyout(SANDBOX_ALERTS[0]);

    expect(openFlyout.mock.calls[0][1]).toEqual(
      expect.objectContaining({ size: 's', session: 'inherit' })
    );
    expect(openFlyout.mock.calls[0][3]).toBe('inherit');
  });
});
