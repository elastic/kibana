/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { WorkflowAccessControlModal } from './workflow_access_control_modal';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import {
  setWorkflow,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { createMockWorkflowDetailDto } from '../../../shared/test_utils/mock_workflow_factories';
import { TestWrapper } from '../../../shared/test_utils/test_wrapper';

const mockHttp = { put: jest.fn(), get: jest.fn() };
const mockUserProfile = { getCurrent: jest.fn(), bulkGet: jest.fn(), suggest: jest.fn() };
const profilesPath = (id: string) => `/internal/workflows/${id}/access_control/_profiles`;

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { http: mockHttp, userProfile: mockUserProfile } }),
}));

describe('WorkflowAccessControlModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUserProfile.getCurrent.mockResolvedValue({ uid: 'owner', user: { username: 'owner' } });
    mockHttp.get.mockResolvedValue([]);
    mockUserProfile.suggest.mockResolvedValue([]);
  });

  const claimNotice = 'You will become the owner when you make this workflow private.';
  const renderOwnerlessWorkflow = (accessMode: 'public' | 'private') =>
    render(
      <TestWrapper>
        <EuiProvider>
          <WorkflowAccessControlModal
            workflow={createMockWorkflowDetailDto({
              owner_id: undefined,
              access_control: { access_mode: accessMode, entries: [] },
              permissions: { read: true, edit: true, execute: true, manage: true },
            })}
            onClose={jest.fn()}
          />
        </EuiProvider>
      </TestWrapper>
    );

  it('warns before claiming an ownerless workflow as private', () => {
    renderOwnerlessWorkflow('private');
    expect(screen.getByText(claimNotice)).toBeInTheDocument();
  });

  it('does not warn about claiming an ownerless public workflow', () => {
    renderOwnerlessWorkflow('public');
    expect(screen.queryByText(claimNotice)).not.toBeInTheDocument();
  });

  it('shows the Owner delegation warning when widening access on an Owner workflow', async () => {
    const workflow = createMockWorkflowDetailDto({
      yaml: 'name: Owner workflow\nsettings:\n  run_as: owner\n',
      owner_id: 'owner',
      run_as_owner: { username: 'alice', realm: 'native', profile_uid: 'owner' },
      access_control: { access_mode: 'private', entries: [] },
      permissions: { read: true, edit: false, execute: false, manage: true },
    });
    render(
      <TestWrapper>
        <EuiProvider>
          <WorkflowAccessControlModal workflow={workflow} onClose={jest.fn()} />
        </EuiProvider>
      </TestWrapper>
    );

    expect(
      screen.getByText(
        'Owner mode uses the permissions of the owner (alice). By default, only people you add can also edit or run this workflow.'
      )
    ).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('entityAccessControlMode'));
    await userEvent.click(screen.getByRole('option', { name: /Public/i }));

    expect(
      screen.getAllByText(
        'Everyone with permission to run this workflow can run it as alice. Editors can change the steps that run as alice, including connectors.'
      ).length
    ).toBeGreaterThan(0);
  });

  it.each([true, false])(
    'shows the Owner delegation warning when run_as uses a YAML alias (hasDefinition=%s)',
    (hasDefinition) => {
      const aliasedYaml = [
        'name: Owner workflow',
        'x-mode: &owner_mode owner',
        'settings:',
        '  run_as: *owner_mode',
      ].join('\n');
      const workflow = createMockWorkflowDetailDto({
        yaml: aliasedYaml,
        definition: hasDefinition
          ? {
              name: 'Owner workflow',
              enabled: true,
              version: '1',
              triggers: [{ type: 'manual' }],
              steps: [],
              settings: { run_as: 'owner' },
            }
          : null,
        owner_id: 'owner',
        run_as_owner: { username: 'alice', realm: 'native', profile_uid: 'owner' },
        access_control: { access_mode: 'public', entries: [] },
        permissions: { read: true, edit: false, execute: false, manage: true },
      });
      render(
        <TestWrapper>
          <EuiProvider>
            <WorkflowAccessControlModal workflow={workflow} onClose={jest.fn()} />
          </EuiProvider>
        </TestWrapper>
      );

      expect(
        screen.getAllByText(
          'Everyone with permission to run this workflow can run it as alice. Editors can change the steps that run as alice, including connectors.'
        ).length
      ).toBeGreaterThan(0);
    }
  );

  it('does not show the Owner delegation warning for non-Owner workflows', () => {
    const workflow = createMockWorkflowDetailDto({
      yaml: 'name: Legacy workflow\n',
      owner_id: 'owner',
      access_control: { access_mode: 'public', entries: [] },
      permissions: { read: true, edit: false, execute: false, manage: true },
    });
    render(
      <TestWrapper>
        <EuiProvider>
          <WorkflowAccessControlModal workflow={workflow} onClose={jest.fn()} />
        </EuiProvider>
      </TestWrapper>
    );

    expect(
      screen.queryByText(/Everyone with permission to run this workflow can run it as/i)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Owner mode uses the permissions of the owner/i)
    ).not.toBeInTheDocument();
  });

  it.each(['executor', 'editor'] as const)(
    'updates permissions after an admin grants themselves %s',
    async (role) => {
      const onEditGranted = jest.fn();
      mockUserProfile.getCurrent.mockResolvedValue({ uid: 'admin', user: { username: 'admin' } });
      const selfGrant = {
        access_mode: 'private' as const,
        entries: [
          {
            type: 'user' as const,
            id: 'admin',
            role,
            added_at: '2026-10-05T00:00:00.000Z',
          },
        ],
      };
      const workflow = createMockWorkflowDetailDto({
        owner_id: 'owner',
        access_control: selfGrant,
        permissions: { read: true, edit: false, execute: false, manage: true },
      });
      const savedAccess = {
        owner_id: 'owner',
        access_control: selfGrant,
        permissions: { read: true, edit: role === 'editor', execute: true, manage: true },
      };
      mockHttp.put.mockResolvedValue(savedAccess);
      const store = createMockStore();
      store.dispatch(setWorkflow(workflow));
      render(
        <TestWrapper store={store}>
          <EuiProvider>
            <WorkflowAccessControlModal
              workflow={workflow}
              onClose={jest.fn()}
              onEditGranted={onEditGranted}
            />
          </EuiProvider>
        </TestWrapper>
      );
      expect(
        await screen.findByText("You are editing another user's access settings")
      ).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('workflowAccessSave'));
      await waitFor(() =>
        expect(store.getState().detail.workflow?.permissions?.execute).toBe(true)
      );
      expect(mockHttp.put).toHaveBeenCalledWith(
        `/internal/workflows/${workflow.id}/access_control`,
        {
          body: JSON.stringify(savedAccess.access_control),
        }
      );
      expect(store.getState().detail.workflow?.owner_id).toBe('owner');
      expect(onEditGranted).toHaveBeenCalledTimes(role === 'editor' ? 1 : 0);
    }
  );

  it('resolves the owner name through the workflow route, not the gated bulk profile API', async () => {
    mockUserProfile.getCurrent.mockResolvedValue({ uid: 'admin', user: { username: 'admin' } });
    mockHttp.get.mockResolvedValue([
      { uid: 'owner', enabled: true, user: { username: 'jdoe', full_name: 'Jane Doe' }, data: {} },
    ]);
    const workflow = createMockWorkflowDetailDto({
      owner_id: 'owner',
      access_control: { access_mode: 'private', entries: [] },
      permissions: { read: true, edit: true, execute: true, manage: true },
    });
    render(
      <TestWrapper>
        <EuiProvider>
          <WorkflowAccessControlModal workflow={workflow} onClose={jest.fn()} />
        </EuiProvider>
      </TestWrapper>
    );

    expect(await screen.findByText('Jane Doe')).toBeInTheDocument();
    expect(mockHttp.get).toHaveBeenCalledWith(profilesPath(workflow.id));
    expect(mockUserProfile.bulkGet).not.toHaveBeenCalled();
  });

  it('lets an administrator without a profile find users', async () => {
    mockUserProfile.getCurrent.mockResolvedValue(null);
    mockUserProfile.suggest.mockResolvedValue([
      { uid: 'recipient', enabled: true, user: { username: 'recipient' }, data: {} },
    ]);
    const workflow = createMockWorkflowDetailDto({
      owner_id: 'owner',
      access_control: { access_mode: 'private', entries: [] },
      permissions: { read: true, edit: false, execute: false, manage: true },
    });
    render(
      <TestWrapper>
        <EuiProvider>
          <WorkflowAccessControlModal workflow={workflow} onClose={jest.fn()} />
        </EuiProvider>
      </TestWrapper>
    );
    expect(
      await screen.findByText("You are editing another user's access settings")
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Find users' })).toBeEnabled();
    expect(mockUserProfile.suggest).toHaveBeenCalledWith(
      `/internal/workflows/${workflow.id}/_suggest_user_profiles`,
      { name: '', size: 20, dataPath: 'avatar' }
    );
  });

  it.each(['owner', undefined])(
    'waits for the current profile before showing the notice (%s)',
    async (uid) => {
      let resolveProfile: (
        profile: { uid: string; user: { username: string } } | null
      ) => void = () => {};
      mockUserProfile.getCurrent.mockReturnValue(
        new Promise((resolve) => {
          resolveProfile = resolve;
        })
      );
      const workflow = createMockWorkflowDetailDto({
        owner_id: 'owner',
        permissions: { read: true, edit: false, execute: false, manage: true },
      });
      render(
        <TestWrapper>
          <EuiProvider>
            <WorkflowAccessControlModal workflow={workflow} onClose={jest.fn()} />
          </EuiProvider>
        </TestWrapper>
      );
      expect(
        screen.queryByText("You are editing another user's access settings")
      ).not.toBeInTheDocument();
      await act(async () => {
        resolveProfile(uid ? { uid, user: { username: uid } } : null);
      });
      if (uid) {
        await waitFor(() => expect(mockUserProfile.getCurrent).toHaveBeenCalled());
        expect(
          screen.queryByText("You are editing another user's access settings")
        ).not.toBeInTheDocument();
      } else {
        expect(
          await screen.findByText("You are editing another user's access settings")
        ).toBeInTheDocument();
      }
    }
  );

  it.each(['owner', undefined])(
    'saves access without reloading the workflow or replacing draft YAML (owner_id=%s)',
    async (ownerId) => {
      const workflow = createMockWorkflowDetailDto({
        owner_id: ownerId,
        permissions: { read: true, edit: true, execute: true, manage: true },
      });
      const savedAccess = { access_mode: 'public' as const, entries: [] };
      const savedMetadata = {
        owner_id: 'owner',
        access_control: savedAccess,
        lastUpdatedAt: '2026-09-14T12:00:00.000Z',
        lastUpdatedBy: 'server-owner',
        version: 3,
      };
      mockHttp.put.mockResolvedValue(savedMetadata);
      const store = createMockStore();
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: unsaved changes'));
      const onClose = jest.fn();
      render(
        <TestWrapper store={store}>
          <EuiProvider>
            <WorkflowAccessControlModal workflow={workflow} onClose={onClose} />
          </EuiProvider>
        </TestWrapper>
      );
      const saveButton = screen.getByTestId('workflowAccessSave');
      await waitFor(() => expect(saveButton).toBeEnabled());

      await userEvent.click(saveButton);

      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(mockHttp.put).toHaveBeenCalledWith(
        `/internal/workflows/${workflow.id}/access_control`,
        { body: JSON.stringify(savedAccess) }
      );
      // Only the profile lookup reads from the server; saving must not reload the workflow.
      expect(mockHttp.get.mock.calls.every(([path]) => path === profilesPath(workflow.id))).toBe(
        true
      );
      expect(store.getState().detail.workflow).toEqual({ ...workflow, ...savedMetadata });
      expect(store.getState().detail.yamlString).toBe('name: unsaved changes');
    }
  );
});
