/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { useProjectRouting } from './use_project_routing';
import { useKibanaServices } from './use_kibana_services';

jest.mock('./use_kibana_services');

describe('useProjectRouting', () => {
  it('has no routing without cross-project search, so Lens searches this project alone', () => {
    jest.mocked(useKibanaServices).mockReturnValue({} as ReturnType<typeof useKibanaServices>);

    const { result } = renderHook(() => useProjectRouting());

    expect(result.current).toBeUndefined();
  });

  it("follows the CPS manager's routing, the space's", () => {
    const routing$ = new BehaviorSubject<string | undefined>('_alias:*');
    jest.mocked(useKibanaServices).mockReturnValue({
      cps: { cpsManager: { getProjectRouting$: () => routing$.asObservable() } },
    } as unknown as ReturnType<typeof useKibanaServices>);

    const { result } = renderHook(() => useProjectRouting());
    expect(result.current).toBe('_alias:*');

    act(() => routing$.next('_alias:_origin'));
    expect(result.current).toBe('_alias:_origin');
  });
});
