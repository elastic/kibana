/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sendUpdatePackage } from '../hooks/use_request/epm';

import { updateNamespaceCustomization } from './namespace_customization';

jest.mock('../hooks/use_request/epm', () => ({
  sendUpdatePackage: jest.fn(),
}));

const mockSendUpdatePackage = sendUpdatePackage as jest.Mock;

const params = {
  pkgName: 'nginx',
  pkgVersion: '1.0.0',
  enabledFor: ['staging'],
  namespace: 'production',
  enabled: true,
};

const warning = {
  dataStreamName: 'logs-nginx.access-production',
  namespace: 'production',
  baseTemplateName: 'logs-nginx.access',
  nsTemplateName: 'logs-nginx.access@namespace.production',
  conflictingTemplates: [{ name: 'custom', priority: 300, conflictType: 'overrides_fleet' }],
};

describe('updateNamespaceCustomization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends the merged list and returns the warnings', async () => {
    mockSendUpdatePackage.mockResolvedValue({ data: { warnings: [warning] }, error: null });

    const result = await updateNamespaceCustomization(params);

    expect(mockSendUpdatePackage).toHaveBeenCalledWith('nginx', '1.0.0', {
      namespace_customization_enabled_for: ['staging', 'production'],
    });
    expect(result).toEqual({ status: 'updated', warnings: [warning] });
  });

  it('returns no warnings when the update reports none', async () => {
    mockSendUpdatePackage.mockResolvedValue({ data: {}, error: null });

    expect(await updateNamespaceCustomization(params)).toEqual({
      status: 'updated',
      warnings: [],
    });
  });

  it('sends nothing when the namespace is already in the state asked for', async () => {
    const result = await updateNamespaceCustomization({ ...params, enabledFor: ['production'] });

    expect(mockSendUpdatePackage).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'unchanged' });
  });

  it('returns the error when the update fails', async () => {
    const error = new Error('boom');
    mockSendUpdatePackage.mockResolvedValue({ data: null, error });

    expect(await updateNamespaceCustomization(params)).toEqual({ status: 'failed', error });
  });
});
