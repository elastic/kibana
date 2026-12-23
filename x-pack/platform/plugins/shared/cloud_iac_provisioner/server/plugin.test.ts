/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';

import { IacProvisionerClient } from './client';
import { IacProvisionerConfigError } from './errors';
import { CloudIacProvisionerPlugin } from './plugin';

jest.mock('./client');

const mockedClient = jest.mocked(IacProvisionerClient);

const createPlugin = (config: Record<string, unknown>) =>
  new CloudIacProvisionerPlugin(coreMock.createPluginInitializerContext(config));

describe('CloudIacProvisionerPlugin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is not configured without a url and rejects a render', async () => {
    const plugin = createPlugin({});

    expect(plugin.setup().isConfigured()).toBe(false);
    const start = plugin.start();
    expect(start.isConfigured()).toBe(false);
    await expect(
      start.renderTemplate({ provider: 'aws', workflow: 'w', integrations: [] })
    ).rejects.toThrow(IacProvisionerConfigError);
    expect(mockedClient).not.toHaveBeenCalled();
  });

  it('builds one client from the url and tls and renders through it', async () => {
    const tls = { certificate: '/tls.crt', key: '/tls.key' };
    const plugin = createPlugin({ url: 'https://iac-provisioner.example', tls });
    const rendered = {
      templateSha: 'sha256:1',
      render: false,
      blueprint: { id: 'b', version: '1' },
    };
    mockedClient.prototype.renderTemplate.mockResolvedValue(rendered);

    expect(plugin.setup().isConfigured()).toBe(true);
    const start = plugin.start();
    const request = { provider: 'aws', workflow: 'w', integrations: [] };
    await expect(start.renderTemplate(request)).resolves.toEqual(rendered);

    expect(mockedClient).toHaveBeenCalledTimes(1);
    expect(mockedClient).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://iac-provisioner.example', tls })
    );
    expect(mockedClient.prototype.renderTemplate).toHaveBeenCalledWith(request);
  });

  it('closes the client on stop', () => {
    const plugin = createPlugin({ url: 'https://iac-provisioner.example' });
    mockedClient.prototype.close.mockResolvedValue();

    plugin.stop();

    expect(mockedClient.prototype.close).toHaveBeenCalledTimes(1);
  });
});
