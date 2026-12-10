/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import {
  AI_INDEX_RUN_SETTINGS_PATH,
  AI_INDEX_RUN_SETTINGS_PAUSE_PATH,
  AI_INDEX_RUN_SETTINGS_RESUME_PATH,
  AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import {
  RunSettingsValidationError,
  RunSettingsWorkflowNotFoundError,
} from '../run_settings/errors';
import type { RunSettingsService } from '../run_settings/service';
import { registerRunSettingsRoutes } from './run_settings';

interface Registered {
  config: { security: { authz: { requiredPrivileges: string[]; extendedPrivileges?: string[] } } };
  handler: RequestHandler;
  validate: { request?: { body?: { validate: (value: unknown) => unknown } } };
}

describe('run settings routes', () => {
  let routes: Record<string, Registered>;
  let service: jest.Mocked<RunSettingsService>;
  const response = httpServerMock.createResponseFactory();

  beforeEach(() => {
    routes = {};
    jest.clearAllMocks();
    service = {
      get: jest.fn().mockResolvedValue({ budget: 'normal' }),
      put: jest.fn().mockResolvedValue({ budget: 'heavy', warnings: [] }),
      dryRun: jest.fn().mockResolvedValue({ overwrites: [] }),
      setWorkflowSchedule: jest.fn().mockResolvedValue({ budget: 'custom' }),
      pause: jest.fn().mockResolvedValue({ pause: { paused: true } }),
      resume: jest.fn().mockResolvedValue({ pause: { paused: false } }),
    } as unknown as jest.Mocked<RunSettingsService>;
    const create = (method: string) => (config: Registered['config'] & { path: string }) => ({
      addVersion: (
        versionConfig: { validate: Registered['validate'] },
        handler: RequestHandler
      ) => {
        routes[`${method}:${config.path}`] = {
          config,
          handler,
          validate: versionConfig.validate,
        };
      },
    });
    registerRunSettingsRoutes({
      router: {
        versioned: { get: create('GET'), put: create('PUT'), post: create('POST') },
      } as unknown as IRouter,
      logger: loggingSystemMock.createLogger(),
      getRunSettingsService: () => service,
      getSpaces: async () => undefined,
      isMemoryEnabled: async () => true,
    });
  });

  const call = (key: string, request: Record<string, unknown>) =>
    routes[key].handler(
      {
        core: Promise.resolve({
          uiSettings: { client: { get: async () => true } },
        }),
      } as never,
      httpServerMock.createKibanaRequest(request),
      response
    );

  it('needs Context Engine write and the workflows update privilege to change anything', () => {
    for (const key of [
      `PUT:${AI_INDEX_RUN_SETTINGS_PATH}`,
      `PUT:${AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH}`,
      `POST:${AI_INDEX_RUN_SETTINGS_PAUSE_PATH}`,
      `POST:${AI_INDEX_RUN_SETTINGS_RESUME_PATH}`,
    ]) {
      expect(routes[key].config.security.authz.requiredPrivileges).toEqual([
        apiPrivileges.writeContextEngine,
        WorkflowsManagementApiActions.update,
      ]);
    }
    expect(
      routes[`GET:${AI_INDEX_RUN_SETTINGS_PATH}`].config.security.authz.requiredPrivileges
    ).toEqual([apiPrivileges.readContextEngine]);
  });

  it('returns the run settings', async () => {
    await call(`GET:${AI_INDEX_RUN_SETTINGS_PATH}`, { params: { aiIndexId: 'support' } });

    expect(service.get).toHaveBeenCalledWith(
      expect.objectContaining({ aiIndexId: 'support', memoryEnabled: true })
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { budget: 'normal' } });
  });

  it('applies a PUT, or only lists what it would overwrite with dry_run', async () => {
    const body = { budget: 'heavy' };
    await call(`PUT:${AI_INDEX_RUN_SETTINGS_PATH}`, {
      params: { aiIndexId: 'support' },
      query: {},
      body,
    });
    expect(service.put).toHaveBeenCalled();
    expect(service.dryRun).not.toHaveBeenCalled();

    await call(`PUT:${AI_INDEX_RUN_SETTINGS_PATH}`, {
      params: { aiIndexId: 'support' },
      query: { dry_run: true },
      body,
    });
    expect(service.dryRun).toHaveBeenCalledTimes(1);
    expect(response.ok).toHaveBeenLastCalledWith({ body: { overwrites: [] } });
  });

  it('pauses and resumes as the caller, recording who did it', async () => {
    const ctx = {
      core: Promise.resolve({
        uiSettings: { client: { get: async () => true } },
        security: { authc: { getCurrentUser: () => ({ username: 'ana' }) } },
      }),
    } as never;
    for (const [key, method] of [
      [`POST:${AI_INDEX_RUN_SETTINGS_PAUSE_PATH}`, service.pause],
      [`POST:${AI_INDEX_RUN_SETTINGS_RESUME_PATH}`, service.resume],
    ] as const) {
      await routes[key].handler(
        ctx,
        httpServerMock.createKibanaRequest({ params: { aiIndexId: 'support' } }),
        response
      );
      expect(method).toHaveBeenCalledWith(
        expect.objectContaining({ aiIndexId: 'support', userName: 'ana' })
      );
    }
  });

  it('changes the schedule of one automation', async () => {
    await call(`PUT:${AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH}`, {
      params: { aiIndexId: 'support', workflowId: 'wf-1' },
      body: { interval: '6h' },
    });

    expect(service.setWorkflowSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'wf-1', interval: '6h' })
    );
  });

  it('answers 400 for a request it cannot apply and 404 for what does not exist', async () => {
    service.put.mockRejectedValueOnce(new RunSettingsValidationError('nope'));
    await call(`PUT:${AI_INDEX_RUN_SETTINGS_PATH}`, {
      params: { aiIndexId: 'support' },
      query: {},
      body: {},
    });
    expect(response.badRequest).toHaveBeenCalledWith({ body: { message: 'nope' } });

    service.get.mockRejectedValueOnce(new AiIndexNotFoundError('support'));
    await call(`GET:${AI_INDEX_RUN_SETTINGS_PATH}`, { params: { aiIndexId: 'support' } });
    service.setWorkflowSchedule.mockRejectedValueOnce(new RunSettingsWorkflowNotFoundError('wf'));
    await call(`PUT:${AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH}`, {
      params: { aiIndexId: 'support', workflowId: 'wf' },
      body: { interval: '6h' },
    });
    expect(response.notFound).toHaveBeenCalledTimes(2);
  });

  it('validates the body, with bounded intervals', () => {
    const { body } = routes[`PUT:${AI_INDEX_RUN_SETTINGS_PATH}`].validate.request!;
    expect(() => body!.validate({ budget: 'heavy' })).not.toThrow();
    expect(() =>
      body!.validate({ knobs: { learn_every: '6h', tidy_up: { mode: 'apply' } } })
    ).not.toThrow();
    expect(() => body!.validate({ budget: 'huge' })).toThrow();
    expect(() => body!.validate({ knobs: { learn_every: 'x'.repeat(100) } })).toThrow();
  });
});
