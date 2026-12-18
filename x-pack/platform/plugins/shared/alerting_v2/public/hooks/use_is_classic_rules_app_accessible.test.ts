/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { AppStatus } from '@kbn/core-application-browser';
import type { PublicAppInfo } from '@kbn/core-application-browser';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { useIsClassicRulesAppAccessible } from './use_is_classic_rules_app_accessible';

jest.mock('@kbn/core-di-browser', () => ({
  ...jest.requireActual('@kbn/core-di-browser'),
  useService: jest.fn(),
}));

const createApps = (apps: Record<string, AppStatus>): ReadonlyMap<string, PublicAppInfo> =>
  new Map(Object.entries(apps).map(([id, status]) => [id, { id, status } as PublicAppInfo]));

describe('useIsClassicRulesAppAccessible', () => {
  const setup = (apps: Record<string, AppStatus>) => {
    const applications$ = new BehaviorSubject(createApps(apps));
    jest
      .mocked(useService)
      .mockImplementation((token: unknown) =>
        token === CoreStart('application') ? { applications$ } : undefined
      );
    return applications$;
  };

  it('is true when the classic rules app is accessible', () => {
    setup({ rules: AppStatus.accessible });

    const { result } = renderHook(() => useIsClassicRulesAppAccessible());

    expect(result.current).toBe(true);
  });

  it('is false when the classic rules app is inaccessible', () => {
    setup({ rules: AppStatus.inaccessible });

    const { result } = renderHook(() => useIsClassicRulesAppAccessible());

    expect(result.current).toBe(false);
  });

  it('is false when the classic rules app is not registered', () => {
    setup({ discover: AppStatus.accessible });

    const { result } = renderHook(() => useIsClassicRulesAppAccessible());

    expect(result.current).toBe(false);
  });

  it('updates when the classic rules app status changes', () => {
    const applications$ = setup({ rules: AppStatus.inaccessible });

    const { result } = renderHook(() => useIsClassicRulesAppAccessible());
    expect(result.current).toBe(false);

    act(() => applications$.next(createApps({ rules: AppStatus.accessible })));

    expect(result.current).toBe(true);
  });
});
