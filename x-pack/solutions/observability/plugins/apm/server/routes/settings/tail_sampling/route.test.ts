/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import type { APMRouteHandlerResources } from '../../apm_routes/register_apm_server_routes';
import { LocalTailSamplingControlApi, getTailSamplingControlApi } from './control_api';
import { getPoliciesHash } from './get_policies_hash';
import { tailSamplingRouteRepository } from './route';
import {
  TailSamplingVersionConflictError,
  getTailSamplingStore,
  type StoredTailSampling,
  type TailSamplingStore,
  type TailSamplingToStore,
} from './tail_sampling_store';

jest.mock('./tail_sampling_store', () => ({
  ...jest.requireActual('./tail_sampling_store'),
  getTailSamplingStore: jest.fn(),
}));

/**
 * A mock of the store interface. It keeps one document so the handlers can read back what
 * they wrote, and it applies the same version rule as the saved object store.
 */
function createStoreMock() {
  let doc: StoredTailSampling | undefined;
  let counter = 0;
  const write = (next: Omit<StoredTailSampling, 'version' | 'updatedAt'>) => {
    counter += 1;
    doc = { ...next, version: String(counter), updatedAt: new Date().toISOString() };
    return doc;
  };
  return {
    get: jest.fn(async () => doc),
    save: jest.fn(async (toStore: TailSamplingToStore, version?: string) => {
      if (version !== undefined && version !== doc?.version) {
        throw new TailSamplingVersionConflictError();
      }
      return write(toStore);
    }),
    updatePolicyState: jest.fn(async (policyState, version: string) => {
      if (!doc || version !== doc.version) {
        throw new TailSamplingVersionConflictError();
      }
      return write({ ...doc, policyState });
    }),
  } satisfies TailSamplingStore;
}
jest.mock('./control_api', () => ({
  ...jest.requireActual('./control_api'),
  getTailSamplingControlApi: jest.fn(),
}));

const policies = [
  { name: 'errors', type: 'status_code', status_code: { status_codes: ['ERROR'] } },
  { name: 'rest', type: 'probabilistic', probabilistic: { sampling_percentage: 10 } },
];

const stored: TailSamplingToStore = {
  enabled: true,
  processor: 'tail_sampling',
  config: { policies },
  configHash: 'hash-1',
  policyState: 'synced',
  updatedBy: 'elastic',
};

function getResources(
  overrides: {
    flag?: boolean;
    isDev?: boolean;
    allSpacesWrite?: boolean;
    body?: unknown;
    query?: Record<string, unknown>;
  } = {}
): APMRouteHandlerResources {
  const { flag = true, isDev = true, allSpacesWrite = true, body, query = {} } = overrides;
  const authz = {
    mode: { useRbacForRequest: () => true },
    actions: { api: { get: (operation: string) => `api:${operation}` } },
    checkPrivilegesWithRequest: () => ({
      globally: async () => ({ hasAllRequested: allSpacesWrite }),
    }),
  };
  return {
    isDev,
    plugins: { security: { start: async () => ({ authz }) } },
    context: { core: Promise.resolve({ featureFlags: { getBooleanValue: () => flag } }) },
    logger: loggingSystemMock.createLogger(),
    params: { body, query },
    request: {},
    core: {
      start: async () => ({
        security: { authc: { getCurrentUser: () => ({ username: 'elastic' }) } },
      }),
    },
  } as unknown as APMRouteHandlerResources;
}

