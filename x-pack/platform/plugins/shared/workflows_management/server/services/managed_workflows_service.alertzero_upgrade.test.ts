/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { getManagedWorkflowDefinition } from '@kbn/workflows/managed';
import type { ManagedWorkflowDefinition, ManagedWorkflowId } from '@kbn/workflows/managed';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { ManagedWorkflowsService } from './managed_workflows_service';
import type { WorkflowCrudDeps } from './types';
import { WorkflowCrudService } from './workflow_crud_service';
import type { WorkflowProperties } from '../storage/workflow_storage';

/**
 * Pre-guard AlertZero workers upgrade across restarts. The registry holds old definitions for the
 * first start only; the managed and CRUD services are real, over one in-memory workflow index.
 */

let mockRegistryOverride: ManagedWorkflowDefinition[] | null = null;

jest.mock('@kbn/workflows/managed', () => {
  const actual = jest.requireActual('@kbn/workflows/managed');
  return {
    ...actual,
    getManagedWorkflowDefinition: (id: string) =>
      mockRegistryOverride
        ? mockRegistryOverride.find((definition) => definition.id === id)
        : actual.getManagedWorkflowDefinition(id),
    getManagedWorkflowDefinitions: () =>
      mockRegistryOverride ?? actual.getManagedWorkflowDefinitions(),
  };
});

const PLUGIN_ID = 'alertzero';
const SPACE_ID = 'default';
const ACCOUNT_ID = 'service-account-a';
const COVERAGE_ID = 'system-security-detection-rule-coverage' as ManagedWorkflowId;
const ENDPOINT_ID = 'system-security-forensics-endpoint-analysis' as ManagedWorkflowId;
const GUARD_STEPS = [
  'check_worker_dependencies',
  'report_worker_blocked',
  'fail_dependency_missing',
];

const COVERAGE_VALUES = {
  settingsVersion: 3,
  autonomyLevel: 'assisted',
  serviceAccountId: ACCOUNT_ID,
  scheduleInterval: '3h',
  extras: { lookbackDays: 30, maxGapsPerRun: 2 },
};
const ENDPOINT_VALUES = {
  settingsVersion: 3,
  autonomyLevel: 'supervised',
  serviceAccountId: ACCOUNT_ID,
};

const docId = (definitionId: string) => `${definitionId}-${SPACE_ID}`;
const target = { spaceId: SPACE_ID, workflowIdSuffix: SPACE_ID };
const guardRegex = new RegExp(
  `  # Worker dependency guard[\\s\\S]*?(?=  - name: (?!${GUARD_STEPS.join('|')}))`
);
const preGuard = (id: ManagedWorkflowId, version: number): ManagedWorkflowDefinition => {
  const current = getManagedWorkflowDefinition(id);
  if (!current?.yamlTemplate) throw new Error(`Missing template for ${id}`);
  const { yamlTemplate } = current;
  return {
    ...current,
    version,
    yamlTemplate: (values) => yamlTemplate(values).replace(guardRegex, ''),
  };
};

interface StoredDocument {
  source: WorkflowProperties;
  seqNo: number;
}

type Query = Record<string, unknown>;

const matches = (source: Record<string, unknown>, id: string, query: Query): boolean => {
  const [[kind, body]] = Object.entries(query) as Array<[string, any]>;
  switch (kind) {
    case 'match_all':
      return true;
    case 'ids':
      return (body.values as string[]).includes(id);
    case 'term': {
      const [[field, expected]] = Object.entries(body) as Array<[string, any]>;
      return source[field] === (expected?.value ?? expected);
    }
    case 'exists':
      return source[body.field] != null;
    case 'bool': {
      const must: Query[] = [body.must ?? []].flat();
      const mustNot: Query[] = [body.must_not ?? []].flat();
      const filter: Query[] = [body.filter ?? []].flat();
      const should: Query[] = [body.should ?? []].flat();
      const minimumShould = body.minimum_should_match ?? (should.length > 0 ? 1 : 0);
      return (
        [...must, ...filter].every((q) => matches(source, id, q)) &&
        mustNot.every((q) => !matches(source, id, q)) &&
        should.filter((q) => matches(source, id, q)).length >= minimumShould
      );
    }
    default:
      throw new Error(`The in-memory workflow index does not support a '${kind}' query`);
  }
};

