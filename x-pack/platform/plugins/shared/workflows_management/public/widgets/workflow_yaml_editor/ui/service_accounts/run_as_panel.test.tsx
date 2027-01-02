/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import type { WorkflowDetailDto } from '@kbn/workflows';
import { RunAsPanel } from './run_as_panel';
import { createMockStore } from '../../../../entities/workflows/store/__mocks__/store.mock';
import {
  setWorkflow,
  setYamlString,
} from '../../../../entities/workflows/store/workflow_detail/slice';
import { createMockWorkflowDetailDto } from '../../../../shared/test_utils/mock_workflow_factories';
import { TestWrapper } from '../../../../shared/test_utils/test_wrapper';

const mockHttp = { get: jest.fn(), put: jest.fn(), post: jest.fn() };
const mockGetCurrentUser = jest.fn();
const mockUserProfile = { getCurrent: jest.fn(), suggest: jest.fn() };
const mockPicker = jest.fn(({ onSelect }) => (
  <button type="button" onClick={() => onSelect({ id: 'kibana/account' })}>
    {'Pick account'}
  </button>
));
jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      http: mockHttp,
      userProfile: mockUserProfile,
      security: {
        authc: { getCurrentUser: mockGetCurrentUser },
        serviceAccounts: { isEnabled: () => true, canCreate: () => true },
      },
      securityUi: { components: { getServiceAccountPicker: mockPicker } },
    },
  }),
}));

const yaml =
  'settings:\n  run_as: initiator # keep me\nsteps:\n  - name: unsaved\n    type: console\n';
const allowed = { allowed: true } as const;
const refused = { allowed: false, reason: 'not_owner' } as const;
const workflow = createMockWorkflowDetailDto({
  createdBy: 'legacy-user',
  run_as_owner: { profile_uid: 'uid', username: 'Alice', realm: 'native' },
  run_as_permissions: { owner: allowed, initiator: allowed, service_account: allowed },
  permissions: { manage: true, edit: true, read: true, execute: true },
  access_control: { access_mode: 'public', entries: [] },
  yaml: 'name: saved\n',
});

const setup = (saved?: WorkflowDetailDto, popup = false, draft = yaml) => {
  const store = createMockStore();
  const onClose = jest.fn();
  if (saved) store.dispatch(setWorkflow(saved));
  store.dispatch(setYamlString(draft));
  render(
    <TestWrapper store={store}>
      <EuiProvider>
        <RunAsPanel onClose={onClose} editorYaml={popup ? draft : undefined} />
      </EuiProvider>
    </TestWrapper>
  );
  return { store, onClose };
};

