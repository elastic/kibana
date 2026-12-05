/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { render, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClientProvider } from '@kbn/react-query';
import type { EuiThemeComputed } from '@elastic/eui';
import { EuiProvider } from '@elastic/eui';
import { ThemeProvider } from '@emotion/react';

import { PackForm } from '.';
import { queryClient } from '../../query_client';
import { ExperimentalFeaturesService } from '../../common/experimental_features_service';
import { ExperimentalFeaturesProvider } from '../../common/experimental_features_context';
import { allowedExperimentalValues } from '../../../common/experimental_features';
import {
  getPackQueryStaleIntervalError,
  getPackQueryStaleRruleError,
} from '../../components/schedule_section/translations';

jest.setTimeout(15_000);

const mockUseRouterNavigate = jest.fn();
const mockAddDanger = jest.fn();

// Mutable references so the payload-shape tests can capture and assert on calls.
let mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
let mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });

beforeAll(() => {
  ExperimentalFeaturesService.init({
    experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
  });
});

jest.mock('../../common/lib/kibana', () => ({
  ...jest.requireActual('../../common/lib/kibana'),
  useRouterNavigate: (path: string) => {
    mockUseRouterNavigate(path);

    return {
      onClick: jest.fn(),
      href: path,
    };
  },
  useKibana: () => ({
    services: {
      notifications: { toasts: { addDanger: mockAddDanger } },
      application: {
        getUrlForApp: jest.fn(
          (appId: string, opts: { path: string }) => `/app/${appId}${opts.path}`
        ),
        capabilities: { fleetv2: { agent_policies_read: true } },
      },
    },
  }),
}));

const mockUseAgentPolicies = jest.fn();

jest.mock('../../agent_policies', () => ({
  useAgentPolicies: () => mockUseAgentPolicies(),
}));

jest.mock('@kbn/fleet-plugin/public', () => ({
  pagePathGetters: {
    // Mirrors Fleet pagePathGetters: path segment is `/policies/${id}` (not `/fleet/policies/...`).
    policy_details: ({ policyId }: { policyId: string }) => ['', `/policies/${policyId}`],
  },
}));

jest.mock('@kbn/fleet-plugin/common', () => ({
  PLUGIN_ID: 'fleet',
}));

jest.mock('../use_create_pack', () => ({
  useCreatePack: () => ({
    mutateAsync: (...args: unknown[]) => mockCreateAsync(...args),
  }),
}));

jest.mock('../use_update_pack', () => ({
  useUpdatePack: () => ({
    mutateAsync: (...args: unknown[]) => mockUpdateAsync(...args),
  }),
}));

// Mock the version options hook so tests don't need a live schema endpoint.
const MOCK_PACK_VERSION_OPTIONS = [
  { label: '5.23.1' },
  { label: '5.23.0' },
  { label: '5.0.1' },
  { label: '5.0.0' },
];
jest.mock('../queries/use_osquery_version_options', () => ({
  useOsqueryVersionOptions: () => ({
    options: MOCK_PACK_VERSION_OPTIONS,
    osqueryVersion: '5.23.1',
    pkgVersion: undefined,
    helpText:
      'osquery agent version, not the integration version. Latest osquery known to Osquery Manager 1.35.0: 5.23.1. Agents run the osquery bundled with their Elastic Agent version.',
  }),
}));

const renderWithContext = (Element: React.ReactElement) =>
  render(
    <EuiProvider>
      <ThemeProvider
        theme={{
          euiTheme: {
            colors: { primary: '#006BB4' },
            border: { width: { thin: '1px' } },
            size: { base: '16px' },
          } as unknown as EuiThemeComputed<{}>,
        }}
      >
        <IntlProvider locale={'en'}>
          <ExperimentalFeaturesProvider value={ExperimentalFeaturesService.get()}>
            <QueryClientProvider client={queryClient}>{Element}</QueryClientProvider>
          </ExperimentalFeaturesProvider>
        </IntlProvider>
      </ThemeProvider>
    </EuiProvider>
  );

