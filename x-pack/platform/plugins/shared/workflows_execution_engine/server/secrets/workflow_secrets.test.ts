/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stringify } from 'yaml';
import { httpServerMock } from '@kbn/core/server/mocks';
import {
  SECRET_NAME_MAX_LENGTH,
  SecretsUnavailableError,
  SecretValidationError,
} from '@kbn/secrets';
import type { SecretsPluginStart, SecretsResolver } from '@kbn/secrets-plugin/server';
import type { WorkflowYaml } from '@kbn/workflows';
import {
  loadWorkflowSecrets,
  prepareWorkflowSecrets,
  WorkflowSecretsError,
} from './workflow_secrets';

const VALUE = 'sup3r-s3cret-value';

const resolverOf = (result: Partial<Awaited<ReturnType<SecretsResolver['resolve']>>>) => ({
  resolve: jest.fn(async () => ({
    values: new Map<string, string>(),
    missing: [],
    unreadable: [],
    invalid: [],
    ...result,
  })),
});

const prepare = (resolver: SecretsResolver, { names = ['token'], isGlobalWorkflow = false } = {}) =>
  prepareWorkflowSecrets({
    names,
    resolver,
    isGlobalWorkflow: async () => isGlobalWorkflow,
  });

describe('prepareWorkflowSecrets', () => {
  it('returns nothing, and reads nothing, when there are no names', async () => {
    const resolver = resolverOf({});
    const isGlobalWorkflow = jest.fn();

    await expect(prepareWorkflowSecrets({ names: [], resolver, isGlobalWorkflow })).resolves.toBe(
      undefined
    );
    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(isGlobalWorkflow).not.toHaveBeenCalled();
  });

  it('returns the values and a scrubber that knows them', async () => {
    const resolver = resolverOf({ values: new Map([['token', VALUE]]) });

    const secrets = await prepare(resolver);

    expect(resolver.resolve).toHaveBeenCalledWith({ names: ['token'] });
    expect(secrets?.values.get('token')).toBe(VALUE);
    expect(secrets?.scrubber.scrubText(`x ${VALUE}`)).toBe('x [secrets.token]');
  });

  it('refuses a workflow shared across all spaces', async () => {
    const resolver = resolverOf({});

    await expect(prepare(resolver, { isGlobalWorkflow: true })).rejects.toThrow(
      /Workflows shared across all spaces cannot use secrets \("token"\)/
    );
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it('names every missing, unreadable and invalid secret at once, shortened, and no value', async () => {
    const invalid = 'X'.repeat(SECRET_NAME_MAX_LENGTH + 1);
    const resolver = resolverOf({
      values: new Map([['good', VALUE]]),
      missing: ['gone', 'also_gone'],
      unreadable: [{ name: 'broken', message: 'cannot decrypt' }],
      invalid: [invalid],
    });

    const failure = await prepare(resolver, {
      names: ['good', 'gone', 'also_gone', 'broken', invalid],
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WorkflowSecretsError);
    expect(failure).toEqual(
      expect.objectContaining({
        message: expect.stringContaining('"gone", "also_gone"'),
      })
    );
    expect(failure).toEqual(
      expect.objectContaining({ message: expect.stringContaining('"broken"') })
    );
    expect(failure).toEqual(
      expect.objectContaining({
        message: expect.stringContaining(`"${invalid.slice(0, SECRET_NAME_MAX_LENGTH)}…"`),
      })
    );
    expect(failure).toEqual(
      expect.objectContaining({ message: expect.not.stringContaining(VALUE) })
    );
  });

  it.each([
    ['unavailable', new SecretsUnavailableError('Secrets are not available.')],
    ['too many names', new SecretValidationError('Too many secret names.')],
  ])('reports a refused read (%s) as a failure of the run', async (_, refusal) => {
    const resolver: SecretsResolver = {
      resolve: async () => {
        throw refusal;
      },
    };

    const failure = await prepare(resolver).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WorkflowSecretsError);
    expect(failure).toEqual(expect.objectContaining({ message: refusal.message }));
  });

  it('lets another failure through as it is', async () => {
    const resolver: SecretsResolver = {
      resolve: async () => {
        throw new Error('storage is down');
      },
    };

    await expect(prepare(resolver)).rejects.toThrow('storage is down');
  });
});

describe('loadWorkflowSecrets', () => {
  const request = httpServerMock.createKibanaRequest({ spaceId: 'space-1' });
  const workflowRepository = { isGlobalWorkflowRealtime: jest.fn(async () => false) };

  const load = ({
    steps,
    yaml,
    secretsStart,
    spaceId = 'space-1',
    isTestRun = false,
    context = {},
  }: {
    steps: WorkflowYaml['steps'];
    /** The YAML the definition was parsed from, when it is not written as the definition is. */
    yaml?: string;
    secretsStart?: SecretsPluginStart;
    spaceId?: string;
    isTestRun?: boolean;
    context?: Record<string, unknown>;
  }) => {
    const workflowDefinition: WorkflowYaml = {
      version: '1',
      name: 'Test',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps,
    };
    return loadWorkflowSecrets({
      execution: {
        id: 'run-1',
        workflowId: 'workflow-1',
        spaceId,
        workflowDefinition,
        yaml: yaml ?? stringify(workflowDefinition, { aliasDuplicateObjects: false }),
        isTestRun,
        context,
      },
      request,
      secretsStart,
      workflowRepository,
    });
  };

  const startOf = (resolver: SecretsResolver) => ({
    getClient: () => {
      throw new Error('not used');
    },
    getProvidersClient: () => {
      throw new Error('not used');
    },
    getResolver: jest.fn(() => resolver),
  });

  const httpStep = (url: string) => ({ name: 'call', type: 'http', with: { url } });

  it('does nothing for a workflow that does not mention secrets', async () => {
    const secretsStart = startOf(resolverOf({}));

    await expect(load({ steps: [httpStep('https://x')], secretsStart })).resolves.toBe(undefined);
    expect(secretsStart.getResolver).not.toHaveBeenCalled();
  });

  it('reads the secrets for the workload of the run', async () => {
    const secretsStart = startOf(resolverOf({ values: new Map([['token', VALUE]]) }));
    const step = httpStep('https://x/{{ secrets.token }}');

    // The second step shares the `with` object of the first.
    const secrets = await load({ steps: [step, { ...step, name: 'call again' }], secretsStart });

    expect(secrets?.values.get('token')).toBe(VALUE);
    expect(secretsStart.getResolver).toHaveBeenCalledWith({
      request,
      workload: {
        plugin_id: 'workflowsExecutionEngine',
        type: expect.any(String),
        id: 'workflow-1',
        execution_id: 'run-1',
      },
    });
  });

  it('does nothing when secrets are not enabled', async () => {
    await expect(
      load({ steps: [httpStep('{{ secrets.token }}')], secretsStart: undefined })
    ).resolves.toBe(undefined);
    await expect(
      load({ steps: [httpStep('{{ secrets.token | upcase }}')], secretsStart: undefined })
    ).resolves.toBe(undefined);
  });

  it('fails before reading when a secret is used where it is not allowed', async () => {
    const secretsStart = startOf(resolverOf({}));
    const step = { name: 'log', type: 'console', with: { message: '{{ secrets.token }}' } };

    await expect(load({ steps: [step], secretsStart })).rejects.toThrow(
      'Secrets can only be used in the inputs of http steps. They are used in: step "log" (console).'
    );
    expect(secretsStart.getResolver).not.toHaveBeenCalled();
  });

  it('fails before reading when a secret is transformed', async () => {
    const secretsStart = startOf(resolverOf({}));

    await expect(
      load({ steps: [httpStep('{{ secrets.token | upcase }}')], secretsStart })
    ).rejects.toThrow('Secrets can only be used as they are');
    await expect(load({ steps: [httpStep('{{ secrets }}')], secretsStart })).rejects.toThrow(
      'Secrets can only be used as they are'
    );
    expect(secretsStart.getResolver).not.toHaveBeenCalled();
  });

  it('fails before reading when a secret is in a value marked with a YAML anchor', async () => {
    const secretsStart = startOf(resolverOf({}));
    const yaml = [
      'steps:',
      '  - name: call',
      '    type: http',
      '    with: &input',
      "      url: '{{ secrets.token }}'",
    ].join('\n');

    await expect(
      load({ steps: [httpStep('{{ secrets.token }}')], yaml, secretsStart })
    ).rejects.toThrow(
      'Secrets cannot be used in a value marked with a YAML anchor (&name), which an alias can repeat anywhere. They are used in: step "call" (http).'
    );
    expect(secretsStart.getResolver).not.toHaveBeenCalled();
  });

  it('fails before reading when the definition uses secrets otherwise than its YAML', async () => {
    const secretsStart = startOf(resolverOf({}));

    await expect(
      load({
        steps: [httpStep('https://x/{{ secrets.token }}')],
        yaml: stringify({ steps: [httpStep('https://x')] }),
        secretsStart,
      })
    ).rejects.toThrow('The workflow of this run uses secrets that its YAML does not: "token".');
    await expect(
      load({
        steps: [httpStep('https://x/{{ secrets.token | upcase }}')],
        yaml: stringify({ steps: [httpStep('https://x/{{ secrets.token }}')] }),
        secretsStart,
      })
    ).rejects.toThrow(
      'The workflow of this run transforms secrets that its YAML uses as they are.'
    );
    expect(secretsStart.getResolver).not.toHaveBeenCalled();
  });

  it('refuses a debug run that uses secrets before reading them, but not a test run', async () => {
    const secretsStart = startOf(resolverOf({ values: new Map([['token', VALUE]]) }));
    const steps = [httpStep('https://x/{{ secrets.token }}')];

    await expect(
      load({ steps, secretsStart, isTestRun: true, context: { debug: { enabled: true } } })
    ).rejects.toThrow('Workflows that use secrets ("token") cannot run in debug mode yet.');
    expect(secretsStart.getResolver).not.toHaveBeenCalled();

    const secrets = await load({ steps, secretsStart, isTestRun: true });
    expect(secrets?.values.get('token')).toBe(VALUE);
  });

  it('reports every misuse at once', async () => {
    const secretsStart = startOf(resolverOf({}));
    const step = { name: 'log', type: 'console', with: { message: '{{ secrets.a }}' } };

    await expect(
      load({ steps: [step, httpStep('{{ secrets.b | upcase }}')], secretsStart })
    ).rejects.toThrow(/inputs of http steps.*as they are/);
  });

  it('refuses to read secrets for a request of another space than the run', async () => {
    const secretsStart = startOf(resolverOf({}));

    await expect(
      load({ steps: [httpStep('{{ secrets.token }}')], secretsStart, spaceId: 'space-2' })
    ).rejects.toThrow(
      'This run belongs to the space "space-2", but runs in the space "space-1", so it cannot use secrets.'
    );
    expect(secretsStart.getResolver).not.toHaveBeenCalled();
  });

  it('does not check the space of a run without secrets', async () => {
    const secretsStart = startOf(resolverOf({}));

    await expect(
      load({ steps: [httpStep('https://x')], secretsStart, spaceId: 'space-2' })
    ).resolves.toBe(undefined);
  });
});
