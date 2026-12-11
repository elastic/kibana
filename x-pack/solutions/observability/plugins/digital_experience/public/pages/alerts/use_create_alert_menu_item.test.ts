/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useCreateAlert } from './create_alert_context';
import { useCreateAlertMenuItem } from './use_create_alert_menu_item';

jest.mock('./create_alert_context');

const PREFILL = { serviceName: 'otel-shop', templateId: 'web_vital', vital: 'lcp' } as const;

describe('useCreateAlertMenuItem', () => {
  const openCreateAlert = jest.fn();

  const mockCanManageRules = (canManageRules: boolean) =>
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules: true,
      canManageRules,
      canReadAlerts: true,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });

  beforeEach(() => {
    openCreateAlert.mockClear();
  });

  it('opens the Create alert flyout with the prefill', () => {
    mockCanManageRules(true);
    const { result } = renderHook(() => useCreateAlertMenuItem(PREFILL));

    expect(result.current).toMatchObject({ id: 'createAlert', iconType: 'bell' });
    result.current?.run?.();

    expect(openCreateAlert).toHaveBeenCalledWith(PREFILL);
  });

  it('is left out for users who cannot create rules', () => {
    mockCanManageRules(false);
    const { result } = renderHook(() => useCreateAlertMenuItem(PREFILL));

    expect(result.current).toBeUndefined();
  });

  it('is left out without a prefill', () => {
    mockCanManageRules(true);
    const { result } = renderHook(() => useCreateAlertMenuItem(undefined));

    expect(result.current).toBeUndefined();
  });
});
