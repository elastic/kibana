/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { actionsConfigMock } from '../actions_config.mock';
import { createAgentAxiosInstance } from './agent_connector_runner';

describe('createAgentAxiosInstance', () => {
  const setup = (response: { body: string; truncated: boolean }) => {
    const execute = jest.fn().mockResolvedValue({ status: 200, headers: {}, ...response });
    const instance = createAgentAxiosInstance({
      runner: { execute } as unknown as Parameters<typeof createAgentAxiosInstance>[0]['runner'],
      connectorId: 'a',
      connectorTypeId: '.jenkins',
      agentPolicyId: 'policy-1',
      configurationUtilities: actionsConfigMock.create(),
    });
    return { execute, instance };
  };

  it('parses the response like a direct request', async () => {
    const { execute, instance } = setup({ body: '{"ok":true}', truncated: false });

    await expect(instance.get('https://jenkins.internal/job')).resolves.toMatchObject({
      status: 200,
      data: { ok: true },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('fails when the agent truncated the response, without suggesting a Kibana setting', async () => {
    const { instance } = setup({ body: '{"ok":', truncated: true });

    const error = await instance.get('https://jenkins.internal/job').catch((e) => e);

    expect(error.message).toContain('too large to return through Elastic Agent');
    // The workflows engine takes this word for a Kibana limit and suggests raising it.
    expect(error.message).not.toContain('maxContentLength');
  });
});