describe('tail sampling routes', () => {
  let store: ReturnType<typeof createStoreMock>;

  beforeEach(() => {
    store = createStoreMock();
    (getTailSamplingStore as jest.Mock).mockResolvedValue(store);
    (getTailSamplingControlApi as jest.Mock).mockReturnValue(
      new LocalTailSamplingControlApi(loggingSystemMock.createLogger())
    );
  });

  describe('GET /internal/tail_sampling', () => {
    const route = tailSamplingRouteRepository['GET /internal/tail_sampling'];

    it('returns 404 when the feature flag is off', async () => {
      await expect(route.handler(getResources({ flag: false }))).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('returns the empty state when nothing is saved', async () => {
      expect(await route.handler(getResources())).toEqual({
        saved: false,
        enabled: false,
        processor: 'tail_sampling',
        config: { policies: [] },
        hash: null,
      });
    });

    it('returns the stored state', async () => {
      const saved = await store.save(stored);
      expect(await route.handler(getResources())).toEqual({
        saved: true,
        enabled: true,
        processor: 'tail_sampling',
        config: { policies },
        hash: 'hash-1',
        policyState: 'synced',
        version: saved.version,
        updatedBy: 'elastic',
        updatedAt: saved.updatedAt,
      });
    });

    it.each(['pending', 'failed'] as const)('returns policyState %s', async (policyState) => {
      await store.save({ ...stored, policyState });
      expect(await route.handler(getResources())).toMatchObject({ policyState });
    });

    it('returns a disabled config as saved but not enabled', async () => {
      await store.save({ ...stored, enabled: false });
      expect(await route.handler(getResources())).toMatchObject({ saved: true, enabled: false });
    });

    it('returns a cleared config as nothing saved, with its version for the next save', async () => {
      const cleared = await store.save({
        ...stored,
        enabled: false,
        config: { policies: [] },
        configHash: '',
      });
      expect(await route.handler(getResources())).toEqual({
        saved: false,
        enabled: false,
        processor: 'tail_sampling',
        config: { policies: [] },
        hash: null,
        version: cleared.version,
      });
    });

    it('returns an enabled config with no policies as saved and on, not as cleared', async () => {
      await store.save({ ...stored, enabled: true, config: { policies: [] } });
      expect(await route.handler(getResources())).toMatchObject({
        saved: true,
        enabled: true,
        config: { policies: [] },
      });
    });
  });

  describe('POST /internal/tail_sampling/_validate', () => {
    const route = tailSamplingRouteRepository['POST /internal/tail_sampling/_validate'];
    type ValidateResources = Parameters<typeof route.handler>[0];
    const getValidateResources = (overrides: { flag?: boolean; body: unknown }) =>
      getResources(overrides) as ValidateResources;
    const body = (config: { policies: unknown[] }) => ({
      processor: 'tail_sampling',
      config,
    });

    it('returns 404 when the feature flag is off', async () => {
      await expect(
        route.handler(getValidateResources({ flag: false, body: body({ policies }) }))
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it('returns valid, a hash and no diagnostics or warnings for a valid config', async () => {
      const result = await route.handler(getValidateResources({ body: body({ policies }) }));
      expect(result).toEqual({
        valid: true,
        diagnostics: [],
        warnings: [],
        hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
    });

    it('returns diagnostics and no warnings for an invalid config', async () => {
      const result = await route.handler(
        getValidateResources({ body: body({ policies: [{ name: 'bad', type: 'nope' }] }) })
      );
      expect(result.valid).toBe(false);
      expect(result.diagnostics.length).toBeGreaterThan(0);
      expect(result.warnings).toEqual([]);
    });

    it('writes nothing', async () => {
      await route.handler(getValidateResources({ body: body({ policies }) }));
      expect(await store.get()).toBeUndefined();
    });
  });

  describe('PUT /internal/tail_sampling', () => {
    const route = tailSamplingRouteRepository['PUT /internal/tail_sampling'];
    type SaveResources = Parameters<typeof route.handler>[0];
    const getSaveResources = (overrides: {
      flag?: boolean;
      allSpacesWrite?: boolean;
      body: unknown;
    }) => getResources(overrides) as SaveResources;

    const validHash = getPoliciesHash(policies);
    const saveBody = (extra: Record<string, unknown> = {}) => ({
      processor: 'tail_sampling',
      config: { policies },
      ...extra,
    });
    const getControlApi = () => getTailSamplingControlApi(loggingSystemMock.createLogger());

    it('returns 404 when the feature flag is off', async () => {
      await expect(
        route.handler(getSaveResources({ flag: false, body: saveBody() }))
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it('returns 403 and writes nothing without APM settings write access in all spaces', async () => {
      const apply = jest.spyOn(getControlApi(), 'apply');
      await expect(
        route.handler(getSaveResources({ allSpacesWrite: false, body: saveBody() }))
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(store.save).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    });

    it('saves the config as enabled and returns it', async () => {
      const result = await route.handler(getSaveResources({ body: saveBody() }));
      expect(result).toMatchObject({
        saved: true,
        enabled: true,
        processor: 'tail_sampling',
        config: { policies },
        hash: validHash,
        policyState: 'synced',
        updatedBy: 'elastic',
      });
      expect(await store.get()).toMatchObject({
        enabled: true,
        configHash: validHash,
        policyState: 'synced',
      });
    });

    it('writes pending before the control API call and synced after it', async () => {
      const calls: string[] = [];
      store.save.mockImplementationOnce(async (toStore) => {
        calls.push(`save:${toStore.policyState}`);
        return { ...toStore, version: '1', updatedAt: new Date().toISOString() };
      });
      store.updatePolicyState.mockImplementationOnce(async (policyState) => {
        calls.push(`state:${policyState}`);
        return { ...stored, policyState, version: '2', updatedAt: new Date().toISOString() };
      });
      jest.spyOn(getControlApi(), 'apply').mockImplementation(async () => {
        calls.push('apply');
      });

      await route.handler(getSaveResources({ body: saveBody() }));

      expect(calls).toEqual(['save:pending', 'apply', 'state:synced']);
      expect(store.updatePolicyState).toHaveBeenCalledWith('synced', '1');
    });

    it('keeps the newer document when another save happened during the control API call', async () => {
      jest.spyOn(getControlApi(), 'apply').mockImplementationOnce(async () => {
        await store.save({ ...stored, configHash: 'hash-newer', policyState: 'pending' });
      });
      const result = await route.handler(getSaveResources({ body: saveBody() }));
      expect(result).toMatchObject({ hash: 'hash-newer' });
      expect(await store.get()).toMatchObject({ configHash: 'hash-newer', policyState: 'pending' });
    });

    it('applies the newer config again when a slow call finished after a newer save', async () => {
      const apply = jest.spyOn(getControlApi(), 'apply').mockImplementationOnce(async () => {
        await store.save({ ...stored, configHash: 'hash-newer', policyState: 'pending' });
      });
      await route.handler(getSaveResources({ body: saveBody() }));
      // First our own call, then the config the store holds now.
      expect(apply).toHaveBeenCalledTimes(2);
      expect(apply).toHaveBeenNthCalledWith(1, { policies }, validHash);
      expect(apply).toHaveBeenNthCalledWith(2, stored.config, 'hash-newer');
    });

    it('applies nothing again when the control API call failed', async () => {
      const apply = jest.spyOn(getControlApi(), 'apply').mockImplementationOnce(async () => {
        await store.save({ ...stored, configHash: 'hash-newer', policyState: 'pending' });
        throw new Error('unreachable');
      });
      await route.handler(getSaveResources({ body: saveBody() }));
      expect(apply).toHaveBeenCalledTimes(1);
    });

    it('marks the config failed when applying the newer one again fails', async () => {
      jest
        .spyOn(getControlApi(), 'apply')
        .mockImplementationOnce(async () => {
          await store.save({ ...stored, configHash: 'hash-newer', policyState: 'pending' });
        })
        .mockRejectedValueOnce(new Error('unreachable'));
      const resources = getSaveResources({ body: saveBody() });
      const result = await route.handler(resources);
      expect(result).toMatchObject({ hash: 'hash-newer', policyState: 'failed' });
      expect(resources.logger.warn).toHaveBeenCalledWith(expect.stringContaining('unreachable'));
    });

    it('applies the config through the control API', async () => {
      const apply = jest.spyOn(getControlApi(), 'apply');
      await route.handler(getSaveResources({ body: saveBody() }));
      expect(apply).toHaveBeenCalledWith({ policies }, validHash);
    });

    it('returns 400 and writes nothing when the config is invalid', async () => {
      const apply = jest.spyOn(getControlApi(), 'apply');
      await expect(
        route.handler(
          getSaveResources({
            body: saveBody({ config: { policies: [{ name: 'bad', type: 'nope' }] } }),
          })
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(await store.get()).toBeUndefined();
      expect(apply).not.toHaveBeenCalled();
    });

    it('returns 400 and writes nothing for an empty policy list', async () => {
      const apply = jest.spyOn(getControlApi(), 'apply');
      await expect(
        route.handler(getSaveResources({ body: saveBody({ config: { policies: [] } }) }))
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(store.save).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    });

    it('returns 400 for an empty policy list even when the control API would accept it', async () => {
      // The real control API treats an empty list as a valid enabled config.
      const validate = jest
        .spyOn(getControlApi(), 'validate')
        .mockResolvedValue({ valid: true, diagnostics: [], hash: 'empty' });
      const apply = jest.spyOn(getControlApi(), 'apply');
      await expect(
        route.handler(getSaveResources({ body: saveBody({ config: { policies: [] } }) }))
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(validate).not.toHaveBeenCalled();
      expect(store.save).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    });

    it('saves when the version matches', async () => {
      const first = await store.save(stored);
      const result = await route.handler(
        getSaveResources({ body: saveBody({ version: first.version }) })
      );
      expect(result).toMatchObject({ saved: true, hash: validHash });
      expect(result.version).not.toBe(first.version);
    });

    it('returns 409 and keeps the stored config when the version is stale', async () => {
      const first = await store.save(stored);
      const second = await store.save(stored);
      await expect(
        route.handler(getSaveResources({ body: saveBody({ version: first.version }) }))
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(await store.get()).toEqual(second);
    });

    it('returns 409 when a first save (no version) finds a config that already exists', async () => {
      // The real store creates without overwriting when there is no version, so it conflicts.
      store.save.mockRejectedValueOnce(new TailSamplingVersionConflictError());
      const apply = jest.spyOn(getControlApi(), 'apply');
      await expect(route.handler(getSaveResources({ body: saveBody() }))).rejects.toMatchObject({
        output: { statusCode: 409 },
      });
      expect(apply).not.toHaveBeenCalled();
    });

    it('still saves when the control API call fails, marks it failed and logs a warning', async () => {
      jest.spyOn(getControlApi(), 'apply').mockRejectedValue(new Error('unreachable'));
      const resources = getSaveResources({ body: saveBody() });
      const result = await route.handler(resources);
      expect(result).toMatchObject({ saved: true, enabled: true, policyState: 'failed' });
      expect(await store.get()).toMatchObject({ configHash: validHash, policyState: 'failed' });
      expect(resources.logger.warn).toHaveBeenCalledWith(expect.stringContaining('unreachable'));
    });
  });

  describe('POST /internal/tail_sampling/_disable', () => {
    const route = tailSamplingRouteRepository['POST /internal/tail_sampling/_disable'];
    const getControlApi = () => getTailSamplingControlApi(loggingSystemMock.createLogger());

    it('returns 404 when the feature flag is off', async () => {
      await expect(route.handler(getResources({ flag: false }))).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('returns 403 and changes nothing without APM settings write access in all spaces', async () => {
      await store.save(stored);
      store.save.mockClear();
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      await expect(route.handler(getResources({ allSpacesWrite: false }))).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(store.save).not.toHaveBeenCalled();
      expect(deactivate).not.toHaveBeenCalled();
    });

    it('returns the empty state and does nothing when nothing is saved', async () => {
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      expect(await route.handler(getResources())).toMatchObject({ saved: false, enabled: false });
      expect(deactivate).not.toHaveBeenCalled();
    });

    it('does nothing when sampling is already off', async () => {
      const disabled = await store.save({ ...stored, enabled: false });
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      expect(await route.handler(getResources())).toMatchObject({
        enabled: false,
        version: disabled.version,
      });
      expect(deactivate).not.toHaveBeenCalled();
    });

    it('turns sampling off, keeps the config and deactivates', async () => {
      await store.save(stored);
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      const result = await route.handler(getResources());
      expect(result).toMatchObject({
        saved: true,
        enabled: false,
        config: { policies },
        hash: 'hash-1',
      });
      expect(await store.get()).toMatchObject({
        enabled: false,
        config: { policies },
        policyState: 'synced',
      });
      expect(deactivate).toHaveBeenCalledTimes(1);
    });

    it('writes pending before the control API call', async () => {
      await store.save(stored);
      jest.spyOn(getControlApi(), 'deactivate').mockImplementation(async () => {
        expect(await store.get()).toMatchObject({ enabled: false, policyState: 'pending' });
      });
      await route.handler(getResources());
      expect(store.updatePolicyState).toHaveBeenCalledWith('synced', expect.any(String));
    });

    it('applies the newer config again when a slow deactivate finished after a newer save', async () => {
      await store.save(stored);
      jest.spyOn(getControlApi(), 'deactivate').mockImplementationOnce(async () => {
        // Someone saves a new config while deactivate is still running.
        await store.save({ ...stored, configHash: 'hash-newer', policyState: 'pending' });
      });
      const apply = jest.spyOn(getControlApi(), 'apply');
      await route.handler(getResources());
      expect(apply).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenCalledWith(stored.config, 'hash-newer');
    });

    it('still disables when the control API call fails, marks it failed and logs a warning', async () => {
      await store.save(stored);
      jest.spyOn(getControlApi(), 'deactivate').mockRejectedValue(new Error('unreachable'));
      const resources = getResources();
      expect(await route.handler(resources)).toMatchObject({ enabled: false });
      expect(await store.get()).toMatchObject({ enabled: false, policyState: 'failed' });
      expect(resources.logger.warn).toHaveBeenCalledWith(expect.stringContaining('unreachable'));
    });
  });

  describe('DELETE /internal/tail_sampling', () => {
    const route = tailSamplingRouteRepository['DELETE /internal/tail_sampling'];
    const getControlApi = () => getTailSamplingControlApi(loggingSystemMock.createLogger());
    const saveRoute = tailSamplingRouteRepository['PUT /internal/tail_sampling'];
    type SaveResources = Parameters<typeof saveRoute.handler>[0];
    const getSaveResources = (body: unknown) => getResources({ body }) as SaveResources;

    it('returns 404 when the feature flag is off', async () => {
      await expect(route.handler(getResources({ flag: false }))).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('returns 403 and changes nothing without APM settings write access in all spaces', async () => {
      await store.save(stored);
      store.save.mockClear();
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      await expect(route.handler(getResources({ allSpacesWrite: false }))).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(store.save).not.toHaveBeenCalled();
      expect(deactivate).not.toHaveBeenCalled();
    });

    it('returns the empty state and does nothing when nothing is saved', async () => {
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      expect(await route.handler(getResources())).toMatchObject({ saved: false, enabled: false });
      expect(deactivate).not.toHaveBeenCalled();
      expect(store.save).not.toHaveBeenCalled();
    });

    it('does nothing when the config is already cleared', async () => {
      await store.save({ ...stored, enabled: false, config: { policies: [] }, configHash: '' });
      store.save.mockClear();
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      expect(await route.handler(getResources())).toMatchObject({ saved: false });
      expect(deactivate).not.toHaveBeenCalled();
      expect(store.save).not.toHaveBeenCalled();
    });

    it('returns 409 and keeps the config when the version is stale', async () => {
      await store.save(stored);
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      await expect(
        route.handler(getResources({ query: { version: 'stale' } }))
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(await store.get()).toMatchObject({ enabled: true, config: { policies } });
      expect(deactivate).not.toHaveBeenCalled();
    });

    it('turns sampling off, deactivates and keeps the document as a cleared config', async () => {
      const saved = await store.save(stored);
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      const result = await route.handler(getResources({ query: { version: saved.version } }));
      const cleared = await store.get();
      expect(cleared).toMatchObject({
        enabled: false,
        config: { policies: [] },
        policyState: 'synced',
      });
      expect(result).toEqual({
        saved: false,
        enabled: false,
        processor: 'tail_sampling',
        config: { policies: [] },
        hash: null,
        version: cleared?.version,
      });
      expect(deactivate).toHaveBeenCalledTimes(1);
    });

    it('writes the disabled state with the policies before the control API call', async () => {
      await store.save(stored);
      jest.spyOn(getControlApi(), 'deactivate').mockImplementation(async () => {
        expect(await store.get()).toMatchObject({
          enabled: false,
          policyState: 'pending',
          config: { policies },
        });
      });
      await route.handler(getResources());
      expect(await store.get()).toMatchObject({ config: { policies: [] } });
    });

    it('lets the next first save replace the cleared config using its version', async () => {
      await store.save(stored);
      const { version } = await route.handler(getResources());
      expect(
        await saveRoute.handler(
          getSaveResources({ processor: 'tail_sampling', config: { policies }, version })
        )
      ).toMatchObject({ saved: true, enabled: true, config: { policies } });
    });

    it('turns sampling off again when an older save finishes applying after the clear', async () => {
      await store.save(stored);
      const current = await store.get();
      let finishApply: () => void = () => {};
      jest.spyOn(getControlApi(), 'apply').mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishApply = resolve;
          })
      );
      // A save starts and waits in the control API call.
      const pendingSave = saveRoute.handler(
        getSaveResources({
          processor: 'tail_sampling',
          config: { policies },
          version: current?.version,
        })
      );
      await new Promise((resolve) => setImmediate(resolve));
      // Meanwhile the config is cleared.
      await route.handler(getResources());
      const deactivate = jest.spyOn(getControlApi(), 'deactivate');
      // The older save's apply finishes last.
      finishApply();
      await pendingSave;
      expect(deactivate).toHaveBeenCalled();
      expect(await store.get()).toMatchObject({ enabled: false, config: { policies: [] } });
    });

    it('keeps the config, disabled and failed, when the control API call fails', async () => {
      await store.save(stored);
      jest.spyOn(getControlApi(), 'deactivate').mockRejectedValue(new Error('unreachable'));
      const resources = getResources();
      expect(await route.handler(resources)).toMatchObject({
        saved: true,
        enabled: false,
        policyState: 'failed',
        config: { policies },
      });
      expect(await store.get()).toMatchObject({
        enabled: false,
        policyState: 'failed',
        config: { policies },
      });
      expect(resources.logger.warn).toHaveBeenCalledWith(expect.stringContaining('unreachable'));
    });

    it('keeps a newer save made during the call and applies it again', async () => {
      await store.save(stored);
      jest.spyOn(getControlApi(), 'deactivate').mockImplementationOnce(async () => {
        // Someone saves a new config while deactivate is still running.
        await store.save({ ...stored, configHash: 'hash-newer', policyState: 'pending' });
      });
      const apply = jest.spyOn(getControlApi(), 'apply');
      expect(await route.handler(getResources())).toMatchObject({ saved: true, enabled: true });
      expect(await store.get()).toMatchObject({ configHash: 'hash-newer' });
      expect(apply).toHaveBeenCalledWith(stored.config, 'hash-newer');
    });
  });

  describe('POST /internal/tail_sampling/_local_control_api/<mode> (development only)', () => {
    const fail =
      tailSamplingRouteRepository['POST /internal/tail_sampling/_local_control_api/fail'];
    const ok = tailSamplingRouteRepository['POST /internal/tail_sampling/_local_control_api/ok'];
    const save = tailSamplingRouteRepository['PUT /internal/tail_sampling'];
    type SaveResources = Parameters<typeof save.handler>[0];
    const getSaveResources = (overrides: { body: unknown }) =>
      getResources(overrides) as SaveResources;

    it('returns 404 when the feature flag is off', async () => {
      await expect(fail.handler(getResources({ flag: false }))).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('returns 404 when Kibana does not run in dev mode, even with the feature flag on', async () => {
      await expect(fail.handler(getResources({ isDev: false }))).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('returns 404 when a real control API is configured, because only the local one can be switched', async () => {
      (getTailSamplingControlApi as jest.Mock).mockReturnValue({
        validate: jest.fn(),
        apply: jest.fn(),
        deactivate: jest.fn(),
        getStatus: jest.fn(),
      });
      await expect(fail.handler(getResources())).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('makes the next save end with policyState "failed", and "ok" brings it back', async () => {
      expect(await fail.handler(getResources())).toEqual({ mode: 'fail' });
      const failed = await save.handler(
        getSaveResources({ body: { processor: 'tail_sampling', config: { policies } } })
      );
      expect(failed).toMatchObject({ enabled: true, policyState: 'failed' });

      expect(await ok.handler(getResources())).toEqual({ mode: 'ok' });
      const fixed = await save.handler(
        getSaveResources({
          body: { processor: 'tail_sampling', config: { policies }, version: failed.version },
        })
      );
      expect(fixed).toMatchObject({ policyState: 'synced' });
    });
  });
});
