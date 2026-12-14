/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { AzureResourceManager as spec } from './azure_resource_manager';

const subscriptionId = '11111111-1111-4111-8111-111111111111';
const group = `https://management.azure.com/subscriptions/${subscriptionId}/resourceGroups/example`;
const account = `${group}/providers/Microsoft.Storage/storageAccounts/examplestorage`;
const get = jest.fn();
const ctx = {
  config: { subscriptionId, resourceGroup: 'example' },
  client: { get },
} as unknown as ActionContext;

async function run(name: string, input: unknown) {
  const action = spec.actions[name];
  return action.handler(ctx, action.input.parse(input));
}

describe('Azure Resource Manager', () => {
  beforeEach(() => get.mockReset());

  it('checks only the configured group', async () => {
    get.mockResolvedValue({ data: { id: 'example', location: 'eastus', tags: {} } });
    await expect(spec.test.handler(ctx)).resolves.toEqual({ id: 'example', location: 'eastus' });
    expect(get).toHaveBeenCalledWith(group, { params: { 'api-version': '2021-04-01' } });
  });

  it('distinguishes a deallocated VM from a provisioning failure', async () => {
    get.mockResolvedValue({
      data: {
        statuses: [{ code: 'PowerState/deallocated' }, { code: 'ProvisioningState/succeeded' }],
      },
    });
    await expect(run('getVirtualMachineStatus', { vmName: 'example-vm' })).resolves.toEqual({
      vmName: 'example-vm',
      powerState: 'PowerState/deallocated',
      provisioningState: 'ProvisioningState/succeeded',
    });
    expect(get).toHaveBeenCalledWith(
      `${group}/providers/Microsoft.Compute/virtualMachines/example-vm/instanceView`,
      {
        params: { 'api-version': '2024-07-01' },
      }
    );
  });

  it('returns storage network defaults without the full account response', async () => {
    get.mockResolvedValue({
      data: {
        properties: {
          publicNetworkAccess: 'Enabled',
          networkAcls: { defaultAction: 'Deny', ipRules: [] },
          supportsHttpsTrafficOnly: true,
        },
      },
    });
    await expect(run('getStorageAccount', { accountName: 'examplestorage' })).resolves.toEqual({
      accountName: 'examplestorage',
      publicNetworkAccess: 'Enabled',
      defaultAction: 'Deny',
      httpsOnly: true,
    });
    expect(get).toHaveBeenCalledWith(account, { params: { 'api-version': '2023-05-01' } });
  });

  it('distinguishes missing container retention from disabled blob versioning', async () => {
    const policy = { enabled: true, days: 7 };
    get.mockResolvedValue({
      data: { properties: { deleteRetentionPolicy: policy, isVersioningEnabled: false } },
    });
    await expect(
      run('getBlobServiceProperties', { accountName: 'examplestorage' })
    ).resolves.toEqual({
      accountName: 'examplestorage',
      deleteRetentionPolicy: policy,
      containerDeleteRetentionPolicy: null,
      isVersioningEnabled: false,
    });
    expect(get).toHaveBeenCalledWith(`${account}/blobServices/default`, {
      params: { 'api-version': '2023-05-01' },
    });
  });

  it.each([403, 404, 429])(
    'propagates HTTP %i instead of returning empty settings',
    async (status) => {
      const error = { response: { status } };
      get.mockRejectedValue(error);
      await expect(run('getStorageAccount', { accountName: 'examplestorage' })).rejects.toBe(error);
    }
  );

  it.each([
    ['getStorageAccount', { accountName: 'a/b' }],
    ['getVirtualMachineStatus', { vmName: '..' }],
    ['getBlobServiceProperties', { accountName: 'a'.repeat(25) }],
  ] as const)('validates %s before sending a request', async (action, input) => {
    await expect(run(action, input)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });

  it('rejects invalid group configuration', async () => {
    await expect(
      spec.test.handler({ ...ctx, config: { subscriptionId, resourceGroup: '..' } })
    ).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
});