const createWorkflowIndex = () => {
  const documents = new Map<string, StoredDocument>();
  let seqNo = 0;
  const write = jest.fn();
  const client = {
    search: async ({ query }: { query: Query }) => ({
      timed_out: false,
      hits: {
        hits: [...documents]
          .filter(([id, { source }]) => matches({ ...source }, id, query))
          .map(([id, stored]) => ({
            _id: id,
            _source: structuredClone(stored.source),
            _seq_no: stored.seqNo,
            _primary_term: 1,
          })),
      },
    }),
    index: async ({
      id,
      document,
      op_type: opType,
      if_seq_no: ifSeqNo,
    }: {
      id: string;
      document: WorkflowProperties;
      op_type?: string;
      if_seq_no?: number;
    }) => {
      const existing = documents.get(id);
      if ((opType === 'create' && existing) || (ifSeqNo != null && existing?.seqNo !== ifSeqNo)) {
        throw Object.assign(new Error(`version_conflict_engine_exception for ${id}`), {
          meta: { statusCode: 409 },
          statusCode: 409,
        });
      }
      seqNo += 1;
      documents.set(id, { source: structuredClone(document), seqNo });
      write(id);
      return { _seq_no: seqNo, _primary_term: 1 };
    },
  };
  return { documents, client, write };
};

const createBindings = () => {
  const bound = new Map<string, string>();
  const bindWorkload = jest.fn(
    async (_request: unknown, { workloadId, serviceAccountId }: Record<string, string>) => {
      bound.set(workloadId, serviceAccountId);
      return { serviceAccountId };
    }
  );
  const bindings = {
    isEnabled: () => true,
    getWorkloadBinding: async ({ workloadId }: { workloadId: string }) =>
      bound.has(workloadId) ? { serviceAccountId: bound.get(workloadId) } : null,
    bindWorkload,
    unbindWorkload: jest.fn(),
  };
  return { bound, bindWorkload, bindings };
};