describe('Access and Run as', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCurrentUser.mockResolvedValue(mockAuthenticatedUser());
    mockHttp.get.mockResolvedValue([]);
    mockUserProfile.getCurrent.mockResolvedValue({ uid: 'uid', user: { username: 'Alice' } });
    mockUserProfile.suggest.mockResolvedValue([]);
  });

  it.each([false, true])(
    'reads the active mode from unsaved YAML and stages Owner privately (popup=%s)',
    async (popup) => {
      const { store, onClose } = setup(workflow, popup);
      expect(screen.getByTestId('runAsModeDescription')).toHaveTextContent('whoever starts');
      await userEvent.click(screen.getByTestId('runAsModeOwner'));
      expect(screen.getByTestId('entityAccessControlMode')).toHaveTextContent('Private');
      expect(screen.getByTestId('runAsModeDescription')).toHaveTextContent('Alice');
      expect(store.getState().detail.yamlString).toBe(yaml);
      await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
      expect(onClose).toHaveBeenCalled();
      expect(store.getState().detail.yamlString).toBe(yaml.replace('initiator', 'owner'));
      expect(store.getState().detail.pendingAccess).toBeUndefined();
      expect(mockHttp.put).not.toHaveBeenCalled();
      expect(mockHttp.post).not.toHaveBeenCalled();
    }
  );

  it('keeps the legacy owner in the access form when switching to Owner', async () => {
    setup({ ...workflow, owner_id: 'uid', run_as_owner: undefined });
    await userEvent.click(screen.getByTestId('runAsModeOwner'));
    expect(await screen.findByText('Owner (you)')).toBeInTheDocument();
  });

  it('blocks private access when the current profile cannot be loaded', async () => {
    mockUserProfile.getCurrent.mockRejectedValue(new Error('unavailable'));
    setup(undefined, true, 'name: Example');
    await waitFor(() => expect(screen.getByTestId('runAsModeOwner')).toBeEnabled());
    await userEvent.click(screen.getByTestId('runAsModeOwner'));
    expect(screen.getByTestId('entityAccessControlMode')).toHaveTextContent('Private');
    expect(screen.getByTestId('workflowAccessAndRunAsApply')).toBeDisabled();
  });

  it('discards hidden grants when switching back to Public on a saved workflow', async () => {
    const { store } = setup({
      ...workflow,
      access_control: {
        access_mode: 'private',
        entries: [
          { type: 'user', id: 'previous-editor', role: 'editor', added_at: workflow.createdAt },
        ],
      },
    });
    await userEvent.click(screen.getByTestId('entityAccessControlMode'));
    await userEvent.click(await screen.findByText('Public'));
    await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
    expect(store.getState().detail.pendingAccess?.value).toEqual({
      access_mode: 'public',
      entries: [],
    });
  });

  it.each([
    { run_as_needs_repair: false },
    { run_as_needs_repair: true },
    { run_as_error: 'unavailable' as const },
  ])(
    'keeps saved sharing visible when repairing unreadable Owner YAML with status %j',
    async (status) => {
      const { store } = setup({ ...workflow, ...status, yaml: 'settings: [', definition: null });
      await userEvent.click(screen.getByTestId('runAsModeOwner'));
      expect(screen.getByTestId('entityAccessControlMode')).toHaveTextContent('Public');
      await userEvent.click(screen.getByTestId('entityAccessControlMode'));
      await userEvent.click(await screen.findByText('Private'));
      await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
      expect(store.getState().detail.pendingAccess).toEqual({
        ownerMode: true,
        value: { access_mode: 'private', entries: [] },
      });
    }
  );

  it('treats selecting public on entry as consent even when the saved workflow was public', async () => {
    const { store } = setup(workflow);
    await userEvent.click(screen.getByTestId('runAsModeOwner'));
    await userEvent.click(screen.getByTestId('entityAccessControlMode'));
    await userEvent.click(await screen.findByText('Public'));
    expect(screen.getByTestId('runAsAccessSection')).toHaveTextContent(
      'Editors can change the steps that run as Alice, including connectors.'
    );
    await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
    expect(store.getState().detail.pendingAccess).toEqual({
      ownerMode: true,
      value: { access_mode: 'public', entries: [] },
    });
    expect(mockHttp.put).not.toHaveBeenCalled();
  });

  it('does not carry a previous list of editors into Owner', async () => {
    const { store } = setup({
      ...workflow,
      access_control: {
        access_mode: 'private',
        entries: [
          { type: 'user', id: 'previous-editor', role: 'editor', added_at: workflow.createdAt },
        ],
      },
    });
    expect(screen.getByText('previous-editor')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('runAsModeOwner'));
    expect(screen.queryByText('previous-editor')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
    expect(store.getState().detail.pendingAccess).toBeUndefined();
  });

  it('preserves an explicitly public Owner workflow on reopen and cancels without changes', async () => {
    const draft = yaml.replace('initiator', 'owner');
    const { store, onClose } = setup({ ...workflow, yaml: draft }, false, draft);
    expect(screen.getByTestId('entityAccessControlMode')).toHaveTextContent('Public');
    expect(screen.getByTestId('runAsAccessSection')).toHaveTextContent(
      'Editors can change the steps that run as Alice'
    );
    await userEvent.click(screen.getByTestId('runAsModeInitiator'));
    await userEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(store.getState().detail.yamlString).toBe(draft);
    expect(store.getState().detail.pendingAccess).toBeUndefined();
  });

  it.each([false, true])(
    'stages a named executor before the first save without writing the workflow (popup=%s)',
    async (popup) => {
      mockUserProfile.suggest.mockResolvedValue([
        { uid: 'bob-uid', enabled: true, user: { username: 'bob' }, data: {} },
      ]);
      const draft = yaml.replace('initiator', 'owner');
      const { store } = setup(undefined, popup, draft);
      expect(await screen.findByText('Owner (you)')).toBeInTheDocument();
      expect(mockUserProfile.suggest).toHaveBeenCalledWith(
        '/internal/workflows/_suggest_user_profiles',
        { name: '', size: 20, dataPath: 'avatar' }
      );
      await userEvent.click(screen.getByRole('combobox', { name: 'Find users' }));
      await userEvent.click(await screen.findByRole('option', { name: /bob/ }));
      await userEvent.click(screen.getByTestId('entityAccessControlRole-bob'));
      await userEvent.click(screen.getByRole('option', { name: 'Executor' }));
      expect(screen.getByTestId('runAsAccessSection')).toHaveTextContent('including connectors');
      expect(store.getState().detail.pendingAccess).toBeUndefined();
      await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
      expect(store.getState().detail.pendingAccess).toEqual({
        ownerMode: true,
        value: {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'bob-uid', role: 'executor' }],
        },
      });
      expect(store.getState().detail.yamlString).toBe(draft);
      expect(mockHttp.get).not.toHaveBeenCalled();
      expect(mockHttp.put).not.toHaveBeenCalled();
      expect(mockHttp.post).not.toHaveBeenCalled();
    }
  );

  it('adds settings to a new workflow and stages an explicit public override', async () => {
    const { store } = setup(undefined, false, '# keep\nname: Example\nsteps: []\n');
    await waitFor(() => expect(screen.getByTestId('runAsModeOwner')).toBeEnabled());
    await userEvent.click(screen.getByTestId('runAsModeOwner'));
    expect(screen.getByRole('combobox', { name: 'Find users' })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('entityAccessControlMode'));
    await userEvent.click(await screen.findByText('Public'));
    expect(screen.queryByRole('combobox', { name: 'Find users' })).not.toBeInTheDocument();
    expect(screen.getByTestId('runAsAccessSection')).toHaveTextContent('including connectors');
    await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
    expect(store.getState().detail.yamlString).toContain('# keep');
    expect(store.getState().detail.yamlString).toContain('settings:\n  run_as: owner');
    expect(store.getState().detail.pendingAccess).toEqual({
      ownerMode: true,
      value: { access_mode: 'public', entries: [] },
    });
    expect(mockHttp.get).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'allows an editor with bind permission to leave Owner without managing access (popup=%s)',
    async (popup) => {
      const { store } = setup(
        {
          ...workflow,
          permissions: { manage: false, edit: true, read: true, execute: true },
          run_as_permissions: { owner: refused, initiator: refused, service_account: allowed },
        },
        popup,
        yaml.replace('initiator', 'owner')
      );
      expect(screen.getByTestId('runAsModeOwner')).toBeDisabled();
      expect(screen.getByTestId('runAsModeInitiator')).toBeDisabled();
      expect(screen.queryByTestId('entityAccessControlMode')).not.toBeInTheDocument();
      expect(mockHttp.get).not.toHaveBeenCalled();
      await userEvent.click(screen.getByTestId('runAsModeServiceAccount'));
      fireEvent.click(screen.getByText('Pick account'));
      await userEvent.click(screen.getByTestId('workflowAccessAndRunAsApply'));
      expect(store.getState().detail.yamlString).toContain('run_as: "kibana/account" # keep me');
      expect(store.getState().detail.pendingAccess).toBeUndefined();
    }
  );

  it('disables Owner and Initiator and explains why when a legacy workflow has no workflowUid', async () => {
    const legacyYaml = 'name: Legacy\nsteps: []\n';
    setup(
      {
        ...workflow,
        workflowUid: undefined,
        run_as_owner: undefined,
        run_as_permissions: {
          owner: { allowed: false, reason: 'missing_workflow_uid' },
          initiator: { allowed: false, reason: 'missing_workflow_uid' },
          service_account: allowed,
        },
        yaml: legacyYaml,
      },
      true,
      legacyYaml
    );
    expect(screen.getByTestId('runAsModeOwner')).toBeDisabled();
    expect(screen.getByTestId('runAsModeInitiator')).toBeDisabled();
    expect(screen.getByTestId('runAsModeServiceAccount')).toBeEnabled();
    const ownerAnchor = screen.getByTestId('runAsModeOwner').parentElement;
    expect(ownerAnchor).not.toBeNull();
    await userEvent.hover(ownerAnchor!);
    expect(
      await screen.findByText(
        'This legacy workflow has no workflow UID and cannot use Owner or Initiator.'
      )
    ).toBeInTheDocument();
  });

  it('respects server refusals even when the current choice is disabled', () => {
    setup({
      ...workflow,
      run_as_permissions: {
        owner: allowed,
        initiator: { allowed: false, reason: 'has_alert_action' },
        service_account: { allowed: false, reason: 'needs_bind_permission' },
      },
    });
    expect(screen.getByTestId('runAsModeInitiator')).toBeDisabled();
    expect(screen.getByTestId('runAsModeServiceAccount')).toBeDisabled();
    expect(mockPicker).not.toHaveBeenCalled();
  });

  it('keeps service accounts available to a creator without a profile', async () => {
    mockGetCurrentUser.mockResolvedValueOnce(
      mockAuthenticatedUser({ authentication_provider: { type: 'anonymous', name: 'anonymous' } })
    );
    setup(undefined, true, 'name: New\nsteps: []');
    await waitFor(() => expect(mockGetCurrentUser).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('runAsModeOwner')).toBeDisabled();
    expect(screen.getByTestId('runAsModeInitiator')).toBeDisabled();
    await userEvent.click(screen.getByTestId('runAsModeServiceAccount'));
    await userEvent.click(screen.getByText('Pick account'));
    expect(screen.getByTestId('workflowAccessAndRunAsApply')).toBeEnabled();
    await userEvent.click(screen.getByTestId('entityAccessControlMode'));
    await userEvent.click(await screen.findByText('Private'));
    expect(screen.getByTestId('workflowAccessAndRunAsApply')).toBeDisabled();
  });

  it('enables Initiator for new manual workflows', async () => {
    setup(undefined, true, 'triggers:\n  - type: manual\nsteps: []');
    await waitFor(() => expect(screen.getByTestId('runAsModeOwner')).toBeEnabled());
    expect(screen.getByTestId('runAsModeInitiator')).toBeEnabled();
  });

  it('disables Initiator for new scheduled workflows', async () => {
    setup(undefined, true, 'triggers:\n  - type: scheduled\nsteps: []');
    await waitFor(() => expect(screen.getByTestId('runAsModeOwner')).toBeEnabled());
    expect(screen.getByTestId('runAsModeInitiator')).toBeDisabled();
  });

  it('explains legacy trigger behavior without a prompt when no Run as mode is selectable', () => {
    const legacyYaml = 'name: Legacy\nsteps: []\n';
    setup(
      {
        ...workflow,
        run_as_owner: undefined,
        permissions: { manage: false, edit: true, read: true, execute: true },
        run_as_permissions: {
          owner: refused,
          initiator: refused,
          service_account: { allowed: false, reason: 'needs_bind_permission' },
        },
        yaml: legacyYaml,
      },
      true,
      legacyYaml
    );
    expect(screen.getByTestId('runAsModeDescription')).toHaveTextContent(
      'Uses legacy trigger behavior (manual runs use the caller; schedules use the last editor).'
    );
    expect(screen.getByTestId('runAsModeDescription')).not.toHaveTextContent('Choose a mode');
  });

  it('prompts an eligible legacy owner to opt in and falls back to createdBy for the owner label', async () => {
    const legacyYaml = 'name: Legacy\nsteps: []\n';
    setup(
      {
        ...workflow,
        run_as_owner: undefined,
        yaml: legacyYaml,
      },
      true,
      legacyYaml
    );
    expect(screen.getByTestId('runAsModeDescription')).toHaveTextContent(
      'Choose a mode to set a fixed execution identity.'
    );
    await userEvent.click(screen.getByTestId('runAsModeOwner'));
    expect(screen.getByTestId('runAsModeDescription')).toHaveTextContent('legacy-user');
  });
});
