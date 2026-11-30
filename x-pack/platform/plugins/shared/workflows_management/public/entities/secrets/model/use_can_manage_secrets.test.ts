/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { WORKFLOWS_MANAGEMENT_FEATURE_ID } from '@kbn/workflows';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';
import { useCanManageSecrets } from './use_can_manage_secrets';
import { useKibana } from '../../../hooks/use_kibana';
import { createStartServicesMock, createUseKibanaMockValue } from '../../../mocks';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

const mockUseKibana = jest.mocked(useKibana);

const setCapabilities = (workflowsCapabilities: Record<string, boolean>) => {
  const services = createStartServicesMock();
  mockUseKibana.mockReturnValue(
    createUseKibanaMockValue({
      ...services,
      application: {
        ...services.application,
        capabilities: {
          ...services.application.capabilities,
          [WORKFLOWS_MANAGEMENT_FEATURE_ID]: workflowsCapabilities,
        },
      },
    })
  );
};

describe('useCanManageSecrets', () => {
  it('is true for a user who can manage secrets', () => {
    setCapabilities({ [WorkflowsManagementUiActions.manageSecrets]: true });

    expect(renderHook(() => useCanManageSecrets()).result.current).toBe(true);
  });

  it('is false for a user with other workflows privileges only', () => {
    setCapabilities({
      [WorkflowsManagementUiActions.manageSecrets]: false,
      [WorkflowsManagementUiActions.update]: true,
    });

    expect(renderHook(() => useCanManageSecrets()).result.current).toBe(false);
  });

  it('is false when the capability does not exist, which is the case while secrets are off', () => {
    setCapabilities({ [WorkflowsManagementUiActions.update]: true });

    expect(renderHook(() => useCanManageSecrets()).result.current).toBe(false);
  });
});
