/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  coreMock,
  loggingSystemMock,
  savedObjectsClientMock,
  uiSettingsServiceMock,
} from '@kbn/core/server/mocks';
import { SPACES_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import { createFleetStartContractMock } from '@kbn/fleet-plugin/server/mocks';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
} from '@kbn/alertzero-common';
import {
  WORKER_REQUIRED_DEPENDENCIES,
  createWarnThrottle,
  createWorkerDependencyEvaluation,
  createWorkerDependencyEvaluators,
  type WorkerDependencyEvaluators,
  type WorkerDependencyStatus,
} from './worker_dependencies';

const COVERAGE = SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID;
const FORENSICS = SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID;
const POLICY_TYPE = 'ingest-package-policies';
const HAS_PRIVILEGES_ERROR =
  'security_exception: missing authentication credentials for REST request [/_security/user/_has_privileges]';

describe('WORKER_REQUIRED_DEPENDENCIES', () => {
  it('registers Rule Coverage and Endpoint Forensics only', () => {
    expect(WORKER_REQUIRED_DEPENDENCIES).toEqual({
      [COVERAGE]: ['context_engine'],
      [FORENSICS]: ['context_engine', 'elastic_defend'],
    });
  });
});

describe('createWorkerDependencyEvaluators', () => {
  it.each([
    [true, 'satisfied'],
    [false, 'missing'],
  ])('reads contextEngine:enabled = %s as %s in the given space', async (value, expected) => {
    const coreStart = coreMock.createStart();
    const soClient = savedObjectsClientMock.create();
    const uiSettings = uiSettingsServiceMock.createClient();
    coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(soClient);
    coreStart.uiSettings.asScopedToClient.mockReturnValue(uiSettings);
    uiSettings.get.mockResolvedValue(value);
    const { context_engine: evaluate } = createWorkerDependencyEvaluators({
      getCoreStart: () => coreStart,
      getFleet: () => undefined,
    });

    await expect(evaluate('space-a')).resolves.toBe(expected);
    expect(soClient.asScopedToNamespace).toHaveBeenCalledWith('space-a');
    expect(uiSettings.get).toHaveBeenCalledWith(CONTEXT_ENGINE_ENABLED_SETTING_ID);
  });

  describe('elastic_defend on a secured stack', () => {
    /**
     * An internal client that keeps the Spaces extension rejects a find with `namespaces` the way
     * a credential-less request does; only a client built without that extension can answer it.
     */
    const createSecuredCore = (total: number) => {
      const coreStart = coreMock.createStart();
      const keepsSpacesExtension = savedObjectsClientMock.create();
      const withoutSpacesExtension = savedObjectsClientMock.create();
      keepsSpacesExtension.asScopedToNamespace.mockReturnValue(keepsSpacesExtension);
      keepsSpacesExtension.find.mockRejectedValue(new Error(HAS_PRIVILEGES_ERROR));
      withoutSpacesExtension.find.mockResolvedValue({ total } as never);
      coreStart.savedObjects.getUnsafeInternalClient.mockImplementation(
        ({ excludedExtensions } = {}) =>
          excludedExtensions?.includes(SPACES_EXTENSION_ID)
            ? withoutSpacesExtension
            : keepsSpacesExtension
      );
      return { coreStart, keepsSpacesExtension, withoutSpacesExtension };
    };

    // Fleet's `list` is a find that only passes `namespaces` when space awareness is on.
    const createFleet = (spaceAware: boolean) => {
      const fleet = createFleetStartContractMock();
      fleet.packagePolicyService.list.mockImplementation(
        (client, { spaceId }) =>
          client.find({
            type: POLICY_TYPE,
            ...(spaceAware && { namespaces: [spaceId ?? ''] }),
          }) as never
      );
      return fleet;
    };

    it.each([
      [1, true, 'satisfied'],
      [0, true, 'missing'],
      [1, false, 'satisfied'],
    ])(
      'reads %s endpoint policies (space aware: %s) as %s, scoped to the space',
      async (total, spaceAware, expected) => {
        const { coreStart, withoutSpacesExtension } = createSecuredCore(total);
        const fleet = createFleet(spaceAware);
        const { elastic_defend: evaluate } = createWorkerDependencyEvaluators({
          getCoreStart: () => coreStart,
          getFleet: () => fleet,
        });

        await expect(evaluate('space-a')).resolves.toBe(expected);
        expect(fleet.packagePolicyService.list).toHaveBeenCalledWith(
          withoutSpacesExtension,
          expect.objectContaining({
            kuery: 'ingest-package-policies.package.name:endpoint',
            perPage: 1,
            spaceId: 'space-a',
          })
        );
        expect(withoutSpacesExtension.find).toHaveBeenCalledWith(
          spaceAware ? { type: POLICY_TYPE, namespaces: ['space-a'] } : { type: POLICY_TYPE }
        );
      }
    );

    it('control: the scoping the evaluator replaced reaches find and is rejected', async () => {
      const { coreStart, keepsSpacesExtension } = createSecuredCore(1);
      const oldClient = coreStart.savedObjects.getUnsafeInternalClient().asScopedToNamespace('a');

      await expect(
        createFleet(true).packagePolicyService.list(oldClient, { spaceId: 'a' })
      ).rejects.toThrow('_has_privileges');
      expect(keepsSpacesExtension.find).toHaveBeenCalledWith({
        type: POLICY_TYPE,
        namespaces: ['a'],
      });
    });
  });
});