describe('ManagedWorkflowsService upgrade of AlertZero workers installed before the guard', () => {
  const index = createWorkflowIndex();
  const { bound, bindWorkload, bindings } = createBindings();
  const bulkUnscheduleWorkflowTasks = jest.fn().mockResolvedValue(undefined);

  /** One Kibana start: fresh services over the same index and bindings. */
  const start = () => {
    const core = coreMock.createStart();
    jest.mocked(core.elasticsearch.client.asScoped).mockReturnValue({
      asCurrentUser: {
        security: { hasPrivileges: jest.fn().mockResolvedValue({ has_all_requested: true }) },
      },
    } as never);
    const deps = {
      getSpaceId: () => SPACE_ID,
      getServiceAccountBindings: () => bindings,
      logger: loggerMock.create(),
      workflowStorage: { getClient: () => index.client },
      getSecurity: () => securityMock.createStart(),
      getTaskScheduler: () => ({ bulkUnscheduleWorkflowTasks }),
      validationService: {
        getWorkflowZodSchema: jest.fn().mockResolvedValue({
          parse: (value: unknown) => value,
          safeParse: (value: unknown) => ({ success: true, data: value }),
        }),
      },
      getCoreStart: () => core,
      changeHistoryService: {
        isInitialized: () => false,
        asScoped: jest.fn(),
        asSystemUser: jest.fn(),
      },
      workflowExecutionsDataClient: {},
      stepExecutionsDataClient: {},
      executionQueryService: {},
      secretsEnabled: false,
    } as unknown as WorkflowCrudDeps;
    return new ManagedWorkflowsService({
      crudService: new WorkflowCrudService(deps),
      workflowsExecutionEngine: {} as WorkflowsExecutionEnginePluginStart,
      logger: loggerMock.create(),
      retryDelayMs: 0,
    });
  };

  const stored = (id: string): WorkflowProperties => {
    const document = index.documents.get(docId(id));
    if (!document) throw new Error(`Missing ${id}`);
    return document.source;
  };
  const stepNames = (id: string): string[] =>
    (stored(id).definition?.steps ?? []).map(({ name }) => name);

  /** What an upgrade or restart must leave alone. */
  const identity = (id: string) => {
    const { managedTemplateValues, workflowUid, created_at: createdAt, definition } = stored(id);
    return {
      managedTemplateValues,
      workflowUid,
      createdAt,
      runAs: definition?.settings?.run_as,
      schedule: definition?.triggers?.find(({ type }) => type === 'scheduled'),
      binding: bound.get(docId(id)),
    };
  };

  it('upgrades, disables and keeps off the old workers across restarts', async () => {
    // First start: the registry holds the pre-guard workers.
    mockRegistryOverride = [preGuard(COVERAGE_ID, 6), preGuard(ENDPOINT_ID, 7)];
    const installer = httpServerMock.createKibanaRequest();
    const firstStart = start();
    await firstStart.installManagedWorkflow(
      COVERAGE_ID,
      { ...target, values: COVERAGE_VALUES },
      PLUGIN_ID,
      installer
    );
    await firstStart.installManagedWorkflow(
      ENDPOINT_ID,
      { ...target, values: ENDPOINT_VALUES },
      PLUGIN_ID,
      installer
    );
    // Installed workers start off; an admin turns Rule Coverage on.
    const coverage = index.documents.get(docId(COVERAGE_ID))!;
    coverage.source = {
      ...coverage.source,
      enabled: true,
      yaml: coverage.source.yaml.replace('enabled: false', 'enabled: true'),
      definition: { ...coverage.source.definition!, enabled: true },
    };
    mockRegistryOverride = null;
    const before = { [COVERAGE_ID]: identity(COVERAGE_ID), [ENDPOINT_ID]: identity(ENDPOINT_ID) };
    expect(stored(COVERAGE_ID)).toMatchObject({ managedVersion: 6, enabled: true });
    expect(stored(ENDPOINT_ID)).toMatchObject({ managedVersion: 7, enabled: false });
    expect(before[COVERAGE_ID]).toMatchObject({
      runAs: ACCOUNT_ID,
      binding: ACCOUNT_ID,
      managedTemplateValues: COVERAGE_VALUES,
      schedule: { with: { every: '3h' } },
    });
    expect(before[ENDPOINT_ID]).toMatchObject({ runAs: ACCOUNT_ID, binding: ACCOUNT_ID });
    for (const id of [COVERAGE_ID, ENDPOINT_ID])
      expect(stepNames(id)).not.toContain(GUARD_STEPS[0]);
    index.write.mockClear();
    bindWorkload.mockClear();

    // Second start: current definitions replace them; state, settings and binding stay.
    const secondStart = start();
    await secondStart.pluginReady(PLUGIN_ID);
    for (const id of [COVERAGE_ID, ENDPOINT_ID]) {
      expect(stepNames(id).slice(0, 3)).toEqual(GUARD_STEPS);
      expect(identity(id)).toEqual(before[id]);
    }
    expect(stored(COVERAGE_ID)).toMatchObject({ managedVersion: 7, enabled: true });
    expect(stored(ENDPOINT_ID)).toMatchObject({ managedVersion: 8, enabled: false });
    expect(bindWorkload).not.toHaveBeenCalled();
    expect(bulkUnscheduleWorkflowTasks).not.toHaveBeenCalled();

    // The guard's owner-bound disable turns the enabled worker off and unschedules it.
    await expect(secondStart.disableManagedWorkflow(COVERAGE_ID, target, PLUGIN_ID)).resolves.toBe(
      true
    );
    expect(stored(COVERAGE_ID).enabled).toBe(false);
    expect(stored(COVERAGE_ID).yaml).toContain('enabled: false');
    expect(bulkUnscheduleWorkflowTasks).toHaveBeenCalledWith([docId(COVERAGE_ID)]);
    expect(identity(COVERAGE_ID)).toEqual(before[COVERAGE_ID]);
    bulkUnscheduleWorkflowTasks.mockClear();
    await expect(secondStart.disableManagedWorkflow(ENDPOINT_ID, target, PLUGIN_ID)).resolves.toBe(
      false
    );
    expect(bulkUnscheduleWorkflowTasks).not.toHaveBeenCalled();

    // Third start: nothing is written and both workers stay off.
    const writes = index.write.mock.calls.length;
    await start().pluginReady(PLUGIN_ID);
    expect(index.write.mock.calls.length).toBe(writes);
    for (const id of [COVERAGE_ID, ENDPOINT_ID]) {
      expect(stored(id).enabled).toBe(false);
      expect(stepNames(id).slice(0, 3)).toEqual(GUARD_STEPS);
      expect(identity(id)).toEqual(before[id]);
    }
    expect(bindWorkload).not.toHaveBeenCalled();
  });
});
