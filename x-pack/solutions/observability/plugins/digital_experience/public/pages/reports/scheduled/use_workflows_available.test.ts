/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useWorkflowsAvailable } from './use_workflows_available';

jest.mock('../../../hooks/use_kibana_services');

const makeLicense = ({
  isAvailable = true,
  isActive = true,
  enterprise = true,
}: {
  isAvailable?: boolean;
  isActive?: boolean;
  enterprise?: boolean;
} = {}) => ({
  isAvailable,
  isActive,
  hasAtLeast: jest.fn((tier: string) => tier === 'enterprise' && enterprise),
});

describe('useWorkflowsAvailable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns true when workflowsManagement is installed and the enterprise license is active', () => {
    const license$ = new BehaviorSubject(makeLicense());
    jest.mocked(useKibanaServices).mockReturnValue({
      workflowsManagement: {},
      licensing: { license$ },
    } as never);

    const { result } = renderHook(() => useWorkflowsAvailable(true));

    expect(result.current).toBe(true);
  });

  it('returns false when workflowsManagement is missing or the license is below enterprise', () => {
    const license$ = new BehaviorSubject(makeLicense({ enterprise: false }));
    jest.mocked(useKibanaServices).mockReturnValue({
      workflowsManagement: {},
      licensing: { license$ },
    } as never);

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useWorkflowsAvailable(enabled),
      { initialProps: { enabled: true } }
    );
    expect(result.current).toBe(false);

    jest.mocked(useKibanaServices).mockReturnValue({
      workflowsManagement: undefined,
      licensing: { license$: new BehaviorSubject(makeLicense()) },
    } as never);
    rerender({ enabled: true });
    expect(result.current).toBe(false);
  });
});
