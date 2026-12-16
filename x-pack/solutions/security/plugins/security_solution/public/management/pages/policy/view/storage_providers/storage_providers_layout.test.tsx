/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cloneDeep } from 'lodash';
import { packagePolicyRouteService } from '@kbn/fleet-plugin/common';
import { FleetPackagePolicyGenerator } from '../../../../../../common/endpoint/data_generators/fleet_package_policy_generator';
import {
  getExportProviders,
  setExportProviders,
} from '../../../../../../common/endpoint/models/export_providers';
import { MAX_EXPORT_PROVIDERS_PER_POLICY } from '../../../../../../common/endpoint/service/response_actions/export_providers';
import { EXPORT_PROVIDER_KEY_STATUS_ROUTE } from '../../../../../../common/endpoint/constants';
import type {
  ExportProvider,
  ExportProviderKeyStatusItem,
  ExportProviderKeyUnusableReason,
  PolicyConfig,
  PolicyData,
} from '../../../../../../common/endpoint/types';
import { resolvePathVariables } from '../../../../../common/utils/resolve_path_variables';
import type { AppContextTestRender } from '../../../../../common/mock/endpoint';
import { createAppRootMockRenderer } from '../../../../../common/mock/endpoint';
import { useUserPrivileges as _useUserPrivileges } from '../../../../../common/components/user_privileges';
import { getUserPrivilegesMockDefaultValue } from '../../../../../common/components/user_privileges/__mocks__';
import { getEndpointPrivilegesInitialStateMock } from '../../../../../common/components/user_privileges/endpoint/mocks';
import {
  exportProviderKeyStatusHttpMock,
  fleetPutEndpointPackagePolicyHttpMock,
  setExportProviderKeyHttpMock,
} from '../../../../mocks';
import { getDeferred } from '../../../../mocks/utils';
import { getPoliciesPath, getPolicyStorageProvidersPath } from '../../../../common/routing';
import { usePolicyDetailsSelector } from '../policy_hooks';
import { policyDetails } from '../../store/policy_details/selectors';
import { StorageProvidersLayout } from './storage_providers_layout';

jest.mock('../../../../../common/components/user_privileges');

const useUserPrivilegesMock = _useUserPrivileges as jest.Mock;

const createProvider = (id: string, overrides: Partial<ExportProvider> = {}): ExportProvider => ({
  id,
  type: 'azure_blob',
  account_name: 'acct1',
  container: 'dumps',
  ...overrides,
});

/** Matches `AZURE_STORAGE_ACCOUNT_KEY_PATTERN`: 86 base64 characters followed by `==` */
const VALID_ACCOUNT_KEY = `${'a'.repeat(86)}==`;

const createPolicy = (
  id: string,
  providers: readonly ExportProvider[] = [],
  // Fleet's saved object version; an update sent with an older one fails with a 409
  version: string = 'WzEsMV0='
): PolicyData => {
  const packagePolicy = new FleetPackagePolicyGenerator('seed').generateEndpointPackagePolicy({
    id,
    version,
    // No agent policies: nothing to fetch besides the package policy
    policy_ids: [],
  });
  packagePolicy.inputs[0].config.policy.value = setExportProviders(
    packagePolicy.inputs[0].config.policy.value,
    providers
  );
  return packagePolicy;
};

const createConflictError = () =>
  Object.assign(new Error('Conflict'), {
    response: { status: 409 },
    body: {
      statusCode: 409,
      error: 'Conflict',
      message: 'Saved object [ingest-package-policies/policy-a] conflict',
    },
  });

const KEY_UNUSABLE_MESSAGES: Readonly<Record<ExportProviderKeyUnusableReason, string>> = {
  other_policy:
    'This key was saved for another Elastic Defend policy, for example the one this agent policy was copied from. Exports to this provider fail until you replace the key.',
  key_not_found:
    'The saved key no longer exists, for example after a Fleet package rollback. Exports to this provider fail until you replace the key.',
  other_destination:
    'This key was saved for a different storage account, container or service URL. Exports to this provider fail until you replace the key.',
  encryption_unavailable:
    "Kibana can't use saved keys because encryption for saved objects isn't set up. Exports to this provider fail until it is.",
};

/** The status item the server returns for a provider whose key can't be used for `reason` */
const createUnusableKeyStatus = (
  providerId: string,
  reason: ExportProviderKeyUnusableReason
): ExportProviderKeyStatusItem => ({
  provider_id: providerId,
  status: 'unusable',
  reason,
  ...(reason === 'other_destination' ? { destination_field: 'container' as const } : {}),
});

const POLICY_CONFLICT_MESSAGE = "This policy was changed elsewhere, so your change wasn't saved.";
const PROVIDER_CHANGED_MESSAGE =
  "This storage provider was changed elsewhere, so your change wasn't saved. The form now shows the latest version. Make your change again.";

/** Renders the layout with the policy from the store, like the policy details page does */
const StoreBackedLayout = () => {
  const policy = usePolicyDetailsSelector(policyDetails);
  return policy ? <StorageProvidersLayout policy={policy} /> : null;
};

