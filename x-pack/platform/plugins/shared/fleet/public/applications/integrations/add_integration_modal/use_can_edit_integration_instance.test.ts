/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { useCanEditIntegrationInstance } from './use_can_edit_integration_instance';

const mockUseAuthz = jest.fn();
jest.mock('../hooks', () => ({ useAuthz: () => mockUseAuthz() }));

describe('useCanEditIntegrationInstance', () => {
  it.each([true, false])('follows the integration policies write privilege (%s)', (allowed) => {
    mockUseAuthz.mockReturnValue({ integrations: { writeIntegrationPolicies: allowed } });

    const { result } = renderHook(() => useCanEditIntegrationInstance());

    expect(result.current).toBe(allowed);
  });
});
