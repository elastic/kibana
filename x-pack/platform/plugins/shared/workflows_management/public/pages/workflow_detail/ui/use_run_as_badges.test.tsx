/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import React from 'react';
import type { WorkflowDetailDto } from '@kbn/workflows';
import { useRunAsBadges } from './use_run_as_badges';
import { INTERNAL_API_VERSION } from '../../../../common/lib/api_constants';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { selectHasChanges } from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  setPendingAccess,
  setWorkflow,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { createMockWorkflowDetailDto } from '../../../shared/test_utils/mock_workflow_factories';
import { TestWrapper } from '../../../shared/test_utils/test_wrapper';

const mockHttp = { get: jest.fn(), post: jest.fn(), put: jest.fn() };
const mockToasts = { addSuccess: jest.fn(), addError: jest.fn() };
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { http: mockHttp, notifications: { toasts: mockToasts } } }),
}));

const workflow = createMockWorkflowDetailDto({
  yaml: 'settings:\n  run_as: owner\nsteps: []',
  run_as_owner: { profile_uid: 'uid', username: 'Alice', realm: 'native' },
  run_as_permissions: {
    owner: { allowed: true },
    initiator: { allowed: true },
    service_account: { allowed: false },
  },
  run_as_needs_repair: true,
});
const setup = (overrides: Partial<WorkflowDetailDto> = {}, enabled = true) => {
  const store = createMockStore();
  store.dispatch(setWorkflow({ ...workflow, ...overrides }));
  store.dispatch(setYamlString(overrides.yaml ?? workflow.yaml));
  const { result } = renderHook(() => useRunAsBadges(enabled, true), {
    wrapper: ({ children }) => <TestWrapper store={store}>{children}</TestWrapper>,
  });
  const repair = () =>
    result.current.find((badge) => badge['data-test-subj'] === 'workflowRepairRunAs');
  return { result, repair, store };
};

describe('Run as header badges', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHttp.get.mockResolvedValue({ ...workflow, run_as_needs_repair: false });
    mockHttp.post.mockResolvedValue(undefined);
  });

  it.each([
    ['owner', 'Owner', 'Workflow owner: Alice'],
    ['initiator', 'Initiator', 'Workflow owner: Alice'],
    [
      'kibana/investigation-reader',
      'Service account',
      'Service account: kibana/investigation-reader · Workflow owner: Alice',
    ],
  ])(
    'shows only the mode for %s and keeps the full identity in the tooltip',
    (value, label, tooltip) => {
      const { result } = setup({
        yaml: `settings:\n  run_as: ${value}\nsteps: []`,
        run_as_needs_repair: false,
      });
      expect(result.current[0]).toMatchObject({ label: `Run as: ${label}`, tooltip });
    }
  );

  it('keeps showing the saved identity when the editor changes', () => {
    const { result, store } = setup();
    act(() => {
      store.dispatch(setYamlString('settings: { run_as: kibana/other }'));
    });
    expect(result.current[0].label).toBe('Run as: Owner');
  });

  it('hides the Run as mode badge when settings.run_as is omitted', () => {
    const { result } = setup({
      yaml: 'steps: []',
      run_as_needs_repair: false,
    });
    expect(result.current).toEqual([]);
  });

  it('repairs with unchanged YAML, handles a 204 and refreshes status without a workflow write', async () => {
    const { store, repair } = setup();
    expect(selectHasChanges(store.getState())).toBe(false);
    await act(async () => {
      await repair()?.onClick?.();
    });
    expect(mockHttp.post).toHaveBeenCalledWith('/internal/workflows/wf-1/_repair_run_as', {
      version: INTERNAL_API_VERSION,
    });
    expect(mockHttp.get).toHaveBeenCalledTimes(1);
    expect(mockHttp.put).not.toHaveBeenCalled();
    expect(mockToasts.addSuccess).toHaveBeenCalled();
    expect(repair()).toBeUndefined();
    expect(selectHasChanges(store.getState())).toBe(false);
  });

  it('preserves draft YAML and staged sharing on repair', async () => {
    const { store, repair } = setup();
    const draft = `${workflow.yaml}\n# unsaved`;
    const pendingAccess = {
      ownerMode: true,
      value: { access_mode: 'public' as const, entries: [] },
    };
    act(() => {
      store.dispatch(setYamlString(draft));
      store.dispatch(setPendingAccess(pendingAccess));
    });
    await act(async () => {
      await repair()?.onClick?.();
    });
    expect(store.getState().detail).toMatchObject({ yamlString: draft, pendingAccess });
    expect(repair()).toBeUndefined();
  });

  it('keeps repair available and reports the server error on failure', async () => {
    mockHttp.post.mockRejectedValueOnce({ body: { message: 'Repair failed' } });
    const { repair } = setup();
    await act(async () => {
      await repair()?.onClick?.();
    });
    expect(mockToasts.addError).toHaveBeenCalledWith(new Error('Repair failed'), expect.anything());
    expect(repair()).toBeDefined();
  });

  it('shows the verified owner but no repair action to another editor', () => {
    const { repair, result } = setup({
      createdBy: 'Bob',
      run_as_permissions: {
        owner: { allowed: false, reason: 'not_owner' },
        initiator: { allowed: false },
        service_account: { allowed: true },
      },
    });
    expect(repair()).toBeUndefined();
    expect(result.current.find(({ label }) => label === 'Needs repair')?.tooltip).toContain(
      'Alice'
    );
  });

  it.each([
    ['access_denied', 'Restore the owner'],
    ['missing_metadata', 'metadata is missing'],
    ['unavailable', 'Try again'],
  ] as const)('explains %s separately from repair', (error, expected) => {
    const { repair, result } = setup({ run_as_error: error });
    expect(repair()).toBeUndefined();
    expect(result.current[1].tooltip).toContain(expected);
  });

  it('shows no badges while disabled', () => {
    expect(setup({}, false).result.current).toEqual([]);
  });
});