describe('When rendering the StorageProvidersLayout', () => {
  let mockedContext: AppContextTestRender;
  let apiMocks: ReturnType<typeof fleetPutEndpointPackagePolicyHttpMock>;
  let keyApiMocks: ReturnType<typeof setExportProviderKeyHttpMock>;
  let keyStatusApiMocks: ReturnType<typeof exportProviderKeyStatusHttpMock>;
  let policy: PolicyData;
  let renderResult: ReturnType<AppContextTestRender['render']>;
  /** Package policies returned by the Fleet GET API, by id */
  let serverPolicies: Map<string, PolicyData>;

  const setStorePolicy = (policyItem: PolicyData) => {
    act(() => {
      mockedContext.store.dispatch({
        type: 'serverReturnedPolicyDetailsData',
        payload: { policyItem },
      });
    });
  };

  /** Opens the storage providers URL of a policy with `providers`; the store loads it from the API */
  const render = async (providers: readonly ExportProvider[] = [], version?: string) => {
    policy = createPolicy('policy-a', providers, version);
    serverPolicies.set(policy.id, policy);
    mockedContext.history.push(getPolicyStorageProvidersPath(policy.id));
    renderResult = mockedContext.render(<StoreBackedLayout />);
    await renderResult.findByTestId('storageProvidersLayout');
    return renderResult;
  };

  /** The policy config of the one update request sent so far */
  const getSentPolicyConfig = (): PolicyConfig => {
    const { calls } = apiMocks.responseProvider.updateEndpointPolicy.mock;
    expect(calls).toHaveLength(1);
    const [{ path, body }] = calls[0];
    expect(path).toBe(packagePolicyRouteService.getUpdatePath(policy.id));
    return JSON.parse(body as string).inputs[0].config.policy.value;
  };

  /** The providers of the update request, after checking windows, mac and linux got the same list */
  const getSentProviders = (): readonly ExportProvider[] | undefined => {
    const { windows, mac, linux } = getSentPolicyConfig();
    const windowsProviders = windows.response_actions?.export_providers;
    expect(mac.response_actions?.export_providers).toEqual(windowsProviders);
    expect(linux.response_actions?.export_providers).toEqual(windowsProviders);
    return windowsProviders;
  };

  const waitForUpdateRequest = () =>
    waitFor(() => {
      expect(apiMocks.responseProvider.updateEndpointPolicy).toHaveBeenCalled();
    });

  const waitForKeyRequest = () =>
    waitFor(() => {
      expect(keyApiMocks.responseProvider.setExportProviderKey).toHaveBeenCalled();
    });

  /** Overrides the key status route mock to respond with `items` */
  const mockKeyStatusResponse = (items: ExportProviderKeyStatusItem[]) => {
    keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mockImplementation(() => ({
      items,
    }));
  };

  /** Waits until the key status route was requested at least `minCalls` times and settled */
  const waitForKeyStatusRequests = async (minCalls: number = 1) => {
    await waitFor(() => {
      expect(
        keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mock.calls.length
      ).toBeGreaterThanOrEqual(minCalls);
    });
    await keyStatusApiMocks.waitForApi();
  };

  /** The path and body of the one key-route request sent so far */
  const getSentKeyRequest = (): {
    packagePolicyId: string;
    providerId: string;
    packagePolicyVersion: string;
    accountKey: string;
  } => {
    const { calls } = keyApiMocks.responseProvider.setExportProviderKey.mock;
    expect(calls).toHaveLength(1);
    const [{ path, body }] = calls[0];
    const {
      account_key: accountKey,
      package_policy_version: packagePolicyVersion,
    }: { account_key: string; package_policy_version: string } = JSON.parse(body as string);
    // EXPORT_PROVIDER_KEY_ROUTE = `.../policy/{package_policy_id}/export_providers/{provider_id}/key`
    const [, packagePolicyId = '', providerId = ''] =
      path.match(/\/policy\/([^/]+)\/export_providers\/([^/]+)\/key$/) ?? [];
    return { packagePolicyId, providerId, packagePolicyVersion, accountKey };
  };

  /** Overrides the Fleet PUT mock to respond with `providers` and the given policy `version` */
  const mockPolicyUpdateResponse = (providers: readonly ExportProvider[], version: string) => {
    apiMocks.responseProvider.updateEndpointPolicy.mockImplementation(() => ({
      item: createPolicy(policy.id, providers, version),
    }));
  };

  /** Overrides the key route mock to respond with `providers` (one holding the new reference) */
  const mockKeyRouteResponse = (providers: readonly ExportProvider[], version?: string) => {
    keyApiMocks.responseProvider.setExportProviderKey.mockImplementation(() => ({
      item: createPolicy(policy.id, providers, version),
    }));
  };

  /** Replaces a field's value, then leaves the field */
  const setFieldValue = async (testSubj: string, value: string) => {
    const input = renderResult.getByTestId(testSubj);
    await userEvent.clear(input);
    if (value) {
      await userEvent.type(input, value);
    }
    await userEvent.tab();
  };

  const openAdvancedSettings = async () => {
    await userEvent.click(
      within(renderResult.getByTestId('storageProviderFlyout-advancedSettings')).getByRole(
        'button',
        { name: 'Advanced settings' }
      )
    );
  };

  const fillAddFlyout = async (
    { id, account_name: accountName, container }: ExportProvider,
    accountKey: string = VALID_ACCOUNT_KEY
  ) => {
    await userEvent.click(renderResult.getByTestId('storageProvidersAddButton'));
    await renderResult.findByTestId('storageProviderFlyout');
    await setFieldValue('storageProviderFlyout-nameInput', id);
    await setFieldValue('storageProviderFlyout-accountNameInput', accountName);
    await setFieldValue('storageProviderFlyout-containerInput', container);
    if (accountKey) {
      await setFieldValue('storageProviderFlyout-accountKeyInput', accountKey);
    }
  };

  const clickRowAction = async (providerId: string, actionTestSubj: string) => {
    await userEvent.click(
      within(renderResult.getByTestId(`storageProvidersTableRow-${providerId}`)).getByTestId(
        actionTestSubj
      )
    );
  };

  beforeEach(() => {
    mockedContext = createAppRootMockRenderer();
    apiMocks = fleetPutEndpointPackagePolicyHttpMock(mockedContext.coreStart.http);
    keyApiMocks = setExportProviderKeyHttpMock(mockedContext.coreStart.http);
    serverPolicies = new Map();
    // Called as `http.get(path, options)`; the mock's type only lists the options-object overload
    mockedContext.coreStart.http.get.mockImplementation((path: unknown) => {
      const serverPolicy = [...serverPolicies.values()].find(
        ({ id }) => path === packagePolicyRouteService.getInfoPath(id)
      );
      // A copy: the policy details middleware edits the loaded policy
      return serverPolicy
        ? Promise.resolve({ item: cloneDeep(serverPolicy) })
        : Promise.reject(new Error(`API not mocked: ${String(path)}`));
    });
    // Registered after the GET mock above, which it falls back to for other routes
    keyStatusApiMocks = exportProviderKeyStatusHttpMock(mockedContext.coreStart.http);
    // Like the server for a key saved through this policy: every reference of the store's policy
    // is usable
    keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mockImplementation(() => {
      const { policyItem } = mockedContext.store.getState().management.policyDetails;
      return {
        items: (policyItem ? getExportProviders(policyItem.inputs[0].config.policy.value) : [])
          .filter(({ credentials }) => credentials !== undefined)
          .map(({ id }) => ({ provider_id: id, status: 'stored' as const })),
      };
    });
  });

  afterEach(() => {
    useUserPrivilegesMock.mockImplementation(getUserPrivilegesMockDefaultValue);
  });

  describe('and the user can write policies', () => {
    it('should show an empty state with the add button when the policy has no providers', async () => {
      await render();

      const emptyState = renderResult.getByTestId('storageProvidersEmptyState');
      expect(emptyState).toHaveTextContent('No storage providers');
      expect(emptyState).toHaveTextContent(
        'Storage providers apply to Windows, macOS, and Linux hosts using this policy.'
      );
      expect(within(emptyState).getByTestId('storageProvidersAddButton')).toBeEnabled();
      expect(renderResult.queryByTestId('storageProvidersTable')).not.toBeInTheDocument();
    });

    it('should list the providers with their type, account, container and service URL', async () => {
      await render([
        createProvider('azure-1'),
        createProvider('azure-2', {
          account_name: 'acct2',
          container: 'files',
          service_url: 'https://acct2.blob.core.windows.net',
        }),
      ]);

      expect(renderResult.getByTestId('storageProvidersDescription')).toHaveTextContent(
        'Response actions can upload the files they collect to your own storage instead of Fleet.'
      );

      const firstRow = renderResult.getByTestId('storageProvidersTableRow-azure-1');
      for (const text of ['azure-1', 'Azure Blob Storage', 'acct1', 'dumps', 'Default']) {
        expect(firstRow).toHaveTextContent(text);
      }

      const secondRow = renderResult.getByTestId('storageProvidersTableRow-azure-2');
      for (const text of ['azure-2', 'acct2', 'files', 'https://acct2.blob.core.windows.net']) {
        expect(secondRow).toHaveTextContent(text);
      }
      expect(secondRow).not.toHaveTextContent('Default');

      for (const row of [firstRow, secondRow]) {
        expect(within(row).getByTestId('storageProvidersEditAction')).toBeInTheDocument();
        expect(within(row).getByTestId('storageProvidersDeleteAction')).toBeInTheDocument();
      }
      expect(renderResult.getByTestId('storageProvidersAddButton')).toBeEnabled();
    });

    it('should add a provider to windows, mac and linux in one policy update', async () => {
      const existing = createProvider('azure-1');
      const added = createProvider('azure-2', { account_name: 'acct2', container: 'files' });
      await render([existing]);

      await fillAddFlyout(added);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();

      const sentProviders = getSentProviders();
      expect(sentProviders).toEqual([existing, added]);
      // An empty service URL field is left out, not sent as ''
      expect(sentProviders?.[1]).not.toHaveProperty('service_url');

      await waitFor(() => {
        expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      });
      expect(mockedContext.coreStart.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Added storage provider azure-2' })
      );
      expect(renderResult.getByTestId('storageProvidersTableRow-azure-2')).toBeInTheDocument();
    });

    it('should add the first provider from the empty state with a service URL', async () => {
      const added = createProvider('azure-1', {
        service_url: 'https://acct1.blob.core.windows.net',
      });
      await render();

      await fillAddFlyout(added);
      await openAdvancedSettings();
      await setFieldValue(
        'storageProviderFlyout-serviceUrlInput',
        'https://acct1.blob.core.windows.net'
      );
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();

      expect(getSentProviders()).toEqual([added]);
      // The key is set separately, once the provider is saved; drain it so it doesn't settle later
      await waitForKeyRequest();
    });

    it('should save the key with the provider new id and the version the policy update returned, store the key route item, and never send the plaintext key to Fleet', async () => {
      const existing = createProvider('azure-1');
      const added = createProvider('azure-2', { account_name: 'acct2', container: 'files' });
      await render([existing], 'policy-version-1');
      mockPolicyUpdateResponse([existing, added], 'policy-version-2');
      const savedWithKey = {
        ...added,
        credentials: { type: 'account_key' as const, key_id: 'key-2' },
      };
      mockKeyRouteResponse([existing, savedWithKey]);

      await fillAddFlyout(added);
      expect(renderResult.getByTestId('storageProviderFlyout-credentialTypeSelect')).toHaveValue(
        'account_key'
      );
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        "Stored encrypted in Kibana. You can't view it again."
      );

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();
      await waitForKeyRequest();

      // Step 1 (the policy update) runs before step 2 (the key route)
      const updateOrder =
        apiMocks.responseProvider.updateEndpointPolicy.mock.invocationCallOrder[0];
      const keyOrder =
        keyApiMocks.responseProvider.setExportProviderKey.mock.invocationCallOrder[0];
      expect(updateOrder).toBeLessThan(keyOrder);

      // The plaintext key is never sent to Fleet
      expect(JSON.stringify(getSentProviders())).not.toContain(VALID_ACCOUNT_KEY);

      // Step 2 uses the provider's new id and the version step 1 returned, not the opened one
      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-2',
        packagePolicyVersion: 'policy-version-2',
        accountKey: VALID_ACCOUNT_KEY,
      });

      // The store ends up with the key route's item (the final reference), never the plaintext key
      await waitFor(() => {
        const { policyItem } = mockedContext.store.getState().management.policyDetails;
        expect(policyItem && getExportProviders(policyItem.inputs[0].config.policy.value)).toEqual([
          existing,
          savedWithKey,
        ]);
      });
      const { policyItem } = mockedContext.store.getState().management.policyDetails;
      expect(JSON.stringify(policyItem)).not.toContain(VALID_ACCOUNT_KEY);
    });

    it('should edit a provider: a new container requires the key again, saved after the Fleet update with its returned version', async () => {
      const first = createProvider('azure-1');
      const second = createProvider('azure-2', {
        container: 'files',
        credentials: { type: 'account_key', key_id: 'key-2' },
      });
      await render([first, second], 'policy-version-20');

      await clickRowAction('azure-2', 'storageProvidersEditAction');
      expect(await renderResult.findByTestId('storageProviderFlyout-nameInput')).toHaveValue(
        'azure-2'
      );
      expect(renderResult.getByTestId('storageProviderFlyout-typeSelect')).toBeDisabled();
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        'Used in the response console as --export <name>.'
      );
      const saveButton = renderResult.getByTestId('storageProviderFlyout-saveButton');
      // Nothing changed yet
      expect(saveButton).toBeDisabled();

      await setFieldValue('storageProviderFlyout-containerInput', 'newfiles');

      // The key is bound to the old destination: the stored-key text and Replace key are gone
      expect(renderResult.queryByTestId('storageProviderFlyout-storedKey')).not.toBeInTheDocument();
      expect(
        renderResult.queryByTestId('storageProviderFlyout-replaceKeyButton')
      ).not.toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        'A new destination needs the key entered again.'
      );
      expect(saveButton).toBeDisabled();

      // The request still carries the old reference; the server drops it
      const droppedProvider = createProvider('azure-2', { container: 'newfiles' });
      mockPolicyUpdateResponse([first, droppedProvider], 'policy-version-21');
      mockKeyRouteResponse([
        first,
        { ...droppedProvider, credentials: { type: 'account_key', key_id: 'key-3' } },
      ]);

      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      expect(saveButton).toBeEnabled();

      await userEvent.click(saveButton);
      await waitForUpdateRequest();
      await waitForKeyRequest();

      expect(getSentProviders()).toEqual([first, { ...second, container: 'newfiles' }]);
      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-2',
        packagePolicyVersion: 'policy-version-21',
        accountKey: VALID_ACCOUNT_KEY,
      });
      await waitFor(() => {
        expect(mockedContext.coreStart.notifications.toasts.addSuccess).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'Updated storage provider azure-2' })
        );
      });
    });

    it('should require the key again when the service URL changes, and save the Fleet update before the key', async () => {
      const existing = createProvider('azure-1', {
        service_url: 'https://acct1.blob.core.windows.net',
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      await render([existing], 'policy-version-30');

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      const saveButton = await renderResult.findByTestId('storageProviderFlyout-saveButton');
      // A saved URL opens the advanced settings
      await setFieldValue(
        'storageProviderFlyout-serviceUrlInput',
        'https://acct1.blob.core.usgovcloudapi.net'
      );

      expect(renderResult.queryByTestId('storageProviderFlyout-storedKey')).not.toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        'A new destination needs the key entered again.'
      );
      expect(saveButton).toBeDisabled();

      const droppedProvider = createProvider('azure-1', {
        service_url: 'https://acct1.blob.core.usgovcloudapi.net',
      });
      mockPolicyUpdateResponse([droppedProvider], 'policy-version-31');
      mockKeyRouteResponse([
        { ...droppedProvider, credentials: { type: 'account_key', key_id: 'key-2' } },
      ]);

      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(saveButton);
      await waitForUpdateRequest();
      await waitForKeyRequest();

      expect(getSentProviders()).toEqual([
        { ...existing, service_url: 'https://acct1.blob.core.usgovcloudapi.net' },
      ]);
      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-1',
        packagePolicyVersion: 'policy-version-31',
        accountKey: VALID_ACCOUNT_KEY,
      });
    });

    it('should restore the stored key and disable Save when the container is changed back', async () => {
      await render([
        createProvider('azure-1', { credentials: { type: 'account_key', key_id: 'key-1' } }),
      ]);

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      const saveButton = await renderResult.findByTestId('storageProviderFlyout-saveButton');

      await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
      expect(renderResult.queryByTestId('storageProviderFlyout-storedKey')).not.toBeInTheDocument();

      await setFieldValue('storageProviderFlyout-containerInput', 'dumps');

      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toBeInTheDocument();
      expect(
        renderResult.getByTestId('storageProviderFlyout-replaceKeyButton')
      ).toBeInTheDocument();
      expect(saveButton).toBeDisabled();
    });

    it('should rename a provider in place, in one update', async () => {
      const first = createProvider('azure-1');
      const second = createProvider('azure-2', {
        container: 'files',
        credentials: { type: 'account_key', key_id: 'key-2' },
      });
      const third = createProvider('azure-3');
      await render([first, second, third]);

      await clickRowAction('azure-2', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-nameInput', 'azure-files');
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();

      // Same position in windows, mac and linux; the old name is gone; the key reference is kept
      expect(getSentProviders()).toEqual([first, { ...second, id: 'azure-files' }, third]);
      expect(mockedContext.coreStart.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Updated storage provider azure-files' })
      );
      expect(
        await renderResult.findByTestId('storageProvidersTableRow-azure-files')
      ).toBeInTheDocument();
      expect(
        renderResult.queryByTestId('storageProvidersTableRow-azure-2')
      ).not.toBeInTheDocument();
      expect(keyApiMocks.responseProvider.setExportProviderKey).not.toHaveBeenCalled();
    });

    it("should not allow renaming a provider to another provider's name", async () => {
      await render([createProvider('azure-1'), createProvider('azure-2')]);

      await clickRowAction('azure-2', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-nameInput', 'azure-1');

      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        'This policy already has a storage provider with this name.'
      );
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();
    });

    it('should warn about exports to the old name only while the name is changed', async () => {
      await render([createProvider('azure-1')]);
      const warning = "Exports to the old name that haven't reached a host yet will fail.";

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      const flyout = await renderResult.findByTestId('storageProviderFlyout');
      expect(flyout).not.toHaveTextContent(warning);

      await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
      expect(flyout).not.toHaveTextContent(warning);

      await setFieldValue('storageProviderFlyout-nameInput', 'azure-renamed');
      expect(
        renderResult.getByTestId('storageProviderFlyout-nameChangedWarning')
      ).toHaveTextContent(warning);

      await setFieldValue('storageProviderFlyout-nameInput', 'azure-1');
      expect(flyout).not.toHaveTextContent(warning);
    });

    it('should not warn about an old name when adding a provider', async () => {
      await render();

      await fillAddFlyout(createProvider('azure-1'));

      expect(
        renderResult.queryByTestId('storageProviderFlyout-nameChangedWarning')
      ).not.toBeInTheDocument();
      expect(
        renderResult.queryByTestId('storageProviderFlyout-destinationChangedWarning')
      ).not.toBeInTheDocument();
    });

    it('should warn under a destination field that pending exports can fail, only while it is changed', async () => {
      await render([
        createProvider('azure-1', { service_url: 'https://acct1.blob.core.windows.net' }),
      ]);
      const warning =
        "If the destination is now a different storage account or container, exports that haven't uploaded yet will fail and need to be run again.";
      const destinationFields = {
        accountName: ['storageProviderFlyout-accountNameInput', 'acct2', 'acct1'],
        container: ['storageProviderFlyout-containerInput', 'other-dumps', 'dumps'],
        serviceUrl: [
          'storageProviderFlyout-serviceUrlInput',
          '',
          'https://acct1.blob.core.windows.net',
        ],
      } as const;
      type DestinationField = keyof typeof destinationFields;
      /** The warning shows in the help text of `warnedField`'s row only */
      const expectWarningOn = (warnedField?: DestinationField) => {
        for (const field of Object.keys(destinationFields) as DestinationField[]) {
          const fieldWarning = within(
            renderResult.getByTestId(`storageProviderFlyout-${field}Row`)
          ).queryByTestId('storageProviderFlyout-destinationChangedWarning');
          if (field === warnedField) {
            expect(fieldWarning).toHaveTextContent(warning);
          } else {
            expect(fieldWarning).not.toBeInTheDocument();
          }
        }
      };

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      expectWarningOn(undefined);

      // The name isn't part of the destination
      await setFieldValue('storageProviderFlyout-nameInput', 'azure-renamed');
      expectWarningOn(undefined);

      for (const [field, [input, changed, saved]] of Object.entries(destinationFields)) {
        await setFieldValue(input, changed);
        expectWarningOn(field as DestinationField);

        await setFieldValue(input, saved);
        expectWarningOn(undefined);
      }
    });

    it('should require a new key when the account name changes, then save the Fleet update (still carrying the old reference) before the key with its returned version', async () => {
      const existing = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      await render([existing], 'policy-version-10');

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toBeInTheDocument();
      expect(
        renderResult.getByTestId('storageProviderFlyout-replaceKeyButton')
      ).toBeInTheDocument();
      const saveButton = renderResult.getByTestId('storageProviderFlyout-saveButton');

      await setFieldValue('storageProviderFlyout-accountNameInput', 'acct2');

      // The stored-key text and Replace key toggle are gone; the key field and its help text show
      expect(renderResult.queryByTestId('storageProviderFlyout-storedKey')).not.toBeInTheDocument();
      expect(
        renderResult.queryByTestId('storageProviderFlyout-replaceKeyButton')
      ).not.toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        'A new destination needs the key entered again.'
      );
      // The account changed, but no key was entered yet: Save stays disabled
      expect(saveButton).toBeDisabled();

      // The request still carries the old reference; the server drops it (item 1), so the
      // mocked response below comes back without it
      const requestProvider = { ...existing, account_name: 'acct2' };
      const droppedProvider = createProvider('azure-1', { account_name: 'acct2' });
      mockPolicyUpdateResponse([droppedProvider], 'policy-version-11');
      const savedWithKey = {
        ...droppedProvider,
        credentials: { type: 'account_key' as const, key_id: 'key-2' },
      };
      mockKeyRouteResponse([savedWithKey]);

      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      expect(saveButton).toBeEnabled();

      await userEvent.click(saveButton);
      await waitForUpdateRequest();
      await waitForKeyRequest();

      expect(getSentProviders()).toEqual([requestProvider]);
      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-1',
        packagePolicyVersion: 'policy-version-11',
        accountKey: VALID_ACCOUNT_KEY,
      });
    });

    it('should restore the stored key and Replace key toggle, and disable Save, when the account name is changed back', async () => {
      const existing = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      await render([existing]);

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      const saveButton = await renderResult.findByTestId('storageProviderFlyout-saveButton');
      expect(saveButton).toBeDisabled();

      await setFieldValue('storageProviderFlyout-accountNameInput', 'acct2');
      expect(renderResult.queryByTestId('storageProviderFlyout-storedKey')).not.toBeInTheDocument();

      await setFieldValue('storageProviderFlyout-accountNameInput', 'acct1');

      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toHaveTextContent(
        'The saved key is hidden. You can only replace it.'
      );
      expect(
        renderResult.getByTestId('storageProviderFlyout-replaceKeyButton')
      ).toBeInTheDocument();
      expect(
        renderResult.queryByTestId('storageProviderFlyout-accountKeyInput')
      ).not.toBeInTheDocument();
      // Nothing changed: Save is disabled again
      expect(saveButton).toBeDisabled();
    });

    it('should also require a key when the account name is changed on a provider with no stored key reference', async () => {
      await render([createProvider('azure-1')]);

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      const saveButton = await renderResult.findByTestId('storageProviderFlyout-saveButton');
      // No reference: the key field already shows, and an empty key is fine until it changes
      expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
      expect(saveButton).toBeDisabled();

      await setFieldValue('storageProviderFlyout-accountNameInput', 'acct2');

      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        'A new destination needs the key entered again.'
      );
      expect(saveButton).toBeDisabled();

      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      expect(saveButton).toBeEnabled();
    });

    it('should close the flyout without saving when the provider was renamed since it opened', async () => {
      const first = createProvider('azure-1');
      await render([first]);
      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-nameInput', 'azure-edited');

      // An earlier rename of this provider finishes now
      setStorePolicy(createPolicy(policy.id, [{ ...first, id: 'azure-renamed' }]));
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      expect(mockedContext.coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Couldn't save the storage provider",
          text: 'Storage provider azure-1 was removed or renamed elsewhere.',
        })
      );
      expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
      expect(mockedContext.coreStart.notifications.toasts.addSuccess).not.toHaveBeenCalled();
    });

    it('should show the latest version instead of saving an edit over a provider changed since the flyout opened', async () => {
      const first = createProvider('azure-1');
      await render([first]);
      await clickRowAction('azure-1', 'storageProvidersEditAction');
      // Not a destination field: that would also require a new key before Save is enabled
      await setFieldValue('storageProviderFlyout-nameInput', 'azure-edited');

      // An earlier save of this provider (same name, other container) finishes now
      setStorePolicy(createPolicy(policy.id, [{ ...first, container: 'changed-elsewhere' }]));
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      expect(renderResult.getByTestId('storageProviderFlyout-saveError')).toHaveTextContent(
        PROVIDER_CHANGED_MESSAGE
      );
      // The user's edit is replaced by the latest version, so there is nothing to save yet
      expect(renderResult.getByTestId('storageProviderFlyout-nameInput')).toHaveValue(first.id);
      expect(renderResult.getByTestId('storageProviderFlyout-accountNameInput')).toHaveValue(
        first.account_name
      );
      expect(renderResult.getByTestId('storageProviderFlyout-containerInput')).toHaveValue(
        'changed-elsewhere'
      );
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();
      expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
    });

    it('should close the delete modal without deleting when the provider was renamed since it opened', async () => {
      const first = createProvider('azure-1');
      await render([first, createProvider('azure-2')]);
      await clickRowAction('azure-1', 'storageProvidersDeleteAction');

      setStorePolicy(createPolicy(policy.id, [{ ...first, id: 'azure-renamed' }]));
      await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

      expect(renderResult.queryByTestId('deleteStorageProviderModal')).not.toBeInTheDocument();
      expect(mockedContext.coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Couldn't delete the storage provider",
          text: 'Storage provider azure-1 was removed or renamed elsewhere.',
        })
      );
      expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
    });

    it('should drop the service URL when its field is cleared', async () => {
      await render([
        createProvider('azure-1', { service_url: 'https://acct1.blob.core.windows.net' }),
      ]);

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      // A saved URL opens the advanced settings
      await setFieldValue('storageProviderFlyout-serviceUrlInput', '');
      // The default endpoint is another destination, so the key is required again
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();

      const sentProviders = getSentProviders();
      expect(sentProviders).toEqual([createProvider('azure-1')]);
      expect(sentProviders?.[0]).not.toHaveProperty('service_url');
    });

    it('should delete a provider after confirmation', async () => {
      const second = createProvider('azure-2');
      await render([createProvider('azure-1'), second]);

      await clickRowAction('azure-1', 'storageProvidersDeleteAction');
      const modal = await renderResult.findByTestId('deleteStorageProviderModal');
      expect(modal).toHaveTextContent('Delete storage provider azure-1?');
      expect(modal).toHaveTextContent(
        "Exports to this provider that haven't reached a host yet will fail."
      );

      await userEvent.click(within(modal).getByTestId('confirmModalConfirmButton'));
      await waitForUpdateRequest();

      expect(getSentProviders()).toEqual([second]);
      await waitFor(() => {
        expect(
          renderResult.queryByTestId('storageProvidersTableRow-azure-1')
        ).not.toBeInTheDocument();
      });
      expect(renderResult.queryByTestId('deleteStorageProviderModal')).not.toBeInTheDocument();
      expect(mockedContext.coreStart.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Deleted storage provider azure-1' })
      );
    });

    it('should remove response_actions from every OS when the last provider is deleted', async () => {
      await render([createProvider('azure-1')]);

      await clickRowAction('azure-1', 'storageProvidersDeleteAction');
      await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));
      await waitForUpdateRequest();

      const { windows, mac, linux } = getSentPolicyConfig();
      for (const os of [windows, mac, linux]) {
        expect(os).not.toHaveProperty('response_actions');
      }
      expect(await renderResult.findByTestId('storageProvidersEmptyState')).toBeInTheDocument();
    });

    it('should disable adding at the provider limit', async () => {
      await render(
        Array.from({ length: MAX_EXPORT_PROVIDERS_PER_POLICY }, (_, index) =>
          createProvider(`azure-${index}`)
        )
      );

      const addButton = renderResult.getByTestId('storageProvidersAddButton');
      expect(addButton).toBeDisabled();

      // The tooltip is on the wrapper because a disabled button gets no mouse events
      await userEvent.hover(addButton.parentElement as HTMLElement);
      expect(await renderResult.findByRole('tooltip')).toHaveTextContent(
        'A policy can have up to 10 storage providers. Delete one to add another.'
      );
    });

    it('should allow adding up to the provider limit, then disable adding', async () => {
      await render(
        Array.from({ length: MAX_EXPORT_PROVIDERS_PER_POLICY - 1 }, (_, index) =>
          createProvider(`azure-${index}`)
        )
      );
      expect(renderResult.getByTestId('storageProvidersAddButton')).toBeEnabled();

      await fillAddFlyout(createProvider('azure-last'));
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();

      expect(getSentProviders()).toHaveLength(MAX_EXPORT_PROVIDERS_PER_POLICY);
      await waitFor(() => {
        expect(renderResult.getByTestId('storageProvidersAddButton')).toBeDisabled();
      });
      // The key is set separately, once the provider is saved; drain it so it doesn't settle later
      await waitForKeyRequest();
    });

    it('should only show a field error once the field is left', async () => {
      await render();
      await userEvent.click(renderResult.getByTestId('storageProvidersAddButton'));

      await userEvent.type(renderResult.getByTestId('storageProviderFlyout-nameInput'), 'azure 1');
      const nameError =
        'Use only letters, digits, underscores (_), and hyphens (-), without spaces.';
      expect(renderResult.getByTestId('storageProviderFlyout')).not.toHaveTextContent(nameError);
      expect(renderResult.getByTestId('storageProviderFlyout')).not.toHaveTextContent(
        'Enter a storage account name.'
      );

      await userEvent.tab();
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(nameError);
      // Other untouched fields stay quiet
      expect(renderResult.getByTestId('storageProviderFlyout')).not.toHaveTextContent(
        'Enter a storage account name.'
      );
    });

    it('should disable saving again when an edited field is changed back', async () => {
      await render([createProvider('azure-1')]);
      await clickRowAction('azure-1', 'storageProvidersEditAction');
      const saveButton = await renderResult.findByTestId('storageProviderFlyout-saveButton');

      await setFieldValue('storageProviderFlyout-nameInput', 'azure-renamed');
      expect(saveButton).toBeEnabled();

      await setFieldValue('storageProviderFlyout-nameInput', 'azure-1');
      expect(saveButton).toBeDisabled();
    });

    it.each([
      ['an empty name', 'storageProviderFlyout-nameInput', '', 'Enter a name.'],
      [
        'a name with a space',
        'storageProviderFlyout-nameInput',
        'azure 2',
        'Use only letters, digits, underscores (_), and hyphens (-), without spaces.',
      ],
      [
        'a name that is already used',
        'storageProviderFlyout-nameInput',
        'azure-1',
        'This policy already has a storage provider with this name.',
      ],
      [
        'a name over 64 characters',
        'storageProviderFlyout-nameInput',
        'a'.repeat(65),
        'Use at most 64 characters.',
      ],
      [
        'an empty storage account name',
        'storageProviderFlyout-accountNameInput',
        '',
        'Enter a storage account name.',
      ],
      [
        'an uppercase storage account name',
        'storageProviderFlyout-accountNameInput',
        'Acct1',
        'Use 3-24 lowercase letters and digits, without spaces.',
      ],
      ['an empty container', 'storageProviderFlyout-containerInput', '', 'Enter a container name.'],
      [
        'a container with a trailing space',
        'storageProviderFlyout-containerInput',
        'dumps ',
        'Use 3-63 lowercase letters, digits, and single hyphens (-), starting and ending with a letter or digit.',
      ],
      [
        'an empty storage account key',
        'storageProviderFlyout-accountKeyInput',
        '',
        'Enter the storage account key.',
      ],
      [
        'an invalid storage account key',
        'storageProviderFlyout-accountKeyInput',
        'too-short-to-be-a-real-key',
        "Enter the storage account's access key: 88 characters, base64.",
      ],
    ])(
      'should show an error for %s once the field is left',
      async (_, testSubj, value, message) => {
        await render([createProvider('azure-1')]);
        await fillAddFlyout(createProvider('azure-2'));
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeEnabled();

        await setFieldValue(testSubj, value);

        expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(message);
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();
      }
    );

    it.each([
      ['http URL', 'http://acct1.blob.core.windows.net', 'Use a URL that starts with https://.'],
      [
        'URL with a query',
        'https://acct1.blob.core.windows.net?sv=2024',
        'Enter a URL that starts with https://, uses only ASCII letters, digits and symbols, and has no spaces, credentials (@), query (?), fragment (#), or backslashes (\\).',
      ],
      [
        'URL with credentials',
        'https://user@acct1.blob.core.windows.net',
        'Enter a URL that starts with https://, uses only ASCII',
      ],
      [
        'URL with uppercase scheme',
        'HTTPS://acct1.blob.core.windows.net',
        'Enter a URL that starts with https://, uses only ASCII',
      ],
      [
        'URL with a non-ASCII look-alike character',
        // Cyrillic "о" in the host
        'https://acct1.blob.c\u043ere.windows.net',
        'Enter a URL that starts with https://, uses only ASCII',
      ],
      [
        'URL that is not an Azure Blob Storage endpoint',
        'https://acct1.example.com',
        'Use an Azure Blob Storage endpoint: an address ending in .blob.core.windows.net, .blob.core.usgovcloudapi.net or .blob.core.chinacloudapi.cn.',
      ],
    ])('should show an error for a service %s', async (_, value, message) => {
      await render();
      await fillAddFlyout(createProvider('azure-1'));
      await openAdvancedSettings();

      await setFieldValue('storageProviderFlyout-serviceUrlInput', value);

      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(message);
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();
    });

    it('should keep the flyout open and show the server error when the update fails', async () => {
      const serverMessage =
        'export_providers[1] "azure-2": account_name must be 3-24 lowercase letters and digits';
      apiMocks.responseProvider.updateEndpointPolicy.mockImplementation(() => {
        throw Object.assign(new Error('Bad Request'), {
          body: { statusCode: 400, error: 'Bad Request', message: serverMessage },
        });
      });
      await render([createProvider('azure-1')]);

      await fillAddFlyout(createProvider('azure-2'));
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      expect(await renderResult.findByTestId('storageProviderFlyout-saveError')).toHaveTextContent(
        serverMessage
      );
      expect(renderResult.getByTestId('storageProviderFlyout')).toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeEnabled();
      expect(mockedContext.coreStart.notifications.toasts.addSuccess).not.toHaveBeenCalled();
      // The flyout shows the error; no second copy in a toast
      expect(mockedContext.coreStart.notifications.toasts.addDanger).not.toHaveBeenCalled();
    });

    it('should keep the delete modal open and show the server error when the update fails', async () => {
      apiMocks.responseProvider.updateEndpointPolicy.mockImplementation(() => {
        throw Object.assign(new Error('Forbidden'), {
          body: { statusCode: 403, message: 'Platinum license does not support this action.' },
        });
      });
      await render([createProvider('azure-1')]);

      await clickRowAction('azure-1', 'storageProvidersDeleteAction');
      await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

      expect(await renderResult.findByTestId('deleteStorageProviderModal-error')).toHaveTextContent(
        'Platinum license does not support this action.'
      );
      expect(renderResult.getByTestId('deleteStorageProviderModal')).toBeInTheDocument();
      expect(mockedContext.coreStart.notifications.toasts.addDanger).not.toHaveBeenCalled();
    });

    describe('when the policy was saved elsewhere meanwhile (version conflict)', () => {
      /** The server's copy of the policy is now `providers`, saved with a newer version */
      const saveElsewhere = (providers: readonly ExportProvider[]) => {
        serverPolicies.set(policy.id, createPolicy(policy.id, providers, 'WzIsMV0='));
        apiMocks.responseProvider.updateEndpointPolicy.mockImplementationOnce(() => {
          throw createConflictError();
        });
      };

      /** The providers and version of the second update request, the retry after the conflict */
      const getRetry = async () => {
        await waitFor(() => {
          expect(apiMocks.responseProvider.updateEndpointPolicy).toHaveBeenCalledTimes(2);
        });
        const [[conflicting], [retry]] = apiMocks.responseProvider.updateEndpointPolicy.mock.calls;
        expect(JSON.parse(conflicting.body as string).version).toBe('WzEsMV0=');
        const { version, inputs } = JSON.parse(retry.body as string);
        return {
          version,
          providers: inputs[0].config.policy.value.windows.response_actions.export_providers,
        };
      };

      it('should keep the new provider in the add flyout, so saving it again adds it to the latest version', async () => {
        const existing = createProvider('azure-1');
        await render([existing]);
        const addedElsewhere = createProvider('azure-2');
        saveElsewhere([existing, addedElsewhere]);

        const added = createProvider('azure-3');
        await fillAddFlyout(added);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(
          await renderResult.findByTestId('storageProviderFlyout-saveError')
        ).toHaveTextContent(
          "This policy was changed elsewhere, so the storage provider wasn't added. You can save it again."
        );
        // The latest policy is now in the store, under the open flyout
        expect(renderResult.getByTestId('storageProvidersTableRow-azure-2')).toBeInTheDocument();
        expect(renderResult.getByTestId('storageProviderFlyout-nameInput')).toHaveValue('azure-3');
        expect(mockedContext.coreStart.notifications.toasts.addDanger).not.toHaveBeenCalled();

        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(await getRetry()).toEqual({
          version: 'WzIsMV0=',
          providers: [existing, addedElsewhere, added],
        });
        await waitFor(() => {
          expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
        });
      });

      it("should keep the user's edit when only other providers changed, so saving it again works", async () => {
        const [edited, other] = [createProvider('azure-1'), createProvider('azure-2')];
        await render([edited, other]);
        const otherChanged = { ...other, container: 'changed-elsewhere' };
        saveElsewhere([edited, otherChanged]);

        await clickRowAction('azure-1', 'storageProvidersEditAction');
        await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
        await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(
          await renderResult.findByTestId('storageProviderFlyout-saveError')
        ).toHaveTextContent(
          "This policy was changed elsewhere, so your change wasn't saved. This storage provider wasn't changed, so you can save again."
        );
        expect(renderResult.getByTestId('storageProviderFlyout-containerInput')).toHaveValue(
          'other-dumps'
        );
        expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue(
          VALID_ACCOUNT_KEY
        );

        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(await getRetry()).toEqual({
          version: 'WzIsMV0=',
          providers: [{ ...edited, container: 'other-dumps' }, otherChanged],
        });
      });

      it('should replace the edit with the latest version of a provider changed elsewhere', async () => {
        const edited = createProvider('azure-1');
        await render([edited]);
        const changedElsewhere = { ...edited, account_name: 'acctelsewhere' };
        saveElsewhere([changedElsewhere]);

        await clickRowAction('azure-1', 'storageProvidersEditAction');
        await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
        await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(
          await renderResult.findByTestId('storageProviderFlyout-saveError')
        ).toHaveTextContent(PROVIDER_CHANGED_MESSAGE);
        expect(renderResult.getByTestId('storageProviderFlyout-accountNameInput')).toHaveValue(
          'acctelsewhere'
        );
        expect(renderResult.getByTestId('storageProviderFlyout-containerInput')).toHaveValue(
          edited.container
        );
        expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();

        // The user makes the change again, on top of the latest version
        await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
        await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(await getRetry()).toEqual({
          version: 'WzIsMV0=',
          providers: [{ ...changedElsewhere, container: 'other-dumps' }],
        });
      });

      it('should keep the entered key when the fields conflict, then save the fields on the latest version and the key with the version that update returned', async () => {
        const edited = createProvider('azure-1', {
          credentials: { type: 'account_key', key_id: 'key-1' },
        });
        const other = createProvider('azure-2');
        await render([edited, other]);
        const otherChanged = { ...other, container: 'changed-elsewhere' };
        saveElsewhere([edited, otherChanged]);
        const savedProviders = [{ ...edited, container: 'other-dumps' }, otherChanged];
        mockPolicyUpdateResponse(savedProviders, 'WzMsMV0=');

        await clickRowAction('azure-1', 'storageProvidersEditAction');
        // A new container makes the key required, so the key field shows without Replace key
        await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
        await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        // The stored key reference is unchanged, so the provider counts as unchanged
        expect(
          await renderResult.findByTestId('storageProviderFlyout-saveError')
        ).toHaveTextContent(
          "This policy was changed elsewhere, so your change wasn't saved. This storage provider wasn't changed, so you can save again."
        );
        expect(keyApiMocks.responseProvider.setExportProviderKey).not.toHaveBeenCalled();
        expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue(
          VALID_ACCOUNT_KEY
        );

        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(await getRetry()).toEqual({ version: 'WzIsMV0=', providers: savedProviders });
        await waitForKeyRequest();
        expect(getSentKeyRequest()).toEqual({
          packagePolicyId: policy.id,
          providerId: 'azure-1',
          packagePolicyVersion: 'WzMsMV0=',
          accountKey: VALID_ACCOUNT_KEY,
        });
        await waitFor(() => {
          expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
        });
      });

      it('should clear the entered key with the rest of the form when the fields conflict on a provider changed elsewhere', async () => {
        const edited = createProvider('azure-1', {
          credentials: { type: 'account_key', key_id: 'key-1' },
        });
        await render([edited]);
        saveElsewhere([{ ...edited, container: 'changed-elsewhere' }]);

        await clickRowAction('azure-1', 'storageProvidersEditAction');
        await setFieldValue('storageProviderFlyout-containerInput', 'other-dumps');
        await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        expect(
          await renderResult.findByTestId('storageProviderFlyout-saveError')
        ).toHaveTextContent(PROVIDER_CHANGED_MESSAGE);
        expect(renderResult.getByTestId('storageProviderFlyout-containerInput')).toHaveValue(
          'changed-elsewhere'
        );
        // Back to the stored key, as when the flyout opened
        expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toBeInTheDocument();
        expect(
          renderResult.queryByTestId('storageProviderFlyout-accountKeyInput')
        ).not.toBeInTheDocument();
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();
        expect(keyApiMocks.responseProvider.setExportProviderKey).not.toHaveBeenCalled();

        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton'));
        expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
      });

      it('should close the edit flyout when the provider was renamed elsewhere', async () => {
        const edited = createProvider('azure-1');
        await render([edited]);
        saveElsewhere([{ ...edited, id: 'renamed-elsewhere' }]);

        await clickRowAction('azure-1', 'storageProvidersEditAction');
        await setFieldValue('storageProviderFlyout-nameInput', 'renamed-here');
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

        await waitFor(() => {
          expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
        });
        expect(mockedContext.coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "Couldn't save the storage provider",
            text: 'Storage provider azure-1 was removed or renamed elsewhere.',
          })
        );
        expect(
          renderResult.getByTestId('storageProvidersTableRow-renamed-elsewhere')
        ).toBeInTheDocument();
        expect(apiMocks.responseProvider.updateEndpointPolicy).toHaveBeenCalledTimes(1);
      });

      it('should keep the delete modal open, so deleting again removes it from the latest version', async () => {
        const [first, second, addedElsewhere] = ['azure-1', 'azure-2', 'azure-3'].map((id) =>
          createProvider(id)
        );
        await render([first, second]);
        saveElsewhere([first, second, addedElsewhere]);

        await clickRowAction('azure-1', 'storageProvidersDeleteAction');
        await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

        expect(
          await renderResult.findByTestId('deleteStorageProviderModal-error')
        ).toHaveTextContent(
          "This policy was changed elsewhere, so the storage provider wasn't deleted. You can delete it again."
        );
        expect(renderResult.getByTestId('storageProvidersTableRow-azure-3')).toBeInTheDocument();

        await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

        expect(await getRetry()).toEqual({
          version: 'WzIsMV0=',
          providers: [second, addedElsewhere],
        });
      });

      it('should show the key notice in the delete modal when a key was set on the provider elsewhere', async () => {
        const [first, second] = [createProvider('azure-1'), createProvider('azure-2')];
        await render([first, second]);
        const firstWithKey = {
          ...first,
          credentials: { type: 'account_key' as const, key_id: 'key-1' },
        };
        saveElsewhere([firstWithKey, second]);

        await clickRowAction('azure-1', 'storageProvidersDeleteAction');
        expect(
          renderResult.queryByTestId('deleteStorageProviderModal-keyRevocationNotice')
        ).not.toBeInTheDocument();
        await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

        expect(
          await renderResult.findByTestId('deleteStorageProviderModal-error')
        ).toBeInTheDocument();
        expect(
          renderResult.getByTestId('deleteStorageProviderModal-keyRevocationNotice')
        ).toBeInTheDocument();

        await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

        expect(await getRetry()).toEqual({ version: 'WzIsMV0=', providers: [second] });
      });

      it('should close the delete modal when the provider was removed elsewhere', async () => {
        const [first, second] = [createProvider('azure-1'), createProvider('azure-2')];
        await render([first, second]);
        saveElsewhere([second]);

        await clickRowAction('azure-1', 'storageProvidersDeleteAction');
        await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));

        await waitFor(() => {
          expect(renderResult.queryByTestId('deleteStorageProviderModal')).not.toBeInTheDocument();
        });
        expect(mockedContext.coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "Couldn't delete the storage provider",
            text: 'Storage provider azure-1 was removed or renamed elsewhere.',
          })
        );
        expect(renderResult.queryByTestId('storageProvidersTableRow-azure-1')).toBeNull();
      });

      it("should not show the server's error while the latest policy loads", async () => {
        const existing = createProvider('azure-1');
        await render([existing]);
        saveElsewhere([existing, createProvider('azure-2')]);
        const latestPolicyResponse = getDeferred();
        const getPolicy = mockedContext.coreStart.http.get.getMockImplementation();
        mockedContext.coreStart.http.get.mockImplementationOnce(async (...args) => {
          await latestPolicyResponse.promise;
          return getPolicy?.(...args);
        });

        await fillAddFlyout(createProvider('azure-3'));
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
        await waitFor(() => {
          expect(mockedContext.coreStart.http.get).toHaveBeenLastCalledWith(
            packagePolicyRouteService.getInfoPath(policy.id),
            expect.anything()
          );
        });

        expect(renderResult.queryByTestId('storageProviderFlyout-saveError')).toBeNull();
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();

        await act(async () => {
          latestPolicyResponse.resolve();
        });

        expect(
          await renderResult.findByTestId('storageProviderFlyout-saveError')
        ).toHaveTextContent("so the storage provider wasn't added");
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeEnabled();
      });

      it('should show a toast when the conflict comes back after the tab was left', async () => {
        await render([createProvider('azure-1')]);
        saveElsewhere([]);
        const response = getDeferred();
        apiMocks.responseProvider.updateEndpointPolicy.mockDelay.mockReturnValue(response.promise);

        await fillAddFlyout(createProvider('azure-2'));
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
        await waitFor(() => {
          expect(apiMocks.responseProvider.updateEndpointPolicy.mockDelay).toHaveBeenCalled();
        });
        renderResult.unmount();
        await act(async () => {
          response.resolve();
        });

        await waitFor(() => {
          expect(mockedContext.coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith(
            expect.objectContaining({
              title: "Couldn't save the storage provider",
              text: POLICY_CONFLICT_MESSAGE,
            })
          );
        });
      });
    });

    it.each([
      [
        'a save',
        "Couldn't save the storage provider",
        async () => {
          await fillAddFlyout(createProvider('azure-2'));
          await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
        },
      ],
      [
        'a delete',
        "Couldn't delete the storage provider",
        async () => {
          await clickRowAction('azure-1', 'storageProvidersDeleteAction');
          await userEvent.click(renderResult.getByTestId('confirmModalConfirmButton'));
        },
      ],
    ])('should show a toast when %s fails after the tab was left', async (_, title, start) => {
      const serverMessage = 'Platinum license does not support this action.';
      const response = getDeferred();
      apiMocks.responseProvider.updateEndpointPolicy.mockDelay.mockReturnValue(response.promise);
      apiMocks.responseProvider.updateEndpointPolicy.mockImplementation(() => {
        throw Object.assign(new Error('Forbidden'), {
          body: { statusCode: 403, message: serverMessage },
        });
      });
      await render([createProvider('azure-1')]);

      await start();
      await waitFor(() => {
        expect(apiMocks.responseProvider.updateEndpointPolicy.mockDelay).toHaveBeenCalled();
      });
      // The user switches tabs before the server responds
      renderResult.unmount();
      await act(async () => {
        response.resolve();
      });

      await waitFor(() => {
        expect(mockedContext.coreStart.notifications.toasts.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({ title, text: serverMessage })
        );
      });
    });

    it('should base the update on the latest policy in the store', async () => {
      const first = createProvider('azure-1');
      await render([first]);
      await fillAddFlyout(createProvider('azure-3'));

      // The policy changes while the flyout is open
      const addedElsewhere = createProvider('azure-2');
      const latestPolicy = createPolicy(policy.id, [first, addedElsewhere]);
      latestPolicy.inputs[0].config.policy.value.windows.popup.malware.message =
        'changed elsewhere';
      setStorePolicy(latestPolicy);

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();

      expect(getSentProviders()).toEqual([first, addedElsewhere, createProvider('azure-3')]);
      expect(getSentPolicyConfig().windows.popup.malware.message).toBe('changed elsewhere');
      // The key is set separately, once the provider is saved; drain it so it doesn't settle later
      await waitForKeyRequest();
    });

    it('should update the store when the save finishes after the tab was left', async () => {
      const response = getDeferred();
      apiMocks.responseProvider.updateEndpointPolicy.mockDelay.mockReturnValue(response.promise);
      const existing = createProvider('azure-1');
      const added = createProvider('azure-2');
      await render([existing]);
      const savedWithKey = {
        ...added,
        credentials: { type: 'account_key' as const, key_id: 'key-2' },
      };
      // The key route is called after the provider update resolves; give it the final reference
      mockKeyRouteResponse([existing, savedWithKey]);

      await fillAddFlyout(added);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitFor(() => {
        expect(apiMocks.responseProvider.updateEndpointPolicy.mockDelay).toHaveBeenCalled();
      });

      // The user switches tabs before the server responds
      renderResult.unmount();
      await act(async () => {
        response.resolve();
      });

      // Both the provider update and the key save (which follows it) eventually land in the store
      await waitFor(() => {
        const { policyItem } = mockedContext.store.getState().management.policyDetails;
        expect(policyItem && getExportProviders(policyItem.inputs[0].config.policy.value)).toEqual([
          existing,
          savedWithKey,
        ]);
      });
    });

    it('should not keep a late save response once the user left the policy, so the next one loads', async () => {
      const response = getDeferred();
      apiMocks.responseProvider.updateEndpointPolicy.mockDelay.mockReturnValue(response.promise);
      await render([createProvider('azure-1')]);
      await fillAddFlyout(createProvider('azure-2'));
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitFor(() => {
        expect(apiMocks.responseProvider.updateEndpointPolicy.mockDelay).toHaveBeenCalled();
      });

      // The user goes back to the policy list, then the save of policy A finishes
      act(() => {
        mockedContext.history.push(getPoliciesPath());
      });
      await act(async () => {
        response.resolve();
      });
      expect(mockedContext.store.getState().management.policyDetails.policyItem).toBeUndefined();
      // Drain the key save that follows the (ignored) provider update, so it settles here
      await waitForKeyRequest();

      // ...and opens policy B
      const policyB = createPolicy('policy-b', [createProvider('b-provider')]);
      serverPolicies.set(policyB.id, policyB);
      act(() => {
        mockedContext.history.push(getPolicyStorageProvidersPath(policyB.id));
      });

      expect(
        await renderResult.findByTestId('storageProvidersTableRow-b-provider')
      ).toBeInTheDocument();
      expect(
        renderResult.queryByTestId('storageProvidersTableRow-azure-1')
      ).not.toBeInTheDocument();
      expect(mockedContext.coreStart.http.get).toHaveBeenCalledWith(
        packagePolicyRouteService.getInfoPath(policyB.id),
        expect.anything()
      );
    });

    it('should show "Stored" with no tooltip, and "Missing" with a tooltip, in the Key column', async () => {
      await render([
        createProvider('azure-1', { credentials: { type: 'account_key', key_id: 'key-1' } }),
        createProvider('azure-2'),
      ]);

      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
        'Stored'
      );

      const missingCell = renderResult.getByTestId('storageProvidersKeyColumn-azure-2');
      expect(missingCell).toHaveTextContent('Missing');
      await userEvent.hover(missingCell);
      expect(await renderResult.findByRole('tooltip')).toHaveTextContent(
        'Exports to this provider fail until you add a key'
      );
    });

    it('should show the revocation notice in the delete modal only when the provider has a key, and not send a second request', async () => {
      const withKey = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      const withoutKey = createProvider('azure-2');
      await render([withKey, withoutKey]);
      const revocationNotice =
        "Removing or replacing the key here doesn't revoke it. To revoke access, regenerate the key in Azure. Exports already sent keep working until they expire (up to 15 days), unless you regenerate the key.";

      await clickRowAction('azure-1', 'storageProvidersDeleteAction');
      expect(await renderResult.findByTestId('deleteStorageProviderModal')).toHaveTextContent(
        revocationNotice
      );
      await userEvent.click(renderResult.getByTestId('confirmModalCancelButton'));
      await waitFor(() => {
        expect(renderResult.queryByTestId('deleteStorageProviderModal')).not.toBeInTheDocument();
      });

      await clickRowAction('azure-2', 'storageProvidersDeleteAction');
      const modal = await renderResult.findByTestId('deleteStorageProviderModal');
      expect(modal).not.toHaveTextContent(revocationNotice);
      expect(
        renderResult.queryByTestId('deleteStorageProviderModal-keyRevocationNotice')
      ).not.toBeInTheDocument();

      await userEvent.click(within(modal).getByTestId('confirmModalConfirmButton'));
      await waitForUpdateRequest();
      // Deleting never touches the key route
      expect(keyApiMocks.responseProvider.setExportProviderKey).not.toHaveBeenCalled();
    });

    it('should replace a stored key with one request (no Fleet update) using the opened policy version, and keep the reference when cancelled', async () => {
      const existing = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      await render([existing], 'policy-version-7');

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      // The key is hidden; only a "Replace key" affordance and the revocation notice show
      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toHaveTextContent(
        'The saved key is hidden. You can only replace it.'
      );
      expect(renderResult.getByTestId('storageProviderFlyout')).toHaveTextContent(
        "Removing or replacing the key here doesn't revoke it. To revoke access, regenerate the key in Azure. Exports already sent keep working until they expire (up to 15 days), unless you regenerate the key."
      );
      expect(
        renderResult.queryByTestId('storageProviderFlyout-accountKeyInput')
      ).not.toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton'));
      const keyInput = await renderResult.findByTestId('storageProviderFlyout-accountKeyInput');
      expect(keyInput).toHaveValue('');
      // Browsers must not autofill a saved password into the account key
      expect(keyInput).toHaveAttribute('autocomplete', 'new-password');
      // Nothing was typed yet
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();

      // Cancelling goes back to the hidden-key state and keeps the reference, unsaved
      await userEvent.click(
        renderResult.getByTestId('storageProviderFlyout-cancelReplaceKeyButton')
      );
      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();

      // Replacing again and entering a new key enables Save
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton'));
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      await waitForKeyRequest();
      expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-1',
        packagePolicyVersion: 'policy-version-7',
        accountKey: VALID_ACCOUNT_KEY,
      });
    });

    it('should save a key-only change on the latest policy version when the policy changed since the flyout opened but the provider did not', async () => {
      const existing = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      await render([existing], 'policy-version-40');
      const latestProviders = [existing, createProvider('azure-2')];
      // The key route refuses any other version, as the server does once the policy moved on
      keyApiMocks.responseProvider.setExportProviderKey.mockImplementation(({ body }) => {
        if (JSON.parse(body as string).package_policy_version !== 'policy-version-41') {
          throw createConflictError();
        }
        return { item: createPolicy(policy.id, latestProviders, 'policy-version-42') };
      });

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      // Another save finishes meanwhile: a new version, with this provider unchanged
      setStorePolicy(createPolicy(policy.id, latestProviders, 'policy-version-41'));

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton'));
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForKeyRequest();

      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-1',
        packagePolicyVersion: 'policy-version-41',
        accountKey: VALID_ACCOUNT_KEY,
      });
      expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      });
    });

    it('should rename a provider and replace its key in one save: the Fleet update keeps the reference under the new id, then the key uses the new id and the returned version', async () => {
      const existing = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'key-1' },
      });
      await render([existing], 'policy-version-20');

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      await setFieldValue('storageProviderFlyout-nameInput', 'azure-renamed');
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton'));
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);

      const renamedProvider = { ...existing, id: 'azure-renamed' };
      mockPolicyUpdateResponse([renamedProvider], 'policy-version-21');
      mockKeyRouteResponse([
        { ...renamedProvider, credentials: { type: 'account_key' as const, key_id: 'key-2' } },
      ]);

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();
      await waitForKeyRequest();

      expect(apiMocks.responseProvider.updateEndpointPolicy).toHaveBeenCalledTimes(1);
      expect(getSentProviders()).toEqual([renamedProvider]);
      expect(getSentKeyRequest()).toEqual({
        packagePolicyId: policy.id,
        providerId: 'azure-renamed',
        packagePolicyVersion: 'policy-version-21',
        accountKey: VALID_ACCOUNT_KEY,
      });
      await waitFor(() => {
        expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      });
    });

    it('should keep the flyout open with a key-save error when the key fails after the provider was saved, then retry only the key with the same version', async () => {
      const added = createProvider('azure-2', { account_name: 'acct2', container: 'files' });
      await render([createProvider('azure-1')]);
      mockPolicyUpdateResponse([createProvider('azure-1'), added], 'policy-version-9');
      keyApiMocks.responseProvider.setExportProviderKey.mockImplementationOnce(() => {
        throw Object.assign(new Error('Service Unavailable'), {
          body: { statusCode: 503, message: 'Encryption service unavailable' },
        });
      });

      await fillAddFlyout(added);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();
      await waitForKeyRequest();

      // The provider was saved; the flyout stays open with the key error, fields read-only
      expect(renderResult.getByTestId('storageProviderFlyout')).toBeInTheDocument();
      expect(renderResult.getByTestId('storageProviderFlyout-keySaveError')).toHaveTextContent(
        "The storage provider was saved, but the key wasn't: Encryption service unavailable"
      );
      expect(renderResult.getByTestId('storageProviderFlyout-nameInput')).toBeDisabled();
      expect(renderResult.getByTestId('storageProviderFlyout-containerInput')).toBeDisabled();
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeEnabled();

      // Retrying sends only the key, with the same version as the first attempt
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitFor(() => {
        expect(keyApiMocks.responseProvider.setExportProviderKey.mock.calls).toHaveLength(2);
      });
      expect(apiMocks.responseProvider.updateEndpointPolicy.mock.calls).toHaveLength(1);
      const [firstCall, secondCall] = keyApiMocks.responseProvider.setExportProviderKey.mock.calls;
      const firstBody: { package_policy_version: string } = JSON.parse(firstCall[0].body as string);
      const secondBody: { package_policy_version: string } = JSON.parse(
        secondCall[0].body as string
      );
      expect(firstBody.package_policy_version).toBe('policy-version-9');
      expect(secondBody.package_policy_version).toBe('policy-version-9');

      await waitFor(() => {
        expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      });
    });

    it('should retry the key on the newer policy version when the policy moved on but the provider did not', async () => {
      const added = createProvider('azure-2', { account_name: 'acct2', container: 'files' });
      await render([createProvider('azure-1')]);
      mockPolicyUpdateResponse([createProvider('azure-1'), added], 'policy-version-9');
      keyApiMocks.responseProvider.setExportProviderKey.mockImplementationOnce(() => {
        throw Object.assign(new Error('Service Unavailable'), {
          body: { statusCode: 503, message: 'Encryption service unavailable' },
        });
      });

      await fillAddFlyout(added);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();
      await waitForKeyRequest();
      expect(renderResult.getByTestId('storageProviderFlyout-keySaveError')).toBeInTheDocument();

      // Another provider changes meanwhile: a newer version, with this provider unchanged
      setStorePolicy(
        createPolicy(
          policy.id,
          [createProvider('azure-1', { container: 'other' }), added],
          'policy-version-10'
        )
      );

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitFor(() => {
        expect(keyApiMocks.responseProvider.setExportProviderKey.mock.calls).toHaveLength(2);
      });
      const secondBody: { package_policy_version: string } = JSON.parse(
        keyApiMocks.responseProvider.setExportProviderKey.mock.calls[1][0].body as string
      );
      expect(secondBody.package_policy_version).toBe('policy-version-10');
      expect(apiMocks.responseProvider.updateEndpointPolicy.mock.calls).toHaveLength(1);
    });

    it('should retry the key against the provider as the server saved it, when the server dropped its key reference', async () => {
      // e.g. a copied policy: the reference belongs to another policy, so the server drops it
      const copied = createProvider('azure-1', {
        credentials: { type: 'account_key', key_id: 'foreign-key' },
      });
      await render([copied], 'policy-version-3');
      mockPolicyUpdateResponse(
        [createProvider('azure-1', { container: 'new-container' })],
        'policy-version-4'
      );
      keyApiMocks.responseProvider.setExportProviderKey.mockImplementationOnce(() => {
        throw Object.assign(new Error('Service Unavailable'), {
          body: { statusCode: 503, message: 'Encryption service unavailable' },
        });
      });

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-containerInput', 'new-container');
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForUpdateRequest();
      await waitForKeyRequest();
      expect(renderResult.getByTestId('storageProviderFlyout-keySaveError')).toBeInTheDocument();

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      await waitFor(() => {
        expect(keyApiMocks.responseProvider.setExportProviderKey.mock.calls).toHaveLength(2);
      });
      expect(apiMocks.responseProvider.updateEndpointPolicy.mock.calls).toHaveLength(1);
      const retryBody: { package_policy_version: string } = JSON.parse(
        keyApiMocks.responseProvider.setExportProviderKey.mock.calls[1][0].body as string
      );
      expect(retryBody.package_policy_version).toBe('policy-version-4');
      await waitFor(() => {
        expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      });
    });

    it('should load the latest policy when the key save conflicts, then retry only the key with its version when the provider is unchanged in it', async () => {
      const existing = createProvider('azure-1');
      await render([existing], 'policy-version-5');
      serverPolicies.set(
        policy.id,
        createPolicy(policy.id, [existing, createProvider('azure-2')], 'policy-version-6')
      );
      keyApiMocks.responseProvider.setExportProviderKey.mockImplementationOnce(() => {
        throw createConflictError();
      });

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      expect(
        await renderResult.findByTestId('storageProviderFlyout-keySaveError')
      ).toHaveTextContent(
        "This policy was changed elsewhere, so the key wasn't saved. This storage provider wasn't changed, so you can save the key again."
      );
      // A key-only save: nothing else changed, so there's no Fleet update to conflict on
      expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
      // The latest policy is now in the store, under the open flyout
      expect(renderResult.getByTestId('storageProvidersTableRow-azure-2')).toBeInTheDocument();

      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      await waitFor(() => {
        expect(keyApiMocks.responseProvider.setExportProviderKey.mock.calls).toHaveLength(2);
      });
      const sentVersions = keyApiMocks.responseProvider.setExportProviderKey.mock.calls.map(
        ([{ body }]) => {
          const { package_policy_version: version }: { package_policy_version: string } =
            JSON.parse(body as string);
          return version;
        }
      );
      expect(sentVersions).toEqual(['policy-version-5', 'policy-version-6']);
      await waitFor(() => {
        expect(renderResult.queryByTestId('storageProviderFlyout')).not.toBeInTheDocument();
      });
    });

    it('should show the latest version, with no key and editable fields, when the key save conflicts on a provider changed elsewhere after its fields were saved', async () => {
      const existing = createProvider('azure-1');
      await render([existing], 'policy-version-5');
      const saved = { ...existing, container: 'new-container' };
      mockPolicyUpdateResponse([saved], 'policy-version-6');
      // Saved elsewhere between the policy update and the key save
      serverPolicies.set(
        policy.id,
        createPolicy(policy.id, [{ ...saved, container: 'changed-elsewhere' }], 'policy-version-7')
      );
      keyApiMocks.responseProvider.setExportProviderKey.mockImplementationOnce(() => {
        throw createConflictError();
      });

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-containerInput', 'new-container');
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));

      expect(await renderResult.findByTestId('storageProviderFlyout-saveError')).toHaveTextContent(
        PROVIDER_CHANGED_MESSAGE
      );
      expect(renderResult.queryByTestId('storageProviderFlyout-keySaveError')).toBeNull();
      const containerInput = renderResult.getByTestId('storageProviderFlyout-containerInput');
      expect(containerInput).toHaveValue('changed-elsewhere');
      expect(containerInput).toBeEnabled();
      expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
      expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();
      expect(keyApiMocks.responseProvider.setExportProviderKey).toHaveBeenCalledTimes(1);
    });
  });

  describe('and the key status is shown', () => {
    const withKey = (id: string): ExportProvider =>
      createProvider(id, { credentials: { type: 'account_key', key_id: `key-${id}` } });

    beforeEach(() => {
      // Like production's `SecuritySolutionQueryClient`, which keeps a query's previous data
      const { queryClient } = mockedContext;
      const defaultOptions = queryClient.getDefaultOptions();
      queryClient.setDefaultOptions({
        ...defaultOptions,
        queries: { ...defaultOptions.queries, keepPreviousData: true },
      });
    });

    it('should request the status of the policy and show "Stored" for a usable key', async () => {
      await render([withKey('azure-1'), createProvider('azure-2')]);
      await waitForKeyStatusRequests();

      const [[{ path, version }]] =
        keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mock.calls;
      expect(path).toBe(
        resolvePathVariables(EXPORT_PROVIDER_KEY_STATUS_ROUTE, { package_policy_id: policy.id })
      );
      expect(version).toBe('1');
      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
        'Stored'
      );
      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-2')).toHaveTextContent(
        'Missing'
      );
    });

    it.each(Object.keys(KEY_UNUSABLE_MESSAGES) as ExportProviderKeyUnusableReason[])(
      'should show "Not usable" with the %s reason in a tooltip',
      async (reason) => {
        mockKeyStatusResponse([createUnusableKeyStatus('azure-1', reason)]);
        await render([withKey('azure-1')]);

        await waitFor(() => {
          expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
            'Not usable'
          );
        });
        await userEvent.hover(renderResult.getByTestId('storageProvidersKeyColumn-azure-1'));
        expect(await renderResult.findByRole('tooltip')).toHaveTextContent(
          KEY_UNUSABLE_MESSAGES[reason]
        );
      }
    );

    it('should show "Stored", with no error toast, when the status request fails', async () => {
      keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mockImplementation(() => {
        throw new Error('Internal Server Error');
      });
      await render([withKey('azure-1')]);
      await waitForKeyStatusRequests();

      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
        'Stored'
      );
      expect(mockedContext.coreStart.notifications.toasts.addDanger).not.toHaveBeenCalled();
      expect(renderResult.getByTestId('storageProvidersAddButton')).toBeEnabled();
    });

    it('should show "Stored" for a provider missing from the status response', async () => {
      mockKeyStatusResponse([createUnusableKeyStatus('azure-1', 'other_policy')]);
      await render([withKey('azure-1'), withKey('azure-2')]);

      await waitFor(() => {
        expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
          'Not usable'
        );
      });
      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-2')).toHaveTextContent(
        'Stored'
      );
    });

    it('should show "Stored", not "Not usable", when refreshing the status fails', async () => {
      mockKeyStatusResponse([createUnusableKeyStatus('azure-1', 'other_policy')]);
      await render([withKey('azure-1')]);
      await waitFor(() => {
        expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
          'Not usable'
        );
      });
      const { length: callsBeforeRefresh } =
        keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mock.calls;
      keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mockImplementation(() => {
        throw new Error('Internal Server Error');
      });

      // The same policy version: the query still has the previous, successful response
      await act(async () => {
        await mockedContext.queryClient.refetchQueries({
          queryKey: ['get-export-provider-key-status'],
        });
      });
      await waitForKeyStatusRequests(callsBeforeRefresh + 1);

      await waitFor(() => {
        expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
          'Stored'
        );
      });
      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      expect(renderResult.queryByTestId('storageProviderFlyout-keyUnusable')).toBeNull();
    });

    it('should show "Stored", not the replaced key\'s status, while the saved key\'s status loads', async () => {
      const existing = withKey('azure-1');
      mockKeyStatusResponse([createUnusableKeyStatus('azure-1', 'other_policy')]);
      await render([existing], 'policy-version-1');
      await waitFor(() => {
        expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
          'Not usable'
        );
      });
      const { mockDelay } = keyStatusApiMocks.responseProvider.getExportProviderKeyStatus;
      const { length: callsBeforeSave } = mockDelay.mock.calls;
      const statusResponse = getDeferred();
      mockDelay.mockReturnValue(statusResponse.promise);
      mockKeyStatusResponse([{ provider_id: 'azure-1', status: 'stored' }]);
      mockKeyRouteResponse([existing], 'policy-version-2');

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForKeyRequest();
      // The status of the new policy version is requested, and its response is still pending
      await waitFor(() => {
        expect(mockDelay.mock.calls.length).toBeGreaterThan(callsBeforeSave);
      });

      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
        'Stored'
      );
      await act(async () => {
        statusResponse.resolve();
      });
      await keyStatusApiMocks.waitForApi();
    });

    it('should not request the status when no provider has a key', async () => {
      await render([createProvider('azure-1')]);

      expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
        'Missing'
      );
      expect(keyStatusApiMocks.responseProvider.getExportProviderKeyStatus).not.toHaveBeenCalled();
    });

    it('should request the status again after a key was saved', async () => {
      const existing = withKey('azure-1');
      await render([existing], 'policy-version-1');
      await waitForKeyStatusRequests();
      const { length: callsBeforeSave } =
        keyStatusApiMocks.responseProvider.getExportProviderKeyStatus.mock.calls;
      mockKeyRouteResponse([existing], 'policy-version-2');

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton'));
      await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
      await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
      await waitForKeyRequest();

      await waitForKeyStatusRequests(callsBeforeSave + 1);
    });

    it.each(['other_policy', 'key_not_found', 'other_destination'] as const)(
      'should show the %s reason and the key input in the flyout, and save the entered key',
      async (reason) => {
        const existing = withKey('azure-1');
        mockKeyStatusResponse([createUnusableKeyStatus('azure-1', reason)]);
        await render([existing], 'policy-version-3');
        await waitForKeyStatusRequests();

        await clickRowAction('azure-1', 'storageProvidersEditAction');
        expect(
          await renderResult.findByTestId('storageProviderFlyout-keyUnusable')
        ).toHaveTextContent(KEY_UNUSABLE_MESSAGES[reason]);
        expect(renderResult.getByTestId('storageProviderFlyout-accountKeyInput')).toHaveValue('');
        expect(renderResult.queryByTestId('storageProviderFlyout-storedKey')).toBeNull();
        expect(renderResult.queryByTestId('storageProviderFlyout-replaceKeyButton')).toBeNull();
        // An empty key still keeps the reference, as on any edit, so nothing is there to save yet
        expect(renderResult.getByTestId('storageProviderFlyout-saveButton')).toBeDisabled();

        await setFieldValue('storageProviderFlyout-accountKeyInput', VALID_ACCOUNT_KEY);
        await userEvent.click(renderResult.getByTestId('storageProviderFlyout-saveButton'));
        await waitForKeyRequest();

        expect(getSentKeyRequest()).toEqual({
          packagePolicyId: policy.id,
          providerId: 'azure-1',
          packagePolicyVersion: 'policy-version-3',
          accountKey: VALID_ACCOUNT_KEY,
        });
        expect(apiMocks.responseProvider.updateEndpointPolicy).not.toHaveBeenCalled();
      }
    );

    it('should show the encryption reason above the hidden key in the flyout', async () => {
      mockKeyStatusResponse([createUnusableKeyStatus('azure-1', 'encryption_unavailable')]);
      await render([withKey('azure-1')]);
      await waitForKeyStatusRequests();

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      expect(
        await renderResult.findByTestId('storageProviderFlyout-keyUnusable')
      ).toHaveTextContent(KEY_UNUSABLE_MESSAGES.encryption_unavailable);
      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toHaveTextContent(
        'The saved key is hidden. You can only replace it.'
      );
      expect(renderResult.getByTestId('storageProviderFlyout-replaceKeyButton')).toBeEnabled();
      expect(renderResult.queryByTestId('storageProviderFlyout-accountKeyInput')).toBeNull();
    });

    it('should not show a key callout in the flyout for a usable key', async () => {
      await render([withKey('azure-1')]);
      await waitForKeyStatusRequests();

      await clickRowAction('azure-1', 'storageProvidersEditAction');
      await renderResult.findByTestId('storageProviderFlyout');
      expect(renderResult.queryByTestId('storageProviderFlyout-keyUnusable')).toBeNull();
      expect(renderResult.getByTestId('storageProviderFlyout-storedKey')).toBeInTheDocument();
    });
  });

  describe('and the user can only read policies', () => {
    beforeEach(() => {
      useUserPrivilegesMock.mockReturnValue({
        ...getUserPrivilegesMockDefaultValue(),
        endpointPrivileges: getEndpointPrivilegesInitialStateMock({
          canWritePolicyManagement: false,
        }),
      });
    });

    it('should list the providers without add, edit or delete controls', async () => {
      await render([createProvider('azure-1')]);

      expect(renderResult.getByTestId('storageProvidersTableRow-azure-1')).toHaveTextContent(
        'acct1'
      );
      expect(renderResult.queryByTestId('storageProvidersAddButton')).not.toBeInTheDocument();
      expect(renderResult.queryByTestId('storageProvidersEditAction')).not.toBeInTheDocument();
      expect(renderResult.queryByTestId('storageProvidersDeleteAction')).not.toBeInTheDocument();
    });

    it('should show the key status', async () => {
      mockKeyStatusResponse([createUnusableKeyStatus('azure-1', 'other_policy')]);
      await render([
        createProvider('azure-1', { credentials: { type: 'account_key', key_id: 'key-1' } }),
      ]);

      await waitFor(() => {
        expect(renderResult.getByTestId('storageProvidersKeyColumn-azure-1')).toHaveTextContent(
          'Not usable'
        );
      });
      await userEvent.hover(renderResult.getByTestId('storageProvidersKeyColumn-azure-1'));
      expect(await renderResult.findByRole('tooltip')).toHaveTextContent(
        KEY_UNUSABLE_MESSAGES.other_policy
      );
    });

    it('should show the empty state without the add button', async () => {
      await render();

      expect(renderResult.getByTestId('storageProvidersEmptyState')).toBeInTheDocument();
      expect(renderResult.queryByTestId('storageProvidersAddButton')).not.toBeInTheDocument();
    });
  });
});