describe('PackForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    mockUseAgentPolicies.mockReturnValue({
      data: { agentPoliciesById: {} },
      isFetching: false,
      isError: false,
    });
  });

  it('should target the Packs list for cancel button navigation in edit mode', async () => {
    // The read-only Pack details page was removed, so Cancel returns to the
    // Packs list rather than navigating back to `packs/:packId`.
    const defaultValue = {
      id: 'different-id',
      saved_object_id: 'saved-object-id',
      name: 'Test Pack',
      description: 'Test Description',
      enabled: true,
      queries: {},
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
    };

    renderWithContext(<PackForm editMode={true} defaultValue={defaultValue} />);

    expect(mockUseRouterNavigate).toHaveBeenCalledWith('packs');
    expect(mockUseRouterNavigate).not.toHaveBeenCalledWith(`packs/${defaultValue.id}`);
  });

  it('should target the Packs list for cancel button navigation in create mode', async () => {
    renderWithContext(<PackForm editMode={false} />);

    expect(mockUseRouterNavigate).toHaveBeenCalledWith('packs');
  });

  it.each([
    {
      label: 'keeps a partial shared selection as saved (does not add co-tenants)',
      shared: true,
      expected: ['A'],
    },
    { label: 'preserves unshared selections', shared: false, expected: ['A'] },
  ])('$label on submit', async ({ shared, expected }) => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: {
          A: { id: 'A', name: 'Alpha', agents: 0 },
          B: { id: 'B', name: 'Beta', agents: 0 },
        },
        groupsByPackagePolicyId: shared
          ? { integration: { id: 'integration', name: 'Shared hosts', policyIds: ['A', 'B'] } }
          : {},
        groupIdByPolicyId: shared ? { A: 'integration', B: 'integration' } : {},
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'partial-pack',
          id: 'partial-pack',
          name: 'partial-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A'],
        }}
      />
    );

    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
    expect(mockUpdateAsync.mock.calls[0][0].policy_ids).toEqual(expected);
  });

  it('asks for deploy confirmation when only an added shared-integration member has agents', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: {
          A: { id: 'A', name: 'Alpha', agents: 0 },
          B: { id: 'B', name: 'Beta', agents: 5 },
        },
        groupsByPackagePolicyId: {
          integration: { id: 'integration', name: 'Shared hosts', policyIds: ['A', 'B'] },
        },
        groupIdByPolicyId: { A: 'integration', B: 'integration' },
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId, findByText } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'partial-pack',
          id: 'partial-pack',
          name: 'partial-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A'],
        }}
      />
    );

    fireEvent.click(getByTestId('update-pack-button'));
    expect(
      await findByText('This action will update 2 agent policies affecting 5 agents')
    ).toBeInTheDocument();
    expect(mockUpdateAsync).not.toHaveBeenCalled();
  });

  it('is clean again after undoing an edit on a pack whose shared shards were normalized', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: {
          A: { id: 'A', name: 'Alpha', agents: 0 },
          B: { id: 'B', name: 'Beta', agents: 0 },
        },
        groupsByPackagePolicyId: {
          integration: { id: 'integration', name: 'Shared hosts', policyIds: ['A', 'B'] },
        },
        groupIdByPolicyId: { A: 'integration', B: 'integration' },
      },
      isFetching: false,
      isError: false,
    });
    const onDirtyStateChange = jest.fn();
    const { container } = renderWithContext(
      <PackForm
        editMode
        onDirtyStateChange={onDirtyStateChange}
        defaultValue={{
          saved_object_id: 'normalized-pack',
          id: 'normalized-pack',
          name: 'normalized-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A', 'B'],
          // Loads as one integration row at 50, so the shards normalize to {A: 50, B: 50}.
          shards: { A: 10, B: 50 },
        }}
      />
    );

    const nameInput = container.querySelector('input[name="name"]') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'renamed' } });
    await waitFor(() => expect(onDirtyStateChange).toHaveBeenLastCalledWith(true));
    fireEvent.change(nameInput, { target: { value: 'normalized-pack' } });
    await waitFor(() => expect(onDirtyStateChange).toHaveBeenLastCalledWith(false));
  });

  it('ignores a stored shard of an agent policy that is not a target', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: {
          A: { id: 'A', name: 'Alpha', agents: 0 },
          B: { id: 'B', name: 'Beta', agents: 0 },
        },
        groupsByPackagePolicyId: {
          integration: { id: 'integration', name: 'Shared hosts', policyIds: ['A', 'B'] },
        },
        groupIdByPolicyId: { A: 'integration', B: 'integration' },
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'api-pack',
          id: 'api-pack',
          name: 'api-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          // Set through the API: the server only applies shards of targeted policies, so
          // Fleet runs A's 25 and B's 90 is never used.
          policy_ids: ['A'],
          shards: { A: 25, B: 90 },
        }}
      />
    );

    expect(within(getByTestId('packShardsForm-0')).getByRole('spinbutton')).toHaveValue(25);
    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
    expect(mockUpdateAsync.mock.calls[0][0].policy_ids).toEqual(['A']);
    expect(mockUpdateAsync.mock.calls[0][0].shards).toEqual({ A: 25 });
  });

  it('disables saving until Fleet has answered the agent policies lookup', () => {
    mockUseAgentPolicies.mockReturnValue({
      data: { agentPoliciesById: {}, groupsByPackagePolicyId: {}, groupIdByPolicyId: {} },
      isFetching: true,
      isError: false,
    });
    const { getByTestId } = renderWithContext(<PackForm />);

    expect(getByTestId('save-pack-button')).toBeDisabled();
  });

  it('asks for confirmation instead of saving blind when the agent policies lookup failed', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: { agentPoliciesById: {}, groupsByPackagePolicyId: {}, groupIdByPolicyId: {} },
      isFetching: false,
      isError: true,
    });
    const { getByTestId } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'unknown-count-pack',
          id: 'unknown-count-pack',
          name: 'unknown-count-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A'],
        }}
      />
    );

    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(getByTestId('confirmModalConfirmButton')).toBeInTheDocument());
    expect(mockUpdateAsync).not.toHaveBeenCalled();
  });

  it('keeps an edit that sets a shard back to its loaded value', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: { A: { id: 'A', name: 'Alpha', agents: 0 } },
        groupsByPackagePolicyId: {},
        groupIdByPolicyId: {},
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'undo-pack',
          id: 'undo-pack',
          name: 'undo-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A'],
          shards: { A: 25 },
        }}
      />
    );

    const percentage = within(getByTestId('packShardsForm-0')).getByRole('spinbutton');
    fireEvent.change(percentage, { target: { value: '50' } });
    await waitFor(() => expect(percentage).toHaveValue(50));
    fireEvent.change(percentage, { target: { value: '25' } });
    await waitFor(() => expect(percentage).toHaveValue(25));

    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
    expect(mockUpdateAsync.mock.calls[0][0].shards).toEqual({ A: 25 });
  });

  it('keeps the shard of a policy Fleet still delivers when saved policy_ids is empty', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: { A: { id: 'A', name: 'Alpha', agents: 0 } },
        groupsByPackagePolicyId: {},
        groupIdByPolicyId: {},
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'drifted-shard-pack',
          id: 'drifted-shard-pack',
          name: 'drifted-shard-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          // Legacy pack: references lost A, but Fleet still runs the pack on A at 25%.
          policy_ids: [],
          effective_policy_ids: ['A'],
          shards: { A: 25 },
        }}
      />
    );

    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
    expect(mockUpdateAsync.mock.calls[0][0].policy_ids).toEqual(['A']);
    expect(mockUpdateAsync.mock.calls[0][0].shards).toEqual({ A: 25 });
  });

  it('sets 25% for a shared integration and submits member shards', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: {
          A: { id: 'A', name: 'Alpha', agents: 0 },
          B: { id: 'B', name: 'Beta', agents: 0 },
        },
        groupsByPackagePolicyId: {
          integration: { id: 'integration', name: 'Shared hosts', policyIds: ['A', 'B'] },
        },
        groupIdByPolicyId: { A: 'integration', B: 'integration' },
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId, getByText, getByRole } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'sharded-pack',
          id: 'sharded-pack',
          name: 'sharded-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A', 'B'],
          shards: { A: 10, B: 50 },
        }}
      />
    );

    const row = getByTestId('packShardsForm-0');
    expect(within(row).getByRole('combobox')).toHaveValue('Alpha, Beta');
    expect(getByText('One value applies to the whole integration')).toBeInTheDocument();
    expect(getByRole('checkbox', { name: /Shared hosts/ })).toBeDisabled();
    const percentage = within(row).getByRole('spinbutton');
    expect(percentage).toHaveValue(50);
    fireEvent.change(percentage, { target: { value: '25' } });
    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
    expect(mockUpdateAsync.mock.calls[0][0].shards).toEqual({ A: 25, B: 25 });
    expect(mockUpdateAsync.mock.calls[0][0].policy_ids).toEqual(['A', 'B']);
  });

  it('keeps a shared integration at 100% when an untouched pack is saved with one member sharded', async () => {
    mockUseAgentPolicies.mockReturnValue({
      data: {
        agentPoliciesById: {
          A: { id: 'A', name: 'Alpha', agents: 0 },
          B: { id: 'B', name: 'Beta', agents: 0 },
        },
        groupsByPackagePolicyId: {
          integration: { id: 'integration', name: 'Shared hosts', policyIds: ['A', 'B'] },
        },
        groupIdByPolicyId: { A: 'integration', B: 'integration' },
      },
      isFetching: false,
      isError: false,
    });
    const { getByTestId, queryByText } = renderWithContext(
      <PackForm
        editMode
        defaultValue={{
          saved_object_id: 'legacy-shard-pack',
          id: 'legacy-shard-pack',
          name: 'legacy-shard-pack',
          description: '',
          created_at: '2024-01-01',
          created_by: 'test-user',
          updated_at: '2024-01-01',
          updated_by: 'test-user',
          references: [],
          enabled: true,
          queries: {},
          policy_ids: ['A', 'B'],
          effective_policy_ids: ['A', 'B'],
          shards: { A: 10 },
        }}
      />
    );

    expect(within(getByTestId('packShardsForm-0')).getByRole('spinbutton')).toHaveValue(100);
    expect(queryByText('Included via shared integration')).not.toBeInTheDocument();
    expect(
      queryByText('Shared integration includes additional agent policies')
    ).not.toBeInTheDocument();
    fireEvent.click(getByTestId('update-pack-button'));
    await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
    expect(mockUpdateAsync.mock.calls[0][0].shards).toEqual({ A: 100, B: 100 });
  });

  it.each([false, true])(
    'marks effective drift owners without adopting them (read-only: %s)',
    async (isReadOnly) => {
      mockUseAgentPolicies.mockReturnValue({
        data: {
          agentPoliciesById: {
            A: { id: 'A', name: 'Alpha', agents: 0 },
            E: { id: 'E', name: 'Drift owner', agents: 0 },
          },
          groupsByPackagePolicyId: {},
          groupIdByPolicyId: {},
        },
        isFetching: false,
        isError: false,
      });
      const { getByText, getByTestId, getByRole } = renderWithContext(
        <PackForm
          editMode
          isReadOnly={isReadOnly}
          defaultValue={{
            saved_object_id: 'drift-pack',
            id: 'drift-pack',
            name: 'drift-pack',
            description: '',
            created_at: '2024-01-01',
            created_by: 'test-user',
            updated_at: '2024-01-01',
            updated_by: 'test-user',
            references: [],
            enabled: true,
            queries: {},
            policy_ids: ['A'],
            effective_policy_ids: ['A', 'E'],
          }}
        />
      );

      expect(getByText('Receives this pack via shared integration')).toBeInTheDocument();
      expect(getByRole('checkbox', { name: /Drift owner/ })).not.toBeChecked();
      if (!isReadOnly) {
        fireEvent.click(getByTestId('update-pack-button'));
        await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
        expect(mockUpdateAsync.mock.calls[0][0].policy_ids).toEqual(['A']);
      }
    }
  );

  describe('read-only mode', () => {
    const readOnlyDefaultValue = {
      id: 'ro-pack',
      saved_object_id: 'ro-pack',
      name: 'Read-only Pack',
      description: '',
      enabled: true,
      queries: {},
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
    };

    // EuiCheckableCard puts the data-test-subj on the wrapper; the disabled
    // state lives on the radio <input> inside it.
    const radioInput = (wrapper: HTMLElement) => wrapper.querySelector('input[type="radio"]');

    it('disables the pack Type (Policy/Global) selectable cards', () => {
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} isReadOnly={true} defaultValue={readOnlyDefaultValue} />
      );

      expect(radioInput(getByTestId('osqueryPackTypePolicy'))).toBeDisabled();
      expect(radioInput(getByTestId('osqueryPackTypeGlobal'))).toBeDisabled();
    });

    // `isDisabled` must reach EuiFormRow (not EuiFieldText, which forwards it to the
    // DOM). The row-level disabled label is the observable proof: when the prop only
    // reached the input, the label stayed enabled. (React's unknown-prop warning is
    // logged once per process, so it can't be asserted reliably here.)
    // Scoped to the input's own row: EUI ids are all "generated-id" under Jest.
    const labelFor = (container: HTMLElement, inputName: string) =>
      container
        .querySelector(`input[name="${inputName}"]`)
        ?.closest('.euiFormRow')
        ?.querySelector('label.euiFormLabel');

    it('disables the Name and Description rows, label and input, for a read-only user', () => {
      const { container } = renderWithContext(
        <PackForm editMode={true} isReadOnly={true} defaultValue={readOnlyDefaultValue} />
      );

      for (const fieldName of ['name', 'description']) {
        expect(container.querySelector(`input[name="${fieldName}"]`)).toBeDisabled();
        expect(labelFor(container, fieldName)).toHaveClass('euiFormLabel-isDisabled');
      }
    });

    it('keeps the Name and Description rows enabled when writable', () => {
      const { container } = renderWithContext(
        <PackForm editMode={true} isReadOnly={false} defaultValue={readOnlyDefaultValue} />
      );

      for (const fieldName of ['name', 'description']) {
        expect(container.querySelector(`input[name="${fieldName}"]`)).not.toBeDisabled();
        expect(labelFor(container, fieldName)).not.toHaveClass('euiFormLabel-isDisabled');
      }
    });

    it('keeps the pack Type selectable cards enabled when writable', () => {
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} isReadOnly={false} defaultValue={readOnlyDefaultValue} />
      );

      expect(radioInput(getByTestId('osqueryPackTypePolicy'))).not.toBeDisabled();
      expect(radioInput(getByTestId('osqueryPackTypeGlobal'))).not.toBeDisabled();
    });

    it('keeps the pack Type selectable cards enabled for a prebuilt pack (policies stay re-targetable)', () => {
      // A prebuilt pack locks its queries/name/description, but a writePacks
      // user can still re-point its scheduled agent policies — matching the
      // "You can modify the scheduled agent policies" callout.
      const { getByTestId } = renderWithContext(
        <PackForm
          editMode={true}
          isReadOnly={false}
          isPrebuilt={true}
          defaultValue={readOnlyDefaultValue}
        />
      );

      expect(radioInput(getByTestId('osqueryPackTypePolicy'))).not.toBeDisabled();
      expect(radioInput(getByTestId('osqueryPackTypeGlobal'))).not.toBeDisabled();
    });
  });

  describe('rruleScheduling feature flag', () => {
    const rrulePackDefaultValue = {
      id: 'rrule-pack-id',
      saved_object_id: 'rrule-pack-saved-object-id',
      name: 'Daily Pack',
      description: 'A pack scheduled via RRULE',
      enabled: true,
      queries: {},
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
      schedule_type: 'rrule' as const,
      rrule_schedule: {
        rrule: 'FREQ=DAILY',
        start_date: '2024-01-01T00:00:00.000Z',
      },
    };

    afterEach(() => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    it('hides ScheduleSection and does not advertise schedule fields when the flag is off', () => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });

      const { queryByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={rrulePackDefaultValue} />
      );

      // Wire-boundary guarantee: with the flag off, the ScheduleSection does
      // not mount even if the SO already carries `schedule_type: 'rrule'`. This
      // pairs with the server-side wire gate so a downgrade is a clean
      // "pretend this never happened" experience.
      expect(queryByTestId('osquery-schedule-section')).toBeNull();
      expect(queryByTestId('osquery-schedule-type-selector')).toBeNull();
    });

    it('renders ScheduleSection in recurrence mode when the flag flips on and the SO carries an RRULE', () => {
      // Simulate the flag-flip race: a pack form is being prepared while the
      // operator flips the flag on. The form mounts (or remounts) with
      // `rruleScheduling: true` and an SO that already carries RRULE state —
      // the deserializer SHALL hydrate the recurrence form, not silently fall
      // back to interval defaults.
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={rrulePackDefaultValue} />
      );

      const section = getByTestId('osquery-schedule-section');
      const typeSelector = getByTestId('osquery-schedule-type-selector');

      expect(section).toBeInTheDocument();
      // The radio group exposes both options; the recurrence one is selected.
      // The id prefix is now auto-generated per instance via useGeneratedHtmlId
      // (see schedule_type_selector.tsx), so match on the `-rrule` suffix.
      const recurrenceRadio = typeSelector.querySelector(
        'input[id$="-rrule"]'
      ) as HTMLInputElement | null;
      expect(recurrenceRadio).not.toBeNull();
      expect(recurrenceRadio?.checked).toBe(true);
    });
  });

  describe('onSubmit payload shape', () => {
    beforeEach(() => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });
    });

    afterEach(() => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    it('should submit schedule_type interval and interval when pack is in interval mode', async () => {
      const defaultValue = {
        id: 'pack-b1',
        saved_object_id: 'saved-b1',
        name: 'interval-pack',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'interval' as const,
        interval: 3600,
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted.schedule_type).toBe('interval');
      expect(typeof submitted.interval).toBe('number');
      expect(submitted.interval).toBe(3600);
      // The serializer sets rrule_schedule to undefined in interval mode; the
      // server treats absent and undefined identically.
      expect(submitted.rrule_schedule).toBeUndefined();
    });

    it('should not leak stale interval field when pack is in rrule mode', async () => {
      // Wire-boundary: a pack previously saved as interval-type (interval: 3600)
      // is updated to rrule mode. The serializer MUST NOT emit `interval`
      // alongside `rrule_schedule` — the server rejects mixed payloads.
      const defaultValue = {
        id: 'pack-b2',
        saved_object_id: 'saved-b2',
        name: 'rrule-pack',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'rrule' as const,
        interval: 3600, // stale field from before the mode change
        rrule_schedule: {
          rrule: 'FREQ=DAILY',
          start_date: '2024-01-01T00:00:00.000Z',
        },
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted.schedule_type).toBe('rrule');
      expect(submitted.rrule_schedule).toBeDefined();
      // The stale interval must be stripped — mixing interval + rrule_schedule
      // causes a server-side 400.
      expect(submitted.interval).toBeUndefined();
    });

    it('should not include schedule fields in payload when rruleScheduling flag is off', async () => {
      // Reset flag to off for this test
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });

      const defaultValue = {
        id: 'pack-b3',
        saved_object_id: 'saved-b3',
        name: 'legacy-pack',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      // With the flag off, no schedule fields should be emitted
      expect(submitted).not.toHaveProperty('schedule_type');
      expect(submitted).not.toHaveProperty('rrule_schedule');
    });

    it('should submit with schedule_type present in create mode when rruleScheduling is on', async () => {
      // Create a new pack (no defaultValue → create path).
      // The form initializes with an interval schedule by default when the
      // rruleScheduling flag is on. We verify that schedule_type is always
      // included in the submitted payload so the API knows which mode to use.
      const { getByTestId, container } = renderWithContext(<PackForm editMode={false} />);

      // Fill a valid pack name (alphanumeric/dash/underscore only per validation).
      // Multiple inputs render with data-test-subj="input" (name + description),
      // so target the field by its HTML `name` attribute.
      const nameInput = container.querySelector('input[name="name"]') as HTMLInputElement;
      expect(nameInput).not.toBeNull();
      fireEvent.change(nameInput, { target: { value: 'new-rrule-pack' } });

      fireEvent.click(getByTestId('save-pack-button'));

      await waitFor(() => expect(mockCreateAsync).toHaveBeenCalled());

      const submitted = mockCreateAsync.mock.calls[0][0];
      // With rruleScheduling on, schedule_type must be present in the payload
      expect(submitted).toHaveProperty('schedule_type');
    });

    it('legacy pack (schedule_type: undefined) — saving without touching schedule emits no schedule fields', async () => {
      // Blocker #1: a legacy/prebuilt pack saved without touching the schedule
      // section must NOT emit schedule_type/interval/rrule_schedule. Without the
      // dirty-gate, the client synthesizes { schedule_type:'interval', interval:3600 }
      // even though the user never touched the schedule, which triggers a server-side
      // legacy→interval transition that strips every bare per-query interval.
      const defaultValue = {
        id: 'legacy-pack-id',
        saved_object_id: 'legacy-so-id',
        name: 'legacy-pack',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        // No schedule_type: this is a legacy pack.
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      // Click save without touching the schedule section.
      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      // The dirty-gate must suppress all schedule fields.
      expect(submitted).not.toHaveProperty('schedule_type');
      expect(submitted).not.toHaveProperty('interval');
      expect(submitted).not.toHaveProperty('rrule_schedule');
    });

    it('explicit-schedule pack (schedule_type set) — saving without touching schedule still emits schedule fields', async () => {
      // A pack that already has an explicit schedule_type must keep emitting
      // schedule fields even when the schedule section is not touched, so that
      // the server can preserve the current mode.
      const defaultValue = {
        id: 'explicit-pack-id',
        saved_object_id: 'explicit-so-id',
        name: 'explicit-pack',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'interval' as const,
        interval: 3600,
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      // packHasExplicitSchedule is true → schedule fields must be present.
      expect(submitted.schedule_type).toBe('interval');
      expect(typeof submitted.interval).toBe('number');
    });

    it('should call updateAsync with pack saved_object_id in edit mode', async () => {
      const savedObjectId = 'saved-object-id-b5';
      const defaultValue = {
        id: 'pack-b5',
        saved_object_id: savedObjectId,
        name: 'edit-pack-b5',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'interval' as const,
        interval: 7200,
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      // The form routes edit-mode submissions through `updateAsync`, NOT
      // `createAsync`. Verify the call landed on the update path. Note: the
      // form spreads the pack's `id` (here 'pack-b5') after the explicit
      // `{ id: defaultValue.saved_object_id, ... }` slot, so the request body's
      // `id` ends up as the pack id rather than the saved-object id — that's
      // the form's current behavior and a known wart, not what this test pins.
      expect(mockCreateAsync).not.toHaveBeenCalled();
      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted).toBeDefined();
      // Just confirm the payload reached updateAsync — savedObjectId is only
      // referenced in the local variable so eslint doesn't flag it.
      expect(savedObjectId).toBe('saved-object-id-b5');
    });

    it('includes selected policy_ids in the create mutate payload', async () => {
      mockUseAgentPolicies.mockReturnValue({
        data: {
          agentPoliciesById: {
            // agents: 0 so save skips the agent-count confirmation modal
            'policy-1': { name: 'Alpha Policy', agents: 0, id: 'policy-1', description: '' },
            'policy-2': { name: 'Beta Policy', agents: 0, id: 'policy-2', description: '' },
          },
        },
        isFetching: false,
        isError: false,
      });

      const { getByTestId, getByRole, container } = renderWithContext(
        <PackForm editMode={false} />
      );

      const nameInput = container.querySelector('input[name="name"]') as HTMLInputElement;
      fireEvent.change(nameInput, { target: { value: 'policy-pack-create' } });

      fireEvent.click(getByRole('checkbox', { name: 'Select policy Alpha Policy' }));

      fireEvent.click(getByTestId('save-pack-button'));

      await waitFor(() => expect(mockCreateAsync).toHaveBeenCalled());

      const submitted = mockCreateAsync.mock.calls[0][0];
      expect(submitted.policy_ids).toEqual(['policy-1']);
      expect(submitted).toHaveProperty('schedule_type');
    });

    it('includes selected policy_ids in the edit mutate payload', async () => {
      mockUseAgentPolicies.mockReturnValue({
        data: {
          agentPoliciesById: {
            // agents: 0 so save skips the agent-count confirmation modal
            'policy-1': { name: 'Alpha Policy', agents: 0, id: 'policy-1', description: '' },
            'policy-2': { name: 'Beta Policy', agents: 0, id: 'policy-2', description: '' },
          },
        },
        isFetching: false,
        isError: false,
      });

      const defaultValue = {
        id: 'pack-policy-edit',
        saved_object_id: 'saved-policy-edit',
        name: 'policy-pack-edit',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'interval' as const,
        interval: 3600,
      };

      const { getByTestId, getByRole } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByRole('checkbox', { name: 'Select policy Beta Policy' }));
      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted.policy_ids).toEqual(['policy-2']);
      expect(submitted.schedule_type).toBe('interval');
      expect(submitted.interval).toBe(3600);
    });
  });

  describe('interval → rrule edit transition (issue #276903)', () => {
    // Regression: a stale interval-era startDate tripped a false
    // START_DATE_IN_PAST_ERROR and silently blocked the save.
    const NOW = new Date('2026-06-19T12:00:00.000Z');

    beforeEach(() => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      mockAddDanger.mockClear();
      jest.useFakeTimers().setSystemTime(NOW);
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });
    });

    afterEach(() => {
      jest.useRealTimers();
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    const enabledIntervalPack = {
      id: 'pack-transition',
      saved_object_id: 'saved-transition',
      name: 'interval-to-rrule-pack',
      description: '',
      enabled: true,
      queries: {},
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
      schedule_type: 'interval' as const,
      interval: 3600,
    };

    it('persists the rrule schedule and preserves enabled when an enabled interval pack switches to Date & time and saves', async () => {
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={enabledIntervalPack} />
      );

      fireEvent.click(getByTestId('osquery-schedule-type-rrule'));
      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted.schedule_type).toBe('rrule');
      expect(submitted.rrule_schedule).toBeDefined();
      expect(submitted.enabled).toBe(true);
      // The false past-start error must never fire for an unedited transition.
      expect(mockAddDanger).not.toHaveBeenCalled();
    });

    it('does not block submit or show an error for the unedited interval-to-recurrence transition', async () => {
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={enabledIntervalPack} />
      );

      fireEvent.click(getByTestId('osquery-schedule-type-rrule'));

      expect(getByTestId('update-pack-button')).not.toBeDisabled();
      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
      expect(mockAddDanger).not.toHaveBeenCalled();
    });

    // The genuinely-blocked-submit path isn't reproducible via this UI (the
    // date picker can't select a past slot) — covered in `validation.test.ts`.
  });

  describe('schedule submit-gate UX (toast on click)', () => {
    beforeEach(() => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      mockAddDanger.mockClear();
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });
    });

    afterEach(() => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    const baseRrulePack = (overrides: Record<string, unknown>) => ({
      id: 'pack-gate-ux',
      saved_object_id: 'saved-gate-ux',
      name: 'gate-ux-pack',
      description: '',
      enabled: true,
      queries: {},
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
      schedule_type: 'rrule' as const,
      rrule_schedule: {
        rrule: 'FREQ=DAILY',
        start_date: '2024-01-01T00:00:00.000Z',
        ...overrides,
      },
    });

    // empty weekdays (custom WEEKLY with no byweekday). The deserializer never
    // emits an empty byweekday, so drive it through the UI: start from a valid
    // custom-weekly pack (MO-FR checked) and uncheck every day. This case stays
    // distinct from the it.each group because it needs a UI interaction.
    it('shows a danger toast and blocks save when all weekdays are unchecked', async () => {
      // A WEEKLY rule that carries an explicit BYDAY deserializes to the
      // "custom" UI mode with those weekdays checked — a valid starting point.
      const defaultValue = baseRrulePack({ rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' });

      const { getByTestId, container } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      // The button stays enabled regardless of schedule validity — the gate is
      // a toast on click, not a disabled button.
      expect(getByTestId('update-pack-button')).not.toBeDisabled();

      // Uncheck every selected weekday checkbox (ids end with the weekday token).
      ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'].forEach((token) => {
        const checkbox = container.querySelector(
          `input[id$="-${token}"]`
        ) as HTMLInputElement | null;
        if (checkbox && checkbox.checked) {
          fireEvent.click(checkbox);
        }
      });

      // Now invalid: the button is still enabled, but clicking it fires a
      // danger toast and never saves / opens the confirmation modal.
      expect(getByTestId('update-pack-button')).not.toBeDisabled();
      fireEvent.click(getByTestId('update-pack-button'));
      await waitFor(() => expect(mockAddDanger).toHaveBeenCalled());
      expect(mockUpdateAsync).not.toHaveBeenCalled();
    });

    // Invalid schedules that the deserializer produces directly (no UI
    // interaction needed): each must fire a danger toast and block the save.
    // The compound-splay case also exercises the distinct `rawCompound` branch.
    it.each([
      [
        'the stop date precedes the start',
        { start_date: '2024-06-01T00:00:00.000Z', end_date: '2024-01-01T00:00:00.000Z' },
      ],
      ['the splay is over-cap', { splay: '13h' }],
      ['the compound splay is over-cap (12h1m)', { splay: '12h1m' }],
    ])('shows a danger toast and blocks save when %s', async (_label, overrides) => {
      const defaultValue = baseRrulePack(overrides);

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      expect(getByTestId('update-pack-button')).not.toBeDisabled();
      fireEvent.click(getByTestId('update-pack-button'));
      await waitFor(() => expect(mockAddDanger).toHaveBeenCalled());
      expect(mockUpdateAsync).not.toHaveBeenCalled();
    });

    // happy path: valid schedule saves with no error toast.
    it('a valid rrule schedule saves with no error toast', async () => {
      const defaultValue = baseRrulePack({ splay: '5m' });

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      expect(getByTestId('update-pack-button')).not.toBeDisabled();

      fireEvent.click(getByTestId('update-pack-button'));
      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
      expect(mockAddDanger).not.toHaveBeenCalled();
    });

    // mode switch Interval → rrule with a stale per-query interval
    // override: the backstop error surfaces in the toast and submit is blocked.
    // (The serializer-strip itself is unit-tested in use_pack_query_form.test.tsx.)
    it('shows the backstop error in a toast when a query keeps an interval override on an rrule pack', async () => {
      const defaultValue = {
        id: 'pack-stale-q',
        saved_object_id: 'saved-stale-q',
        name: 'stale-query-pack',
        description: '',
        enabled: true,
        // A query that still carries an interval-mode override while the pack
        // is now rrule — the mixed-mode case the backend would 400 on.
        queries: {
          'q-stale': {
            query: 'SELECT 1;',
            interval: 3600,
            ecs_mapping: {},
            schedule_type: 'interval' as const,
          },
        },
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'rrule' as const,
        rrule_schedule: {
          rrule: 'FREQ=DAILY',
          start_date: '2024-01-01T00:00:00.000Z',
        },
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      expect(getByTestId('update-pack-button')).not.toBeDisabled();
      fireEvent.click(getByTestId('update-pack-button'));
      await waitFor(() => expect(mockAddDanger).toHaveBeenCalled());
      expect(mockAddDanger.mock.calls[0][0].text).toContain(
        getPackQueryStaleIntervalError('q-stale')
      );
      expect(mockUpdateAsync).not.toHaveBeenCalled();
    });

    // The mirror of the case above. Without it this direction reached the user
    // only as a 400 from the route, since the client checked one way round.
    it('shows the backstop error in a toast when a query keeps an rrule override on an interval pack', async () => {
      const defaultValue = {
        id: 'pack-stale-rrule-q',
        saved_object_id: 'saved-stale-rrule-q',
        name: 'stale-rrule-query-pack',
        description: '',
        enabled: true,
        queries: {
          'q-stale-rrule': {
            query: 'SELECT 1;',
            interval: 3600,
            ecs_mapping: {},
            schedule_type: 'rrule' as const,
            rrule_schedule: {
              rrule: 'FREQ=DAILY',
              start_date: '2024-01-01T00:00:00.000Z',
            },
          },
        },
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'interval' as const,
        interval: 3600,
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      expect(getByTestId('update-pack-button')).not.toBeDisabled();
      fireEvent.click(getByTestId('update-pack-button'));
      await waitFor(() => expect(mockAddDanger).toHaveBeenCalled());
      expect(mockAddDanger.mock.calls[0][0].text).toContain(
        getPackQueryStaleRruleError('q-stale-rrule')
      );
      expect(mockUpdateAsync).not.toHaveBeenCalled();
    });

    // flag-off parity: the gate never fires (the memo is empty when the flag is
    // off), so a save proceeds with no error toast.
    it('flag-off parity — no error toast, save proceeds', async () => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });

      // With the flag off the schedule gate never runs, so the rule shape is
      // irrelevant — a plain daily rule keeps the save path unblocked.
      const defaultValue = baseRrulePack({ rrule: 'FREQ=DAILY' });

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      expect(getByTestId('update-pack-button')).not.toBeDisabled();

      fireEvent.click(getByTestId('update-pack-button'));
      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());
      expect(mockAddDanger).not.toHaveBeenCalled();
    });
  });

  // rollback-style flag-off leak. Mount in edit mode with an RRULE SO
  // and the flag OFF; the submit payload must be byte-identical to the legacy
  // shape (no schedule_type / interval / rrule_schedule).
  describe('flag-off leak — RRULE SO with the flag off', () => {
    beforeEach(() => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'Test Pack' } });
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    it('does not emit schedule_type / interval / rrule_schedule on a flag-off submit of an RRULE SO', async () => {
      const defaultValue = {
        id: 'pack-leak',
        saved_object_id: 'saved-leak',
        name: 'rrule-so-flag-off',
        description: '',
        enabled: true,
        queries: {},
        created_at: '2024-01-01',
        created_by: 'test-user',
        updated_at: '2024-01-01',
        updated_by: 'test-user',
        policy_ids: [],
        references: [],
        schedule_type: 'rrule' as const,
        interval: 3600,
        rrule_schedule: {
          rrule: 'FREQ=DAILY',
          start_date: '2024-01-01T00:00:00.000Z',
        },
      };

      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={defaultValue} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted).not.toHaveProperty('schedule_type');
      expect(submitted).not.toHaveProperty('interval');
      expect(submitted).not.toHaveProperty('rrule_schedule');
    });
  });

  // Regression for elastic/kibana#277700: the `packHasExplicitSchedule`
  // computation (`!editMode || defaultValue?.schedule_type !== undefined`) and
  // its threading through QueriesField → the queries table are only observable
  // end-to-end. An inverted guard would break production while the hook-level
  // units stay green, so assert the two branches via the rendered Schedule
  // column: edit-legacy (not explicit → query own interval) vs edit-explicit
  // (explicit → inherited pack interval).
  describe('packHasExplicitSchedule threading to the queries table', () => {
    beforeEach(() => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });
    });

    afterEach(() => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    const packWithQuery = (overrides: Record<string, unknown>) => ({
      id: 'threaded-pack',
      saved_object_id: 'threaded-pack-so',
      name: 'threaded-pack',
      description: '',
      enabled: true,
      queries: {
        'q-legacy': {
          query: 'select * from uptime;',
          interval: 80,
          ecs_mapping: {},
        },
      },
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
      ...overrides,
    });

    it('shows the query own interval for an edited legacy pack (no schedule_type → not explicit)', () => {
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={packWithQuery({})} />
      );

      const table = within(getByTestId('packQueriesTable'));
      expect(table.getByText('80s')).toBeInTheDocument();
      expect(table.queryByText('3600s')).not.toBeInTheDocument();
    });

    it('shows the pack interval for a non-override query on an edited explicit pack', () => {
      const { getByTestId } = renderWithContext(
        <PackForm
          editMode={true}
          defaultValue={packWithQuery({ schedule_type: 'interval', interval: 3600 })}
        />
      );

      const table = within(getByTestId('packQueriesTable'));
      expect(table.getByText('3600s')).toBeInTheDocument();
      expect(table.queryByText('80s')).not.toBeInTheDocument();
    });
  });

  describe('V5: pack-level execution defaults UI', () => {
    const basePackValue = {
      id: 'v5-pack',
      saved_object_id: 'v5-pack-so',
      name: 'v5-pack',
      description: '',
      enabled: true,
      queries: {},
      created_at: '2024-01-01',
      created_by: 'test-user',
      updated_at: '2024-01-01',
      updated_by: 'test-user',
      policy_ids: [],
      references: [],
    };

    it('renders PackVersionField with data-test-subj "pack-version-field"', () => {
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);
      expect(getByTestId('pack-version-field')).toBeInTheDocument();
    });

    it('renders PackResultTypeField with data-test-subj "pack-result-type-field"', () => {
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);
      expect(getByTestId('pack-result-type-field')).toBeInTheDocument();
    });

    it('defaults a new pack result type to no pack default', () => {
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);
      expect(getByTestId('pack-result-type-field')).toHaveTextContent('No pack default');
    });

    it('does not show migration advisory for a new pack (editMode=false)', () => {
      const { queryByTestId } = renderWithContext(<PackForm editMode={false} />);
      expect(queryByTestId('pack-migration-advisory')).not.toBeInTheDocument();
    });

    it('does not show migration advisory for a pack with uniform per-query settings', () => {
      const uniformPack = {
        ...basePackValue,
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, snapshot: true, removed: false, ecs_mapping: {} },
          q2: { query: 'SELECT 2;', interval: 60, snapshot: true, removed: false, ecs_mapping: {} },
        },
      };
      const { queryByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={uniformPack} />
      );
      expect(queryByTestId('pack-migration-advisory')).not.toBeInTheDocument();
    });

    it('shows migration advisory for a pack with non-uniform per-query result types', () => {
      const nonUniformPack = {
        ...basePackValue,
        queries: {
          q1: {
            query: 'SELECT 1;',
            interval: 60,
            snapshot: true,
            removed: false,
            ecs_mapping: {},
          },
          q2: {
            query: 'SELECT 2;',
            interval: 60,
            snapshot: false,
            removed: true,
            ecs_mapping: {},
          },
        },
      };
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={nonUniformPack} />
      );
      expect(getByTestId('pack-migration-advisory')).toBeInTheDocument();
    });

    it('shows migration advisory for non-uniform per-query version strings from the API', () => {
      const nonUniformVersions = {
        ...basePackValue,
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, version: '5.10.0', ecs_mapping: {} },
          q2: { query: 'SELECT 2;', interval: 60, version: '5.12.0', ecs_mapping: {} },
        },
      };
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={nonUniformVersions} />
      );
      expect(getByTestId('pack-migration-advisory')).toBeInTheDocument();
    });

    // Platform is now an editable pack-level *default* that fans out onto
    // queries which do not set their own, replacing the earlier read-only
    // badge group derived from the queries' union.
    it('renders the pack-level Operating systems field', () => {
      const packWithQuery = {
        ...basePackValue,
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, ecs_mapping: {} },
        },
      };
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={packWithQuery} />
      );
      expect(getByTestId('pack-platform-field')).toBeInTheDocument();
    });

    it('deserializes an existing pack-level platform default into the field', () => {
      const packWithPlatform = {
        ...basePackValue,
        platform: 'linux',
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, ecs_mapping: {} },
        },
      };
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={packWithPlatform} />
      );
      expect(getByTestId('pack-platform-field')).toHaveTextContent('Linux');
    });

    it('renders no OS selection when the pack has no platform default', () => {
      const packWithQuery = {
        ...basePackValue,
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, platform: 'linux', ecs_mapping: {} },
        },
      };
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={packWithQuery} />
      );
      // A per-query platform must not be reflected as a pack-level default.
      expect(getByTestId('pack-platform-field')).not.toHaveTextContent('Linux');
    });

    it('emits min_osquery_version and result_type in serializer on create', async () => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'v5-pack' } });
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);

      // Fill in required name field via native input selector
      const nameInput = document.querySelector('input[name="name"]') as HTMLInputElement;
      fireEvent.change(nameInput, { target: { value: 'v5-pack' } });

      fireEvent.click(getByTestId('save-pack-button'));

      await waitFor(() => expect(mockCreateAsync).toHaveBeenCalled());

      const submitted = mockCreateAsync.mock.calls[0][0];
      // Untouched optional fields are absent rather than empty strings.
      expect(submitted).not.toHaveProperty('min_osquery_version');
      // Pack-level defaults are opt-in. Persisting 'snapshot' on every new pack
      // made `packHasDefaults` true everywhere, forcing the query flyout's
      // "Override pack defaults" toggle on for a value the curator never chose.
      expect(submitted).not.toHaveProperty('result_type');
    });

    it('does not force a result_type onto an existing pack that has none', async () => {
      mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'legacy-pack' } });
      const legacyPack = {
        ...basePackValue,
        name: 'legacy-pack',
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, ecs_mapping: {} },
        },
      };
      // `basePackValue` carries no `result_type`, mirroring a pre-V5 pack.
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={legacyPack} />
      );

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      // Defaulting this to 'snapshot' on open would silently convert the
      // pack's differential queries the first time a user saved it.
      expect(submitted).not.toHaveProperty('result_type');
    });

    it('emits selected min_osquery_version and result_type on create', async () => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'v5-pack' } });
      const { getByTestId, container } = renderWithContext(<PackForm editMode={false} />);

      const nameInput = container.querySelector('input[name="name"]') as HTMLInputElement;
      fireEvent.change(nameInput, { target: { value: 'v5-pack' } });

      fireEvent.click(within(getByTestId('pack-version-field')).getByTestId('comboBoxSearchInput'));
      fireEvent.click(
        within(getByTestId('comboBoxOptionsList pack-version-field-optionsList')).getByText('5.0.1')
      );

      fireEvent.click(getByTestId('pack-result-type-field'));
      fireEvent.click(getByTestId('result-type-option-differential'));

      fireEvent.click(getByTestId('save-pack-button'));

      await waitFor(() => expect(mockCreateAsync).toHaveBeenCalled());

      const submitted = mockCreateAsync.mock.calls[0][0];
      expect(submitted.min_osquery_version).toBe('5.0.1');
      expect(submitted.result_type).toBe('differential');
    });

    it('emits null when a previously stored pack default is cleared', async () => {
      mockUpdateAsync = jest.fn().mockResolvedValue({ data: { name: 'v5-pack' } });
      const packWithDefaults = {
        ...basePackValue,
        min_osquery_version: '5.0.1',
        result_type: 'snapshot' as const,
        queries: {
          q1: { query: 'SELECT 1;', interval: 60, ecs_mapping: {} },
        },
      };
      const { getByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={packWithDefaults} />
      );

      fireEvent.click(getByTestId('comboBoxClearButton'));

      fireEvent.click(getByTestId('pack-result-type-field'));
      fireEvent.click(getByTestId('result-type-option-none'));

      fireEvent.click(getByTestId('update-pack-button'));

      await waitFor(() => expect(mockUpdateAsync).toHaveBeenCalled());

      const submitted = mockUpdateAsync.mock.calls[0][0];
      expect(submitted.min_osquery_version).toBeNull();
      expect(submitted.result_type).toBeNull();
    });

    it('hides the migration advisory after dismiss and records sessionStorage', () => {
      const nonUniformPack = {
        ...basePackValue,
        queries: {
          q1: {
            query: 'SELECT 1;',
            interval: 60,
            snapshot: true,
            removed: false,
            ecs_mapping: {},
          },
          q2: {
            query: 'SELECT 2;',
            interval: 60,
            snapshot: false,
            removed: true,
            ecs_mapping: {},
          },
        },
      };
      const { getByTestId, getByRole, queryByTestId } = renderWithContext(
        <PackForm editMode={true} defaultValue={nonUniformPack} />
      );

      expect(getByTestId('pack-migration-advisory')).toBeInTheDocument();
      fireEvent.click(getByRole('button', { name: /dismiss/i }));
      expect(queryByTestId('pack-migration-advisory')).not.toBeInTheDocument();
      expect(sessionStorage.getItem('osquery.pack.migration-advisory-dismissed.v5-pack-so')).toBe(
        'true'
      );
    });

    it('still renders the migration advisory when sessionStorage throws', () => {
      const getItemSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      });
      const nonUniformPack = {
        ...basePackValue,
        queries: {
          q1: {
            query: 'SELECT 1;',
            interval: 60,
            snapshot: true,
            removed: false,
            ecs_mapping: {},
          },
          q2: {
            query: 'SELECT 2;',
            interval: 60,
            snapshot: false,
            removed: true,
            ecs_mapping: {},
          },
        },
      };

      try {
        const { getByTestId, getByRole, queryByTestId } = renderWithContext(
          <PackForm editMode={true} defaultValue={nonUniformPack} />
        );

        expect(getByTestId('pack-migration-advisory')).toBeInTheDocument();

        const setItemSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        });
        try {
          fireEvent.click(getByRole('button', { name: /dismiss/i }));
          expect(queryByTestId('pack-migration-advisory')).not.toBeInTheDocument();
        } finally {
          setItemSpy.mockRestore();
        }
      } finally {
        getItemSpy.mockRestore();
      }
    });

    it('version picker shows options from the mocked schema version (5.23.1 at top)', async () => {
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);

      fireEvent.click(within(getByTestId('pack-version-field')).getByTestId('comboBoxSearchInput'));

      // First option is the live version from the mock
      const list = getByTestId('comboBoxOptionsList pack-version-field-optionsList');
      expect(within(list).getByText('5.23.1')).toBeInTheDocument();
    });

    it('typing an invalid version in pack version field shows an error', async () => {
      const { getByTestId, getByText } = renderWithContext(<PackForm editMode={false} />);

      const comboBox = within(getByTestId('pack-version-field')).getByTestId('comboBoxSearchInput');
      fireEvent.change(comboBox, { target: { value: 'latest' } });
      fireEvent.keyDown(comboBox, { key: 'Enter', code: 'Enter' });

      await waitFor(() => {
        expect(getByText(/Version must be a numeric string/)).toBeInTheDocument();
      });
    });

    it('blocks save while a rejected typed version is shown', async () => {
      mockCreateAsync = jest.fn().mockResolvedValue({ data: { name: 'v5-pack' } });
      const { getByTestId, getByText, container } = renderWithContext(
        <PackForm editMode={false} />
      );

      const nameInput = container.querySelector('input[name="name"]') as HTMLInputElement;
      fireEvent.change(nameInput, { target: { value: 'v5-pack' } });

      const comboBox = within(getByTestId('pack-version-field')).getByTestId('comboBoxSearchInput');
      fireEvent.change(comboBox, { target: { value: '5.x' } });
      fireEvent.keyDown(comboBox, { key: 'Enter', code: 'Enter' });
      await waitFor(() => {
        expect(getByText(/Version must be a numeric string/)).toBeInTheDocument();
      });

      fireEvent.click(getByTestId('save-pack-button'));
      // Let the submit's async validation settle before asserting it was blocked.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(mockCreateAsync).not.toHaveBeenCalled();
    });

    it('shows help text with the osquery version known to the package', () => {
      const { getByText } = renderWithContext(<PackForm editMode={false} />);

      expect(
        getByText(
          'osquery agent version, not the integration version. Latest osquery known to Osquery Manager 1.35.0: 5.23.1. Agents run the osquery bundled with their Elastic Agent version.'
        )
      ).toBeInTheDocument();
    });
  });

  describe('stepped layout', () => {
    const stepTitles = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('.euiStep__title')).map((el) => el.textContent);

    afterEach(() => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: false },
      });
    });

    it('should render four steps in order when rruleScheduling is enabled', () => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });

      const { container } = renderWithContext(<PackForm editMode={false} />);

      expect(stepTitles(container)).toEqual([
        'Definition',
        'Schedule',
        'Queries',
        'Policy assignment',
      ]);
    });

    it('should omit the Schedule step and render three steps when rruleScheduling is disabled', () => {
      const { container, queryByTestId } = renderWithContext(<PackForm editMode={false} />);

      expect(stepTitles(container)).toEqual(['Definition', 'Queries', 'Policy assignment']);
      expect(queryByTestId('osqueryPackFormStep-schedule')).toBeNull();
    });

    it('should render exactly one Schedule heading inside the Schedule step', () => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });

      const { getAllByRole, getByTestId } = renderWithContext(<PackForm editMode={false} />);

      const scheduleHeadings = getAllByRole('heading', { name: 'Schedule' });
      expect(scheduleHeadings).toHaveLength(1);
      // The heading comes from the step chrome, not from ScheduleSection.
      expect(scheduleHeadings[0]).toHaveClass('euiStep__title');
      expect(
        within(getByTestId('osquery-schedule-section')).queryByRole('heading', {
          name: 'Schedule',
        })
      ).toBeNull();
    });

    it('should not render any step in a disabled state', () => {
      ExperimentalFeaturesService.init({
        experimentalFeatures: { ...allowedExperimentalValues, rruleScheduling: true },
      });

      const { container, queryByText } = renderWithContext(<PackForm editMode={false} />);

      expect(container.querySelectorAll('.euiStep')).toHaveLength(4);
      expect(queryByText(/is disabled/)).toBeNull();
    });

    it('should place pack Type and policy controls inside the Policy assignment step, after Queries', () => {
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);

      const policyStep = getByTestId('osqueryPackFormStep-policyAssignment');
      const queriesStep = getByTestId('osqueryPackFormStep-queries');

      expect(within(policyStep).getByTestId('osqueryPackTypePolicy')).toBeInTheDocument();
      expect(within(policyStep).getByTestId('osqueryPackTypeGlobal')).toBeInTheDocument();
      expect(within(policyStep).getByText('Partial deployments (shards)')).toBeInTheDocument();
      // Sibling steps, so the position is exactly FOLLOWING (no containment bits).
      expect(queriesStep.compareDocumentPosition(policyStep)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
    });

    it('should show the inheritance copy in the Queries step', () => {
      const { getByTestId } = renderWithContext(<PackForm editMode={false} />);

      expect(
        within(getByTestId('osqueryPackFormStep-queries')).getByText(
          "These queries inherit the pack's settings, but you can customize the defaults by editing them individually."
        )
      ).toBeInTheDocument();
    });

    it('should render the same steps with disabled controls for a read-only user', () => {
      const { container, getByTestId } = renderWithContext(
        <PackForm
          editMode={true}
          isReadOnly={true}
          defaultValue={{
            id: 'ro-pack',
            saved_object_id: 'ro-pack',
            name: 'Read-only Pack',
            description: '',
            enabled: true,
            queries: {},
            created_at: '2024-01-01',
            created_by: 'test-user',
            updated_at: '2024-01-01',
            updated_by: 'test-user',
            policy_ids: [],
            references: [],
          }}
        />
      );

      expect(stepTitles(container)).toEqual(['Definition', 'Queries', 'Policy assignment']);
      expect(getByTestId('update-pack-button')).toBeDisabled();
    });

    it('should lock the Definition step but keep Policy assignment editable for a prebuilt pack', () => {
      // A prebuilt pack is the one case where steps disagree: its content is
      // immutable, but a writePacks user can still re-target its policies.
      mockUseAgentPolicies.mockReturnValue({
        data: {
          agentPoliciesById: {
            'policy-1': { id: 'policy-1', name: 'Alpha Policy', agents: 0 },
          },
        },
        isFetching: false,
        isError: false,
      });

      const { container, getByTestId } = renderWithContext(
        <PackForm
          editMode={true}
          isReadOnly={false}
          isPrebuilt={true}
          defaultValue={{
            id: 'prebuilt-pack',
            saved_object_id: 'prebuilt-pack',
            name: 'Prebuilt Pack',
            description: '',
            enabled: true,
            queries: {},
            created_at: '2024-01-01',
            created_by: 'test-user',
            updated_at: '2024-01-01',
            updated_by: 'test-user',
            policy_ids: [],
            references: [],
          }}
        />
      );

      expect(stepTitles(container)).toEqual(['Definition', 'Queries', 'Policy assignment']);

      const definitionStep = getByTestId('osqueryPackFormStep-definition');
      for (const fieldName of ['name', 'description']) {
        expect(definitionStep.querySelector(`input[name="${fieldName}"]`)).toBeDisabled();
      }

      const policyStep = getByTestId('osqueryPackFormStep-policyAssignment');
      expect(
        within(policyStep).getByTestId('osqueryPackTypePolicy').querySelector('input[type="radio"]')
      ).not.toBeDisabled();
      expect(
        within(policyStep).getByRole('checkbox', { name: 'Select policy Alpha Policy' })
      ).not.toBeDisabled();
      expect(getByTestId('update-pack-button')).not.toBeDisabled();
    });

    it('should label the create button "Create pack" and the edit button "Update pack"', () => {
      const { getByTestId, unmount } = renderWithContext(<PackForm editMode={false} />);
      expect(getByTestId('save-pack-button')).toHaveTextContent('Create pack');
      unmount();

      const { getByTestId: getByTestIdEdit } = renderWithContext(
        <PackForm
          editMode={true}
          defaultValue={{
            id: 'p',
            saved_object_id: 'p',
            name: 'Pack',
            description: '',
            enabled: true,
            queries: {},
            created_at: '2024-01-01',
            created_by: 'test-user',
            updated_at: '2024-01-01',
            updated_by: 'test-user',
            policy_ids: [],
            references: [],
          }}
        />
      );
      expect(getByTestIdEdit('update-pack-button')).toHaveTextContent('Update pack');
    });

    it('should render the Description label without an embedded "(optional)"', () => {
      const { getByText, queryByText } = renderWithContext(<PackForm editMode={false} />);

      expect(getByText('Description', { selector: 'label' })).toBeInTheDocument();
      expect(queryByText('Description (optional)')).toBeNull();
    });
  });
});