const create = (
  statuses: Partial<Record<keyof WorkerDependencyEvaluators, WorkerDependencyStatus | Error>>
) => {
  const logger = loggingSystemMock.createLogger();
  const run = (id: keyof WorkerDependencyEvaluators) =>
    jest.fn(async () => {
      const status = statuses[id] ?? 'satisfied';
      if (status instanceof Error) throw status;
      return status;
    });
  const evaluators = {
    context_engine: run('context_engine'),
    elastic_defend: run('elastic_defend'),
  };
  return { evaluators, logger, spaceId: 'default' };
};

describe('createWorkerDependencyEvaluation', () => {
  it.each([
    ['answers unknown', 'unknown' as const, 'could not be determined'],
    ['rejects', new Error('fleet down'), 'fleet down'],
  ])(
    'reports a dependency that %s as unknown beside a definite missing, and warns once',
    async (_, outcome, fragment) => {
      const { evaluators, logger, spaceId } = create({
        context_engine: 'missing',
        elastic_defend: outcome,
      });
      const evaluation = createWorkerDependencyEvaluation({ evaluators, spaceId, logger });

      await expect(evaluation.checkWorker(FORENSICS)).resolves.toEqual({
        missing: ['context_engine'],
        unknown: ['elastic_defend'],
      });
      await evaluation.checkWorker(FORENSICS);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`"elastic_defend" in space "default".*${fragment}`))
      );
    }
  );

  it('runs each evaluator once per evaluation, shared by every Worker, and again for a new one', async () => {
    const { evaluators, logger, spaceId } = create({ context_engine: 'missing' });
    const evaluation = createWorkerDependencyEvaluation({ evaluators, spaceId, logger });

    await Promise.all([evaluation.checkWorker(COVERAGE), evaluation.checkWorker(FORENSICS)]);
    await evaluation.checkWorker(SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID);
    expect(evaluators.context_engine).toHaveBeenCalledTimes(1);
    expect(evaluators.elastic_defend).toHaveBeenCalledTimes(1);

    evaluators.context_engine.mockResolvedValue('satisfied');
    const next = createWorkerDependencyEvaluation({ evaluators, spaceId, logger });
    await expect(next.checkWorker(COVERAGE)).resolves.toEqual({ missing: [], unknown: [] });
    expect(evaluators.context_engine).toHaveBeenCalledTimes(2);
  });
});

describe('createWarnThrottle', () => {
  it('allows one warning per key per interval and drops expired keys', () => {
    let time = 0;
    const shouldWarn = createWarnThrottle(1000, () => time);

    expect(shouldWarn('a')).toBe(true);
    expect(shouldWarn('a')).toBe(false);
    time = 500;
    expect(shouldWarn('b')).toBe(true);
    time = 1000; // `a` expires, `b` does not
    expect(shouldWarn('a')).toBe(true);
    expect(shouldWarn.size).toBe(2);
    time = 5000; // both expired and never revisited
    expect(shouldWarn('c')).toBe(true);
    expect(shouldWarn.size).toBe(1);
  });

  it('keeps at most maxKeys, dropping the oldest first', () => {
    const shouldWarn = createWarnThrottle(1_000_000, () => 0, 3);

    ['a', 'b', 'c', 'd'].forEach((key) => expect(shouldWarn(key)).toBe(true));

    expect(shouldWarn.size).toBe(3);
    expect(shouldWarn('d')).toBe(false);
    expect(shouldWarn('a')).toBe(true); // evicted, so it may warn again
  });

  it('throttles only the warning: the dependency is read on every evaluation', async () => {
    const { evaluators, logger, spaceId } = create({ elastic_defend: 'unknown' });
    const shouldWarn = createWarnThrottle(60_000, () => 0);

    for (let call = 0; call < 3; call++) {
      await createWorkerDependencyEvaluation({
        evaluators,
        spaceId,
        logger,
        shouldWarn,
      }).checkWorker(FORENSICS);
    }

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(evaluators.elastic_defend).toHaveBeenCalledTimes(3);
  });
});
