/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { buildEntityReadAccessQuery } from '@kbn/entity-access-control';
import { loggerMock } from '@kbn/logging-mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { EsWorkflow } from '@kbn/workflows';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import { computeDefinitionBinding, GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type {
  StepExecutionsDataClient,
  WorkflowExecutionsDataClient,
} from '@kbn/workflows-execution-engine/server';
import { WorkflowConflictError, WorkflowValidationError } from '@kbn/workflows-yaml';

import { OwnerCredentialProvider } from './owner_credential_provider';
import type { WorkflowCrudDeps } from './types';
import { WorkflowCrudService } from './workflow_crud_service';
import type { WorkflowExecutionQueryService } from './workflow_execution_query_service';
import type { IndexWorkflowDocumentOptions } from './workflow_occ_types';
import type { WorkflowValidationService } from './workflow_validation_service';
import { WorkflowChangeHistoryAction } from '../../common/lib/workflow_change_history/constants';
import { getStepExposure } from '../../common/schema';
import * as workflowDeletion from '../api/lib/workflow_deletion';
import {
  disableAllWorkflows as disableAllWorkflowsLib,
  mutateWorkflowToDisabled,
} from '../api/lib/workflow_disable_all';
import * as workflowPrepare from '../api/lib/workflow_prepare';
import { logWorkflowChanges } from '../lib/log_workflow_changes';
import { WorkflowIndexUnavailableError } from '../lib/transient_es_errors';
import { applyWorkflowVersion } from '../lib/workflow_version';
import { workflowIndexName } from '../storage/workflow_storage';
import type { WorkflowProperties } from '../storage/workflow_storage';
import { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

jest.mock('../lib/log_workflow_changes', () => ({
  logWorkflowChanges: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../api/lib/workflow_disable_all', () => ({
  ...jest.requireActual('../api/lib/workflow_disable_all'),
  disableAllWorkflows: jest.fn(),
}));

jest.mock('../../common/schema', () => ({
  ...jest.requireActual('../../common/schema'),
  getStepExposure: jest.fn(() => 'open'),
}));

const mockedLogWorkflowChanges = logWorkflowChanges as jest.MockedFunction<
  typeof logWorkflowChanges
>;

const mockedDisableAllWorkflowsLib = disableAllWorkflowsLib as jest.MockedFunction<
  typeof disableAllWorkflowsLib
>;

const makeSource = (overrides?: Partial<WorkflowProperties>): WorkflowProperties => ({
  name: 'Test Workflow',
  description: 'A test workflow',
  enabled: true,
  tags: [],
  triggerTypes: [],
  yaml: 'name: Test Workflow',
  definition: null,
  createdBy: 'user-1',
  lastUpdatedBy: 'user-1',
  spaceId: 'default',
  valid: true,
  deleted_at: null,
  created_at: '2024-01-01T00:00:00.000Z',
  updated_at: '2024-01-01T00:00:00.000Z',
  ...overrides,
});

const occSearchHit = (
  id: string,
  sourceOverrides?: Partial<WorkflowProperties>,
  seqNo = 5,
  primaryTerm = 1
) => ({
  _id: id,
  _source: makeSource(sourceOverrides),
  _seq_no: seqNo,
  _primary_term: primaryTerm,
});

const makeStorageClient = () => ({
  search: jest.fn(),
  index: jest.fn().mockResolvedValue({ result: 'created', _seq_no: 1, _primary_term: 1 }),
  bulk: jest.fn(),
  delete: jest.fn().mockResolvedValue({ result: 'deleted' }),
});

/**
 * A read of the saved document that returns the yaml the last write stored, as a real re-read does.
 * The scheduler only binds a save to the document it finds still holding that save's yaml.
 */
const readBackAfterWrite =
  (
    client: { index: { mock: { calls: unknown[][] } } },
    hit: { _id: string; _source: WorkflowProperties; _seq_no?: number; _primary_term?: number }
  ) =>
  async () => {
    const written = client.index.mock.calls.at(-1)?.[0] as { document?: { yaml?: string } };
    return {
      hits: {
        hits: [
          {
            ...hit,
            _source: { ...hit._source, yaml: written?.document?.yaml ?? hit._source.yaml },
          },
        ],
      },
    };
  };

const makeSecurityMock = (username: string = 'alice') =>
  ({
    authc: {
      getCurrentUser: jest.fn().mockReturnValue({ username }),
    },
  }) as any;

const makeDeps = (
  clientOverrides?: Partial<ReturnType<typeof makeStorageClient>>,
  depsOverrides?: Partial<WorkflowCrudDeps>
): { deps: WorkflowCrudDeps; client: ReturnType<typeof makeStorageClient> } => {
  const client = { ...makeStorageClient(), ...clientOverrides };
  const executionQueryService = {
    getWorkflowExecutions: jest.fn().mockResolvedValue({ total: 0, results: [] }),
  } as unknown as WorkflowExecutionQueryService;
  const validationService = {
    getWorkflowZodSchema: jest.fn().mockResolvedValue({
      parse: (v: unknown) => v,
      safeParse: (v: unknown) => ({ success: true, data: v }),
    }),
  } as unknown as WorkflowValidationService;
  const workflowExecutionsDataClient = {
    refresh: jest.fn().mockResolvedValue(undefined),
    deleteByQuery: jest.fn().mockResolvedValue({ deleted: 0 }),
  } as unknown as WorkflowExecutionsDataClient;
  const stepExecutionsDataClient = {
    refresh: jest.fn().mockResolvedValue(undefined),
    deleteByQuery: jest.fn().mockResolvedValue({ deleted: 0 }),
  } as unknown as StepExecutionsDataClient;
  const deps: WorkflowCrudDeps = {
    getSpaceId: () => 'default',
    getServiceAccountBindings: () => securityServiceMock.createStart().serviceAccounts,
    logger: loggerMock.create(),
    workflowStorage: { getClient: () => client } as any,
    getSecurity: () => makeSecurityMock('alice'),
    workflowsExtensions: undefined,
    getTaskScheduler: () => null,
    executionQueryService,
    validationService,
    getCoreStart: () => coreMock.createStart(),
    changeHistoryService: {
      isInitialized: () => false,
      asScoped: jest.fn(),
      asSystemUser: jest.fn(),
    } as any,
    workflowExecutionsDataClient,
    stepExecutionsDataClient,
    secretsEnabled: false,
    ...depsOverrides,
  };
  return { deps, client };
};

const makeTaskScheduler = () => ({
  scheduleWorkflowTasks: jest.fn().mockResolvedValue([]),
  scheduleWorkflowTask: jest.fn().mockResolvedValue('task-id'),
  unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
  updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
});

const lightweightWorkflowYaml = [
  'name: My Workflow',
  'enabled: true',
  'triggers:',
  '  - type: manual',
  'steps:',
  '  - name: step-one',
  '    type: console',
  '    with:',
  '      message: "hi"',
].join('\n');

describe('WorkflowCrudService', () => {
  describe('server-managed Run as fields', () => {
    const owner = { username: 'alice', realm: 'native1', profile_uid: 'alice-profile' };
    const stored = {
      run_as_owner: { username: 'bob', realm: 'native1', profile_uid: 'bob-profile' },
      run_as_activation_id: 'current-activation',
    };
    const forged = {
      run_as_owner: { username: 'mallory', realm: 'native1', profile_uid: 'other' },
      run_as_activation_id: 'forged',
    };
    const command = { id: 'new-workflow', yaml: lightweightWorkflowYaml, ...forged };
    const setup = (runAsModesEnabled = true) => {
      const core = coreMock.createStart();
      const request = httpServerMock.createKibanaRequest({
        spaceId: 'default',
      });
      jest
        .mocked(core.security.authc.getPrincipal)
        .mockReturnValue({ type: 'api_key', apiKeyId: 'key', variant: 'uiam' });
      jest.mocked(core.security.authc.getCurrentUser).mockReturnValue(
        securityServiceMock.createMockAuthenticatedUser({
          username: owner.username,
          profile_uid: undefined,
        })
      );
      core.userProfile.getCurrentProfileId.mockResolvedValue(owner.profile_uid);
      const { deps, client } = makeDeps(undefined, { getCoreStart: () => core, runAsModesEnabled });
      client.search.mockResolvedValue({ hits: { hits: [] } });
      return { core, deps, request, client, service: new WorkflowCrudService(deps) };
    };

    describe('user-mode saves', () => {
      const yaml = `${lightweightWorkflowYaml}\nsettings:\n  run_as: owner`;
      const initiatorYaml = yaml.replace('owner', 'initiator');
      const existing = {
        run_as_owner: owner,
        owner_id: owner.profile_uid,
        workflowUid: 'uid',
        version: 5,
        access_control: { access_mode: 'public' as const, entries: [] },
      };
      const active = { ...existing, yaml, run_as_activation_id: 'activation' };
      const update = (source = makeSource(existing), enabled = true) => {
        const context = setup(enabled);
        context.client.search.mockResolvedValue({
          hits: { hits: [occSearchHit('existing', source)] },
        });
        return {
          ...context,
          save: (change: Parameters<WorkflowCrudService['updateWorkflow']>[1]) =>
            context.service.updateWorkflow('existing', change, 'default', context.request, {
              isManaged: false,
            }),
        };
      };

      beforeEach(() => {
        jest.spyOn(OwnerCredentialProvider.prototype, 'afterWrite').mockResolvedValue();
        jest.spyOn(OwnerCredentialProvider.prototype, 'invalidate').mockResolvedValue();
        jest
          .spyOn(OwnerCredentialProvider.prototype, 'status')
          .mockResolvedValue({ run_as_needs_repair: true });
      });
      afterEach(() => jest.restoreAllMocks());

      it('commits owner create and logs structured labels when post-write activation fails', async () => {
        const { deps, request, service } = setup();
        jest
          .spyOn(OwnerCredentialProvider.prototype, 'afterWrite')
          .mockRejectedValueOnce(new Error('The workflow owner credential is unavailable.'));

        const created = await service.createWorkflow({ id: 'wf-owner', yaml }, 'default', request);

        expect(created.id).toBe('wf-owner');
        expect(deps.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Could not reconcile the owner credential after saving workflow wf-owner'
          ),
          expect.objectContaining({
            labels: expect.objectContaining({
              workflow_id: 'wf-owner',
              space_id: 'default',
              workflow_uid: expect.any(String),
              next_activation_id: expect.any(String),
            }),
          })
        );
      });

      it.each([false, true])(
        'creates Owner with explicit public access=%s in one write',
        async (share) => {
          const { client, request, service } = setup();
          const result = await service.createWorkflow(
            {
              yaml,
              ...(share && {
                access_control: { access_mode: 'public' as const },
              }),
            },
            'default',
            request
          );
          expect(client.index).toHaveBeenCalledTimes(1);
          const { document } = client.index.mock.calls[0][0];
          expect(document).toMatchObject({
            owner_id: owner.profile_uid,
            run_as_owner: owner,
            run_as_activation_id: expect.any(String),
            access_control: {
              access_mode: share ? 'public' : 'private',
              entries: [],
            },
          });
          expect(result.run_as_needs_repair).toBe(true);
          expect(result).not.toHaveProperty('run_as_activation_id');
          expect(OwnerCredentialProvider.prototype.afterWrite).toHaveBeenCalledWith(
            null,
            document,
            request
          );
        }
      );

      it.each(['create', 'bulk create', 'update'])(
        'schedules the persisted activation without a writer key on %s',
        async (operation) => {
          const { client, deps, request, service } = setup();
          const taskManager = taskManagerMock.createStart();
          taskManager.get.mockResolvedValue(taskManagerMock.createTask());
          taskManager.schedule.mockResolvedValue(taskManagerMock.createTask());
          const scheduler = new WorkflowTaskScheduler(deps.logger, taskManager, async (id) => ({
            ...existing,
            ...client.index.mock.calls[0][0].document,
            id,
          }));
          deps.getTaskScheduler = () => scheduler;
          const scheduledYaml = yaml.replace(
            'type: manual',
            'type: scheduled\n    with:\n      every: 5m'
          );
          if (operation === 'update') {
            client.search
              .mockResolvedValueOnce({ hits: { hits: [occSearchHit('existing', existing)] } })
              .mockImplementation(async () => ({
                hits: { hits: [occSearchHit('existing', client.index.mock.calls[0][0].document)] },
              }));
            await service.updateWorkflow('existing', { yaml: scheduledYaml }, 'default', request, {
              isManaged: false,
            });
          } else if (operation === 'bulk create') {
            await service.bulkCreateWorkflows([{ yaml: scheduledYaml }], 'default', request);
          } else {
            await service.createWorkflow({ yaml: scheduledYaml }, 'default', request);
          }
          const { document } = client.index.mock.calls[0][0];
          expect(taskManager.schedule).toHaveBeenCalledWith(
            expect.objectContaining({
              params: expect.objectContaining({
                workflowUid: document.workflowUid,
                activationId: document.run_as_activation_id,
                definitionHash: computeDefinitionBinding(document),
              }),
            }),
            undefined
          );
        }
      );

      it('applies private once on entry, even over a public ACL', async () => {
        const { client, save } = update();
        await expect(save({ yaml, version: 5 })).resolves.toMatchObject({
          version: 6,
        });
        expect(client.index).toHaveBeenCalledWith(
          expect.objectContaining({
            if_seq_no: 5,
            if_primary_term: 1,
            document: expect.objectContaining({
              yaml,
              access_control: { access_mode: 'private', entries: [] },
              run_as_activation_id: expect.any(String),
            }),
          })
        );
      });

      it('allows explicit public on entry and an ACL-only change at the same definition version', async () => {
        const { client, save } = update();
        const result = await save({
          yaml,
          access_control: { access_mode: 'public' },
        });
        const { document } = client.index.mock.calls[0][0];
        expect(document.access_control.access_mode).toBe('public');
        client.search.mockResolvedValue({
          hits: { hits: [occSearchHit('existing', document)] },
        });
        await save({
          yaml,
          access_control: { access_mode: 'private' },
          version: result.version,
          if_last_updated_at: result.lastUpdatedAt,
        });
        expect(client.index.mock.calls[1][0].document).toMatchObject({
          version: result.version,
          yaml,
          run_as_activation_id: document.run_as_activation_id,
          access_control: { access_mode: 'private' },
        });
        expect(OwnerCredentialProvider.prototype.afterWrite).toHaveBeenCalledTimes(1);
      });

      it('requires fresh public consent and a new activation on re-entry', async () => {
        const { client, save, request } = update(makeSource(active));
        await save({ yaml: lightweightWorkflowYaml });
        const left = client.index.mock.calls[0][0].document;
        expect(left).not.toHaveProperty('run_as_activation_id');
        expect(left.access_control.access_mode).toBe('public');
        client.search.mockResolvedValue({ hits: { hits: [occSearchHit('existing', left)] } });
        await save({ yaml });
        const reentered = client.index.mock.calls[1][0].document;
        expect(reentered.access_control).toEqual({ access_mode: 'private', entries: [] });
        expect(reentered.run_as_activation_id).toEqual(expect.any(String));
        expect(reentered.run_as_activation_id).not.toBe(active.run_as_activation_id);
        expect(OwnerCredentialProvider.prototype.afterWrite).toHaveBeenNthCalledWith(
          2,
          left,
          reentered,
          request
        );
      });

      it.each([{ version: 4 }, { if_last_updated_at: '2023-01-01T00:00:00.000Z' }])(
        'rejects stale save %j without changing access or activating',
        async (guard) => {
          const { client, save } = update();
          await expect(
            save({ yaml, ...guard, access_control: { access_mode: 'private' } })
          ).rejects.toBeInstanceOf(WorkflowConflictError);
          expect(client.index).not.toHaveBeenCalled();
          expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();
        }
      );

      it('rejects an update racing with soft-deletion even when version and if_last_updated_at match', async () => {
        const tombstoned = makeSource({
          ...existing,
          deleted_at: new Date('2026-01-01T00:00:00.000Z'),
        });
        const { client, save } = update(tombstoned);
        await expect(
          save({
            yaml,
            version: tombstoned.version,
            if_last_updated_at: tombstoned.updated_at,
          })
        ).rejects.toBeInstanceOf(WorkflowNotFoundError);
        expect(client.index).not.toHaveBeenCalled();
        expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();
      });

      it.each([true, false])(
        'lets an editor keep Owner on an invalid draft without re-keying (flag=%s)',
        async (enabled) => {
          const { client, save } = update(
            makeSource({
              ...active,
              ...stored,
              owner_id: stored.run_as_owner.profile_uid,
              valid: false,
            }),
            enabled
          );
          await save({ yaml: `${yaml}\n# edit` });
          expect(client.index.mock.calls[0][0].document).toMatchObject({
            ...stored,
            access_control: existing.access_control,
          });
          await expect(
            save({ yaml, access_control: { access_mode: 'private' } })
          ).rejects.toThrow();
          expect(client.index).toHaveBeenCalledTimes(1);
          expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();
        }
      );

      it('lets the creator select Initiator without activating a credential or changing access', async () => {
        const { client, request, service } = setup();
        await service.createWorkflow({ yaml: initiatorYaml }, 'default', request);
        const { document } = client.index.mock.calls[0][0];
        expect(document).toMatchObject({
          run_as_owner: owner,
          definition: { settings: { run_as: 'initiator' } },
          access_control: { access_mode: 'public' },
        });
        expect(document).not.toHaveProperty('run_as_activation_id');
        expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();
        const change = update(makeSource(active));
        await change.save({ yaml: initiatorYaml });
        expect(change.client.index.mock.calls[0][0].document).not.toHaveProperty(
          'run_as_activation_id'
        );
      });

      it.each([true, false])('lets an editor keep Initiator with flag=%s', async (enabled) => {
        const { client, save } = update(
          makeSource({
            ...existing,
            run_as_owner: stored.run_as_owner,
            yaml: initiatorYaml,
          }),
          enabled
        );
        await save({ yaml: `${initiatorYaml}\n# edit` });
        expect(client.index.mock.calls[0][0].document.definition.settings.run_as).toBe('initiator');
      });

      it.each(['scheduled\n    with:\n      every: 5m', 'alert', 'cases.created'])(
        'refuses %s when selecting Initiator and when editing an existing Initiator',
        async (trigger) => {
          const incompatible = initiatorYaml.replace('type: manual', `type: ${trigger}`);
          const { service, request, client } = setup();
          await expect(
            service.createWorkflow({ yaml: incompatible }, 'default', request)
          ).rejects.toThrow('choose Owner or a service account');
          expect(client.index).not.toHaveBeenCalled();
          const edit = update(makeSource({ ...existing, yaml: initiatorYaml }), false);
          await expect(edit.save({ yaml: incompatible })).rejects.toThrow(
            'choose Owner or a service account'
          );
          expect(edit.client.index).not.toHaveBeenCalled();
        }
      );

      it('refuses enabling a stored incompatible Initiator with the flag off', async () => {
        const { client, save } = update(
          makeSource({
            ...existing,
            enabled: false,
            yaml: initiatorYaml.replace('type: manual', 'type: alert'),
            definition: {
              name: 'Workflow',
              version: '1',
              enabled: false,
              settings: { run_as: 'initiator' },
              triggers: [{ type: 'alert' }],
              steps: [],
            },
          }),
          false
        );
        await expect(save({ enabled: true })).rejects.toThrow('choose Owner or a service account');
        expect(client.index).not.toHaveBeenCalled();
      });

      it.each([
        [
          'unterminated earlier string',
          `name: Foo\ndescription: "unterminated\nsettings:\n  run_as: owner\nsteps: []\n`,
        ],
        ['unterminated quote on run_as', `name: Foo\nsettings:\n  run_as: "owner\nsteps: []\n`],
        [
          'duplicate run_as key',
          `name: Foo\nsettings:\n  run_as: owner\n  run_as: user2\nsteps: []\n`,
        ],
      ])(
        'preserves Owner activation and sharing across an unparseable YAML draft (%s) and its subsequent fix',
        async (_label, brokenYaml) => {
          const sharedWithBob = {
            access_mode: 'private' as const,
            entries: [
              {
                type: 'user' as const,
                id: 'bob-profile',
                role: 'editor' as const,
                added_at: '2026-01-01T00:00:00.000Z',
              },
            ],
          };
          const initialSource = makeSource({
            ...active,
            access_control: sharedWithBob,
          });

          // Step 1: Owner saves a broken YAML draft -> keeps activation A and Bob's editor grant.
          const first = update(initialSource);
          await first.save({ yaml: brokenYaml });
          const brokenSavedDoc = first.client.index.mock.calls[0][0].document;
          expect(brokenSavedDoc.run_as_activation_id).toBe(active.run_as_activation_id);
          expect(brokenSavedDoc.access_control).toEqual(sharedWithBob);
          expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();

          // Step 2: Owner fixes the YAML syntax -> keeps activation A and Bob's editor grant (no re-entry reset).
          const second = update(brokenSavedDoc);
          await second.save({ yaml });
          const fixedSavedDoc = second.client.index.mock.calls[0][0].document;
          expect(fixedSavedDoc.run_as_activation_id).toBe(active.run_as_activation_id);
          expect(fixedSavedDoc.access_control).toEqual(sharedWithBob);
          expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();

          // Step 3: Non-owner editor still cannot remove Owner mode from the broken draft.
          const bobAttempt = update({
            ...brokenSavedDoc,
            run_as_owner: stored.run_as_owner,
            owner_id: stored.run_as_owner.profile_uid,
            access_control: {
              access_mode: 'private',
              entries: [
                {
                  type: 'user',
                  id: 'alice-profile',
                  role: 'editor',
                  added_at: '2026-01-01T00:00:00.000Z',
                },
              ],
            },
          });
          await expect(bobAttempt.save({ yaml: lightweightWorkflowYaml })).rejects.toThrow(
            /Only bob/
          );
          expect(bobAttempt.client.index).not.toHaveBeenCalled();

          // Step 4: Owner explicitly removing settings.run_as from the broken draft revokes activation A.
          const exitSave = update(brokenSavedDoc);
          await exitSave.save({ yaml: lightweightWorkflowYaml });
          expect(
            exitSave.client.index.mock.calls[0][0].document.run_as_activation_id
          ).toBeUndefined();
          expect(OwnerCredentialProvider.prototype.afterWrite).toHaveBeenCalledTimes(1);
        }
      );

      it.each([
        [{ ...existing, run_as_owner: undefined, owner_id: undefined }, initiatorYaml],
        [{ ...existing, run_as_owner: undefined, owner_id: 'bob-profile' }, initiatorYaml],
        [{ ...existing, ...stored }, initiatorYaml],
        [{ ...existing, ...stored, yaml: initiatorYaml }, lightweightWorkflowYaml],
        [{ ...existing, run_as_owner: undefined, owner_id: undefined }, yaml],
        [{ ...existing, run_as_owner: undefined, owner_id: 'bob-profile' }, yaml],
        [{ ...active, run_as_owner: undefined }, lightweightWorkflowYaml],
        [{ ...existing, ...stored }, yaml],
        [{ ...active, ...stored }, lightweightWorkflowYaml],
      ] as const)(
        'rejects unsupported or unauthorized transitions from %j',
        async (source, next) => {
          const { client, save } = update(makeSource(source));
          await expect(save({ yaml: next })).rejects.toThrow(
            /owner_has_no_profile|Only bob|Only the workflow owner/
          );
          expect(client.index).not.toHaveBeenCalled();
          expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();
        }
      );

      it('lets the legacy ACL owner_id opt a pre-Run-as workflow into Owner or Initiator and stamps run_as_owner', async () => {
        const legacy = { ...existing, run_as_owner: undefined };
        const ownerUpdate = update(makeSource(legacy));
        await ownerUpdate.save({ yaml });
        const ownerDoc = ownerUpdate.client.index.mock.calls[0][0].document;
        expect(ownerDoc).toMatchObject({
          owner_id: owner.profile_uid,
          run_as_owner: owner,
          access_control: { access_mode: 'private', entries: [] },
        });
        expect(ownerDoc.run_as_activation_id).toEqual(expect.any(String));
        expect(OwnerCredentialProvider.prototype.afterWrite).toHaveBeenCalledTimes(1);

        const initiatorUpdate = update(makeSource(legacy));
        await initiatorUpdate.save({ yaml: initiatorYaml });
        const initiatorDoc = initiatorUpdate.client.index.mock.calls[0][0].document;
        expect(initiatorDoc).toMatchObject({
          owner_id: owner.profile_uid,
          run_as_owner: owner,
        });
        expect(initiatorDoc.run_as_activation_id).toBeUndefined();
      });

      it('checks overwrite against the stored creator, never the importer', async () => {
        const { client, service, request } = update(makeSource({ ...existing, ...stored }));
        const result = await service.bulkCreateWorkflows(
          [{ id: 'existing', yaml }],
          'default',
          request,
          { overwrite: true }
        );
        expect(result.failed).toEqual([
          expect.objectContaining({
            error: expect.stringContaining('Only bob'),
          }),
        ]);
        expect(client.index).not.toHaveBeenCalled();
        expect(client.bulk).not.toHaveBeenCalled();
      });

      it.each([false, true])(
        'keeps explicit access on a fresh import (overwrite=%s)',
        async (overwrite) => {
          const { service, request, client } = setup();
          const result = await service.bulkCreateWorkflows(
            [{ id: 'fresh', yaml, access_control: { access_mode: 'public' } }],
            'default',
            request,
            { overwrite }
          );
          expect(result.failed).toEqual([]);
          expect(result.created[0]).toMatchObject({
            access_control: { access_mode: 'public' },
            run_as_owner: owner,
          });
          expect(client.index.mock.calls[0][0].document.run_as_activation_id).toEqual(
            expect.any(String)
          );
          expect(OwnerCredentialProvider.prototype.afterWrite).toHaveBeenCalledTimes(1);
        }
      );

      it('rechecks the last update on an OCC retry without creating a losing credential', async () => {
        const { save, client } = update();
        const first = makeSource(existing);
        const winner = { ...first, updated_at: '2026-01-01T00:00:00.000Z' };
        client.search
          .mockResolvedValueOnce({ hits: { hits: [occSearchHit('existing', first)] } })
          .mockResolvedValue({ hits: { hits: [occSearchHit('existing', winner, 6)] } });
        client.index.mockRejectedValueOnce(
          Object.assign(new Error('conflict'), { statusCode: 409 })
        );
        await expect(
          save({
            yaml,
            if_last_updated_at: first.updated_at,
            access_control: { access_mode: 'public' },
          })
        ).rejects.toBeInstanceOf(WorkflowConflictError);
        expect(client.index).toHaveBeenCalledTimes(1);
        expect(OwnerCredentialProvider.prototype.afterWrite).not.toHaveBeenCalled();
      });

      it('preserves the task on soft delete and invalidates only after purge', async () => {
        const { service, request, core } = update(makeSource(active));
        await service.deleteWorkflows(['existing'], 'default', {}, request);
        expect(OwnerCredentialProvider.prototype.invalidate).not.toHaveBeenCalled();
        await service.deleteWorkflows(['existing'], 'default', { force: true }, request);
        expect(core.elasticsearch.client.asInternalUser.delete).toHaveBeenCalledTimes(1);
        expect(OwnerCredentialProvider.prototype.invalidate).toHaveBeenCalledWith(
          expect.objectContaining(active)
        );
      });

      it('checks repair status for the detail view only and omits internal metadata', async () => {
        const { service, request } = update(makeSource(active));
        await service.getWorkflow('existing', 'default');
        expect(OwnerCredentialProvider.prototype.status).not.toHaveBeenCalled();
        const result = await service.getWorkflow('existing', 'default', {
          runAsStatusFor: request,
        });
        expect(result?.run_as_needs_repair).toBe(true);
        expect(result).not.toHaveProperty('run_as_activation_id');
      });

      it('repairs the saved activation without writing a document', async () => {
        const repair = jest.spyOn(OwnerCredentialProvider.prototype, 'repair').mockResolvedValue();
        const { service, request, client } = update(makeSource(active));
        await service.repairRunAs('existing', 'default', request);
        expect(repair).toHaveBeenCalledWith(expect.objectContaining(active), request);
        expect(client.index).not.toHaveBeenCalled();
      });

      it.each([
        [{ ...active, run_as_owner: undefined }, 409],
        [{ ...active, run_as_activation_id: undefined }, 409],
        [{ ...active, ...stored, owner_id: stored.run_as_owner.profile_uid }, 403],
        [existing, 400],
      ] as const)('does not repair an ineligible activation %j', async (source, statusCode) => {
        const { service, request, client } = update(makeSource(source));
        await expect(service.repairRunAs('existing', 'default', request)).rejects.toMatchObject({
          output: { statusCode },
        });
        expect(OwnerCredentialProvider.prototype.status).not.toHaveBeenCalled();
        expect(client.index).not.toHaveBeenCalled();
      });

      it('preserves scheduled task and credentials on an ACL-only update', async () => {
        const scheduledDefinition = {
          name: 'Scheduled Workflow',
          enabled: true,
          triggers: [{ type: 'scheduled' as const, with: { every: '5m' } }],
          steps: [{ name: 'step', type: 'console' as const, with: { message: 'hi' } }],
        };
        const scheduledSource = makeSource({
          ...existing,
          enabled: true,
          valid: true,
          definition: scheduledDefinition as any,
          triggerTypes: ['scheduled'],
        });
        const { deps, service, request } = update(scheduledSource);
        const taskScheduler = {
          updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
          unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        };
        deps.getTaskScheduler = () => taskScheduler as any;

        await service.updateWorkflow(
          'existing',
          {
            access_control: { access_mode: 'private' },
            version: scheduledSource.version,
            if_last_updated_at: scheduledSource.updated_at,
          },
          'default',
          request,
          { isManaged: false }
        );

        expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
        expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
      });

      it.each(['update', 'restore'] as const)(
        'runs private visibility cleanup even when scheduler sync rejects on %s',
        async (operation) => {
          const scheduledYaml = [
            'name: Scheduled Owner',
            'enabled: true',
            'settings:',
            '  run_as: owner',
            'triggers:',
            '  - type: scheduled',
            '    with:',
            '      every: 5m',
            'steps:',
            '  - name: step',
            '    type: console',
            '    with:',
            '      message: hi',
          ].join('\n');
          const { deps, client, service, request } = update(makeSource(existing));
          let storedSource = makeSource(existing);
          client.search.mockImplementation(async () => ({
            hits: { hits: [occSearchHit('existing', storedSource)] },
          }));
          client.index.mockImplementation(async ({ document }: { document: any }) => {
            storedSource = document;
            return { _seq_no: 6, _primary_term: 1 };
          });
          const cleanup = jest.fn().mockResolvedValue(undefined);
          service.setPrivateVisibilityCleanup(cleanup);
          const taskScheduler = {
            updateWorkflowTasks: jest.fn().mockRejectedValue(new Error('scheduler down')),
            unscheduleWorkflowTasks: jest.fn().mockRejectedValue(new Error('scheduler down')),
          };
          deps.getTaskScheduler = () => taskScheduler as any;

          if (operation === 'restore') {
            (deps.changeHistoryService as any).isInitialized = () => true;
            (deps.changeHistoryService as any).getHistory = jest.fn().mockResolvedValue({
              total: 1,
              items: [
                {
                  object: {
                    type: 'workflow',
                    sequence: 2,
                    snapshot: { yaml: scheduledYaml },
                  },
                },
              ],
            });
          }

          await expect(
            operation === 'update'
              ? service.updateWorkflow(
                  'existing',
                  { yaml: scheduledYaml, access_control: { access_mode: 'private' } },
                  'default',
                  request,
                  { isManaged: false }
                )
              : service.restoreWorkflowVersion('existing', 'evt-2', 'default', request)
          ).rejects.toThrow('scheduler down');
          expect(cleanup).toHaveBeenCalledWith('existing', 'default', request);
          expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
        }
      );

      it('treats private visibility cleanup as best-effort when the workflow was already private, and strict on public-to-private transitions', async () => {
        const privateSource = makeSource({
          ...active,
          access_control: { access_mode: 'private', entries: [] },
        });
        const alreadyPrivate = update(privateSource);
        const failingCleanup = jest.fn().mockRejectedValue(new Error('sml unavailable'));
        alreadyPrivate.service.setPrivateVisibilityCleanup(failingCleanup);

        const result = await alreadyPrivate.service.updateWorkflow(
          'existing',
          { yaml: `${yaml}\n# routine edit` },
          'default',
          alreadyPrivate.request,
          { isManaged: false }
        );
        expect(failingCleanup).toHaveBeenCalledWith('existing', 'default', alreadyPrivate.request);
        expect(alreadyPrivate.deps.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('sml unavailable')
        );
        expect(result.visibilitySynced).toBe(true);
        expect(result.visibilityBestEffort).toBe(true);

        const publicToPrivate = update(makeSource(existing));
        const strictCleanup = jest.fn().mockRejectedValue(new Error('sml unavailable'));
        publicToPrivate.service.setPrivateVisibilityCleanup(strictCleanup);

        await expect(
          publicToPrivate.service.updateWorkflow(
            'existing',
            { yaml, access_control: { access_mode: 'private' } },
            'default',
            publicToPrivate.request,
            { isManaged: false }
          )
        ).rejects.toThrow('sml unavailable');
        expect(strictCleanup).toHaveBeenCalledWith('existing', 'default', publicToPrivate.request);
      });
    });

    it('uses one UIAM key creator for the ACL and run owner, ignoring supplied fields', async () => {
      const { core, request, client, service } = setup();
      const created = await service.createWorkflow(command, 'default', request);
      const { document } = client.index.mock.calls[0][0];
      expect(document).toMatchObject({ owner_id: owner.profile_uid, run_as_owner: owner });
      expect(document).not.toHaveProperty('run_as_activation_id');
      expect(created.run_as_owner).toEqual(owner);
      expect(core.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(1);
    });

    it('retains existing ACL behavior with the flag off', async () => {
      const { core, request, client, service } = setup(false);
      await service.createWorkflow(command, 'default', request);
      const { document } = client.index.mock.calls[0][0];
      expect(document.owner_id).toBe(owner.profile_uid);
      expect(document).not.toHaveProperty('run_as_owner');
      expect(document).not.toHaveProperty('run_as_activation_id');
      expect(core.security.authc.getPrincipal).not.toHaveBeenCalled();
    });

    it('does not assign a human owner to a service account', async () => {
      const { core, request, client, service } = setup();
      jest.mocked(core.security.authc.getPrincipal).mockReturnValue({
        type: 'service_account',
        variant: 'uiam',
        serviceAccountId: 'account',
      });
      await service.createWorkflow(command, 'default', request);
      const { document } = client.index.mock.calls[0][0];
      expect(document).not.toHaveProperty('owner_id');
      expect(document).not.toHaveProperty('run_as_owner');
      expect(core.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
    });

    it.each(['error', 'missing', 'mixed'] as const)(
      'refuses single and bulk creates before writing when resolution is inconclusive (%s)',
      async (failure) => {
        const { core, request, client, service } = setup();
        if (failure === 'error')
          core.userProfile.getCurrentProfileId.mockRejectedValue(new Error('unavailable'));
        if (failure === 'missing') core.userProfile.getCurrentProfileId.mockResolvedValue(null);
        if (failure === 'mixed')
          jest.mocked(core.security.authc.getRedactedSessionId).mockResolvedValue('session');
        const retryable = { output: { statusCode: 503 } };
        await expect(service.createWorkflow(command, 'default', request)).rejects.toMatchObject(
          retryable
        );
        await expect(
          service.bulkCreateWorkflows([command], 'default', httpServerMock.createKibanaRequest())
        ).rejects.toMatchObject(retryable);
        expect(client.index).not.toHaveBeenCalled();
        expect(client.bulk).not.toHaveBeenCalled();
        if (failure === 'mixed')
          expect(core.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
      }
    );

    it.each([true, false])(
      'preserves the stored identity on import and never backfills a stripped owner (enabled=%s)',
      async (enabled) => {
        const { core, request, client, service } = setup(enabled);
        const existing = occSearchHit('existing', stored);
        const legacy = occSearchHit('legacy', { createdBy: 'alice', owner_id: owner.profile_uid });
        client.search
          .mockResolvedValueOnce({ hits: { hits: [existing, legacy] } })
          .mockResolvedValueOnce({ hits: { hits: [existing] } })
          .mockResolvedValueOnce({ hits: { hits: [legacy] } });
        client.bulk.mockResolvedValue({ items: [{ create: { _id: command.id, status: 201 } }] });
        const result = await service.bulkCreateWorkflows(
          [command, { ...command, id: 'existing' }, { ...command, id: 'legacy' }],
          'default',
          request,
          { overwrite: true }
        );
        expect(result.failed).toEqual([]);
        expect(result.created).toHaveLength(3);
        const fresh = client.bulk.mock.calls[0][0].operations[0].create.document;
        expect(fresh.run_as_owner).toEqual(enabled ? owner : undefined);
        expect(fresh.owner_id).toBe(owner.profile_uid);
        expect(fresh.run_as_activation_id).toBeUndefined();
        expect(client.index.mock.calls[0][0].document).toMatchObject(stored);
        expect(client.index.mock.calls[1][0].document.run_as_owner).toBeUndefined();
        expect(client.index.mock.calls[1][0].document.run_as_activation_id).toBeUndefined();
        expect(core.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(1);
      }
    );

    it.each([{ tags: ['updated'] }, { yaml: lightweightWorkflowYaml }])(
      'keeps stored fields on a save with the flag off (%j)',
      async (change) => {
        const { request, client, service } = setup(false);
        client.search.mockResolvedValue({ hits: { hits: [occSearchHit('existing', stored)] } });
        await service.updateWorkflow('existing', { ...change, ...forged }, 'default', request, {
          isManaged: false,
        });
        expect(client.index.mock.calls[0][0].document).toMatchObject(stored);
      }
    );
  });

  describe('prepareWorkflowDocumentForStorage', () => {
    it('uses lightweight validation only when explicitly requested', async () => {
      const { deps } = makeDeps();
      const service = new WorkflowCrudService(deps);

      await service.prepareWorkflowDocumentForStorage({
        isManaged: false,
        id: 'managed-workflow',
        yaml: lightweightWorkflowYaml,
        actor: 'system',
        lightweightValidation: true,
        now: new Date('2024-01-01T00:00:00.000Z'),
        spaceId: 'default',
        request: { auth: { credentials: { username: 'alice' } } } as any,
      });

      expect(deps.validationService.getWorkflowZodSchema).not.toHaveBeenCalled();
    });
  });

  describe('getWorkflow', () => {
    it('rejects incomplete lookups instead of treating the workflow as missing', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ timed_out: true, hits: { hits: [] } });
      const service = new WorkflowCrudService(deps);

      await expect(
        service.getWorkflow('wf-1', 'default', { includeDeleted: true })
      ).rejects.toThrow('Could not read workflow wf-1 from an incomplete search.');
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
    });

    it('returns WorkflowDetailDto for existing workflow', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [occSearchHit('wf-1')] } });

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflow('wf-1', 'default');

      expect(result).not.toBeNull();
      expect(result?.id).toBe('wf-1');
      expect(result?.name).toBe('Test Workflow');
      expect(result?.createdAt).toBe('2024-01-01T00:00:00.000Z');
    });

    it('returns null when no hits returned', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflow('wf-missing', 'default');

      expect(result).toBeNull();
    });

    it('returns null on 404 error', async () => {
      const { deps, client } = makeDeps();
      const notFoundError = new errors.ResponseError({
        statusCode: 404,
        body: { error: { type: 'index_not_found_exception' } },
        headers: {},
        warnings: [],
        meta: {} as any,
      });
      client.search.mockRejectedValue(notFoundError);

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflow('wf-1', 'default');

      expect(result).toBeNull();
    });

    it('re-throws non-404 errors', async () => {
      const { deps, client } = makeDeps();
      const serverError = new Error('internal server error');
      client.search.mockRejectedValue(serverError);

      const service = new WorkflowCrudService(deps);

      await expect(service.getWorkflow('wf-1', 'default')).rejects.toThrow('internal server error');
    });

    it('excludes soft-deleted workflows by default', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.getWorkflow('wf-1', 'default');

      const query = client.search.mock.calls[0][0].query.bool;
      expect(query.must_not).toContainEqual({ exists: { field: 'deleted_at' } });
    });

    it('includes soft-deleted workflows when opted in', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.getWorkflow('wf-1', 'default', { includeDeleted: true });

      const query = client.search.mock.calls[0][0].query.bool;
      expect(query.must_not ?? []).not.toContainEqual({ exists: { field: 'deleted_at' } });
    });
  });

  it('rejects a conditional write conflict without retrying', async () => {
    const { deps, client } = makeDeps();
    client.index.mockRejectedValue(Object.assign(new Error('conflict'), { statusCode: 409 }));
    const service = new WorkflowCrudService(deps);
    const document = makeSource();

    await expect(
      service.writeWorkflowDocumentWithOcc('wf-1', 'default', {
        document,
        previousDocument: document,
        ifSeqNo: 5,
        ifPrimaryTerm: 1,
      })
    ).rejects.toBeInstanceOf(WorkflowConflictError);

    expect(client.index).toHaveBeenCalledTimes(1);
    expect(client.index).toHaveBeenCalledWith(
      expect.objectContaining({ document, if_seq_no: 5, if_primary_term: 1 })
    );
    expect(client.search).not.toHaveBeenCalled();
  });

  describe('getWorkflowsByIds', () => {
    it.each([
      { timed_out: true, failed: 0 },
      { timed_out: false, failed: 1 },
    ])('rejects incomplete ACL lookups: %j', async ({ timed_out, failed }) => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        timed_out,
        _shards: { total: 1, successful: 1 - failed, failed },
        hits: { hits: [] },
      });
      const service = new WorkflowCrudService(deps);

      await expect(service.getWorkflowsByIds(['wf-1'], 'default')).rejects.toThrow(
        'Could not determine workflow access from an incomplete search.'
      );
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
    });

    it('returns empty array for empty ids without querying storage', async () => {
      const { deps, client } = makeDeps();

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflowsByIds([], 'default');

      expect(result).toEqual([]);
      expect(client.search).not.toHaveBeenCalled();
    });

    it('maps hits to WorkflowDetailDto array', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            { _id: 'wf-1', _source: makeSource({ name: 'First' }) },
            { _id: 'wf-2', _source: makeSource({ name: 'Second' }) },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflowsByIds(['wf-1', 'wf-2'], 'default');

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('wf-1');
      expect(result[0].name).toBe('First');
      expect(result[1].id).toBe('wf-2');
      expect(result[1].name).toBe('Second');
    });

    it('passes ids as terms query and sets size to ids length', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: { hits: [] },
      });

      const service = new WorkflowCrudService(deps);
      await service.getWorkflowsByIds(['wf-1', 'wf-2', 'wf-3'], 'default');

      const searchCall = client.search.mock.calls[0][0];
      expect(searchCall.size).toBe(3);
      expect(searchCall.track_total_hits).toBe(false);
      expect(searchCall.query.bool.must).toContainEqual({
        ids: { values: ['wf-1', 'wf-2', 'wf-3'] },
      });
    });
  });

  describe('getWorkflowsSourceByIds', () => {
    it('returns empty array for empty ids without querying storage', async () => {
      const { deps, client } = makeDeps();

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflowsSourceByIds([], 'default');

      expect(result).toEqual([]);
      expect(client.search).not.toHaveBeenCalled();
    });

    it('passes custom source fields when provided', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.getWorkflowsSourceByIds(['wf-1'], 'default', ['name', 'yaml']);

      const searchCall = client.search.mock.calls[0][0];
      expect(searchCall._source).toEqual(['name', 'yaml', 'access_control']);
    });

    it('filters and reads the same workflow version', async () => {
      const { deps, client } = makeDeps();
      const accessControlFilter = { term: { 'access_control.access_mode': 'public' } };
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const service = new WorkflowCrudService(deps);

      await expect(
        service.getWorkflowsSourceByIds(['wf-1'], 'default', ['yaml'], { accessControlFilter })
      ).resolves.toEqual([]);

      expect(client.search).toHaveBeenCalledTimes(1);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({ filter: accessControlFilter }),
          }),
          _source: ['yaml', 'access_control'],
        })
      );
    });

    it('rejects malformed stored ACLs when the caller requests only YAML', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            { _id: 'wf-1', _source: { yaml: 'private data', access_control: { entries: [] } } },
          ],
        },
      });
      const service = new WorkflowCrudService(deps);

      await expect(
        service.getWorkflowsSourceByIds(['wf-1'], 'default', ['yaml'])
      ).rejects.toThrow();
    });

    it('reads more ids than one search returns in several searches', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const ids = Array.from({ length: 10_001 }, (_, index) => `wf-${index}`);

      const service = new WorkflowCrudService(deps);
      await service.getWorkflowsSourceByIds(ids, 'default', ['name']);

      expect(client.search.mock.calls.map(([params]) => params.size)).toEqual([10_000, 1]);
      expect(client.search.mock.calls[0][0]).not.toHaveProperty('allow_partial_search_results');
    });

    it('fails rather than return partial results when asked to', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.getWorkflowsSourceByIds(['wf-1'], 'default', ['name'], {
        allowPartialResults: false,
      });

      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
    });

    it('uses _source: true when no source fields specified', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.getWorkflowsSourceByIds(['wf-1'], 'default');

      const searchCall = client.search.mock.calls[0][0];
      expect(searchCall._source).toBe(true);
    });

    it('returns only the fields present on the narrowed _source (no fabricated undefineds)', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: { name: 'only-name' },
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflowsSourceByIds(['wf-1'], 'default', ['name']);

      expect(result).toEqual([{ id: 'wf-1', name: 'only-name' }]);
      expect('yaml' in result[0]).toBe(false);
      expect('definition' in result[0]).toBe(false);
      expect('enabled' in result[0]).toBe(false);
    });
  });

  describe('getManagedWorkflowDocumentsAllSpaces', () => {
    it('filters managed workflow documents by plugin id when provided', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'system-workflow',
              _source: makeSource({ managed: true, managedBy: 'testPlugin' }),
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.getManagedWorkflowDocumentsAllSpaces({
        pluginId: 'testPlugin',
      });

      expect(result).toEqual([
        {
          id: 'system-workflow',
          source: expect.objectContaining({ managedBy: 'testPlugin' }),
        },
      ]);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: expect.objectContaining({
              must: [{ term: { managed: true } }, { term: { managedBy: 'testPlugin' } }],
              must_not: [{ exists: { field: 'deleted_at' } }],
            }),
          },
        })
      );
    });
  });

  describe('indexCalledWorkflowIds', () => {
    it('stores the workflows that unindexed workflows run, unless they were saved meanwhile', async () => {
      const core = {
        ...coreMock.createStart(),
        elasticsearch: elasticsearchServiceMock.createStart(),
      };
      const { deps, client } = makeDeps(undefined, { getCoreStart: () => core });
      const definition = {
        steps: [{ name: 'run', type: 'workflow.execute', with: { 'workflow-id': 'child' } }],
      };
      core.elasticsearch.client.asInternalUser.mget.mockResolvedValue({
        docs: [
          {
            _index: workflowIndexName,
            _id: 'old',
            found: true,
            _seq_no: 3,
            _primary_term: 2,
            _source: makeSource({ definition } as Partial<WorkflowProperties>),
          },
          {
            _index: workflowIndexName,
            _id: 'saved',
            found: true,
            _seq_no: 4,
            _primary_term: 2,
            _source: makeSource({ calledWorkflowIds: [], calledWorkflowIdsIndexed: true }),
          },
        ],
      } as any);
      client.bulk.mockResolvedValue({ items: [{ index: { status: 200 } }] });

      await new WorkflowCrudService(deps).indexCalledWorkflowIds(['old', 'saved']);

      const { operations } = client.bulk.mock.calls[0][0];
      expect(operations).toEqual([
        {
          index: expect.objectContaining({
            _id: 'old',
            if_seq_no: 3,
            if_primary_term: 2,
            document: expect.objectContaining({
              definition,
              calledWorkflowIds: ['child'],
              calledWorkflowIdsIndexed: true,
            }),
          }),
        },
      ]);
    });
  });

  describe('getWorkflowDocumentsWithVersionByIds', () => {
    const makeMgetDeps = () => {
      const core = {
        ...coreMock.createStart(),
        elasticsearch: elasticsearchServiceMock.createStart(),
      };
      const { deps } = makeDeps(undefined, { getCoreStart: () => core });
      return { deps, mget: core.elasticsearch.client.asInternalUser.mget };
    };

    it('reads every requested id once in real time, across spaces and including deleted documents', async () => {
      const { deps, mget } = makeMgetDeps();
      mget.mockResolvedValue({
        docs: [
          {
            _index: workflowIndexName,
            _id: 'wf-1',
            found: true,
            _seq_no: 3,
            _primary_term: 2,
            _source: makeSource({
              spaceId: 'other',
              deleted_at: new Date('2024-02-01T00:00:00.000Z'),
            }),
          },
          { _index: workflowIndexName, _id: 'wf-2', found: false },
        ],
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.getWorkflowDocumentsWithVersionByIds(['wf-1', 'wf-2', 'wf-1']);

      expect(mget).toHaveBeenCalledWith({
        index: workflowIndexName,
        ids: ['wf-1', 'wf-2'],
        realtime: true,
      });
      expect([...result]).toEqual([
        [
          'wf-1',
          {
            source: expect.objectContaining({ spaceId: 'other', deleted_at: expect.any(Date) }),
            seqNo: 3,
            primaryTerm: 2,
          },
        ],
      ]);
    });

    it('reads no workflows before the workflow index exists', async () => {
      const { deps, mget } = makeMgetDeps();
      mget.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
          headers: {},
          warnings: [],
          meta: {} as any,
        })
      );

      const service = new WorkflowCrudService(deps);

      await expect(service.getWorkflowDocumentsWithVersionByIds(['wf-1'])).resolves.toEqual(
        new Map()
      );
    });

    it('reads no workflows when Elasticsearch answers 200 with index_not_found_exception per document', async () => {
      const { deps, mget } = makeMgetDeps();
      // The real response for a missing index: HTTP 200, with the error on every document.
      mget.mockResolvedValue({
        docs: ['wf-1', 'wf-2'].map((id) => ({
          _index: workflowIndexName,
          _id: id,
          error: {
            type: 'index_not_found_exception',
            reason: `no such index [${workflowIndexName}]`,
          },
        })),
      });

      const service = new WorkflowCrudService(deps);

      await expect(service.getWorkflowDocumentsWithVersionByIds(['wf-1', 'wf-2'])).resolves.toEqual(
        new Map()
      );
    });

    it('throws without retrying instead of reporting a workflow as missing when it cannot be read', async () => {
      const { deps, mget } = makeMgetDeps();
      mget.mockResolvedValue({
        docs: [
          {
            _index: workflowIndexName,
            _id: 'wf-1',
            error: { type: 'illegal_argument_exception', reason: 'invalid read' },
          },
        ],
      });

      const service = new WorkflowCrudService(deps);

      await expect(service.getWorkflowDocumentsWithVersionByIds(['wf-1'])).rejects.toThrow(
        'Could not read workflow wf-1: invalid read'
      );
      expect(mget).toHaveBeenCalledTimes(1);
    });

    describe('while the shard is not ready', () => {
      // The response Elasticsearch gives right after another node or plugin creates the index.
      const shardUnavailableResponse = {
        docs: [
          {
            _index: workflowIndexName,
            _id: 'wf-1',
            error: {
              type: 'no_shard_available_action_exception',
              reason: 'No shard available for [MultiGetShardRequest/unset]',
            },
          },
        ],
      };

      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('reads again until the shard is ready', async () => {
        const { deps, mget } = makeMgetDeps();
        mget
          .mockResolvedValueOnce(shardUnavailableResponse)
          .mockResolvedValueOnce(shardUnavailableResponse)
          .mockResolvedValueOnce({
            docs: [
              {
                _index: workflowIndexName,
                _id: 'wf-1',
                found: true,
                _seq_no: 0,
                _primary_term: 1,
                _source: makeSource(),
              },
            ],
          });

        const service = new WorkflowCrudService(deps);
        const read = service.getWorkflowDocumentsWithVersionByIds(['wf-1']);
        await jest.advanceTimersByTimeAsync(100 + 200);

        await expect(read).resolves.toEqual(
          new Map([['wf-1', { source: expect.any(Object), seqNo: 0, primaryTerm: 1 }]])
        );
        expect(mget).toHaveBeenCalledTimes(3);
      });

      it('throws when the shard is still not ready after the retries', async () => {
        const { deps, mget } = makeMgetDeps();
        mget.mockResolvedValue(shardUnavailableResponse);

        const service = new WorkflowCrudService(deps);
        const read = service.getWorkflowDocumentsWithVersionByIds(['wf-1']);
        const assertion = expect(read).rejects.toThrow(
          new WorkflowIndexUnavailableError(
            'Could not read workflow wf-1: No shard available for [MultiGetShardRequest/unset]'
          )
        );
        await jest.advanceTimersByTimeAsync(100 + 200 + 400 + 800 + 1600);

        await assertion;
        await expect(read).rejects.toBeInstanceOf(WorkflowIndexUnavailableError);
        expect(mget).toHaveBeenCalledTimes(6);
      });
    });
  });

  describe('bulkWriteWorkflowDocuments', () => {
    it('refuses an incompatible trigger in edited YAML even when the definition is invalid', async () => {
      const { deps, client } = makeDeps();
      const yaml = `${lightweightWorkflowYaml}\nsettings:\n  run_as: " INITIATOR "`;
      const source = makeSource({ yaml, enabled: false, valid: false });
      const [result] = await new WorkflowCrudService(deps).bulkWriteWorkflowDocuments([
        {
          id: 'wf-existing',
          previous: { source, seqNo: 1, primaryTerm: 1 },
          document: { ...source, yaml: yaml.replace('type: manual', 'type: cases.created') },
        },
      ]);
      expect(result.status === 'failed' && result.error.message).toContain(
        'choose Owner or a service account'
      );
      expect(client.bulk).not.toHaveBeenCalled();
    });

    it('creates new documents and updates existing ones against their seq_no in one refreshed request', async () => {
      const { deps, client } = makeDeps();
      client.bulk.mockResolvedValue({
        items: [
          { create: { _id: 'wf-new', status: 201 } },
          { index: { _id: 'wf-updated', status: 200 } },
          { index: { _id: 'wf-raced', status: 409, error: { type: 'version_conflict' } } },
          { create: { _id: 'wf-broken', status: 400, error: { type: 'x', reason: 'bad doc' } } },
        ],
      });
      const document = makeSource();
      const previous = { source: makeSource(), seqNo: 4, primaryTerm: 2 };

      const service = new WorkflowCrudService(deps);
      const results = await service.bulkWriteWorkflowDocuments([
        { id: 'wf-new', document },
        { id: 'wf-updated', document, previous },
        { id: 'wf-raced', document, previous },
        { id: 'wf-broken', document },
      ]);

      expect(client.bulk).toHaveBeenCalledWith({
        operations: [
          { create: { _id: 'wf-new', document } },
          { index: { _id: 'wf-updated', document, if_seq_no: 4, if_primary_term: 2 } },
          { index: { _id: 'wf-raced', document, if_seq_no: 4, if_primary_term: 2 } },
          { create: { _id: 'wf-broken', document } },
        ],
        refresh: true,
      });
      expect(results).toEqual([
        { status: 'written' },
        { status: 'written' },
        { status: 'conflict' },
        { status: 'failed', error: new Error('bad doc') },
      ]);
    });

    it('refuses documents that carry or replace a service-account binding', async () => {
      const { deps, client } = makeDeps();
      client.bulk.mockResolvedValue({ items: [{ create: { _id: 'wf-plain', status: 201 } }] });
      const bound = makeSource({
        definition: {
          version: '1',
          name: 'Test',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [],
          settings: { run_as: 'service-account-1' },
        },
      });

      const service = new WorkflowCrudService(deps);
      const results = await service.bulkWriteWorkflowDocuments([
        { id: 'wf-binds', document: bound },
        {
          id: 'wf-unbinds',
          document: makeSource(),
          previous: { source: bound, seqNo: 1, primaryTerm: 1 },
        },
        { id: 'wf-plain', document: makeSource() },
      ]);

      expect(client.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          operations: [{ create: { _id: 'wf-plain', document: makeSource() } }],
        })
      );
      expect(results.map(({ status }) => status)).toEqual(['failed', 'failed', 'written']);
    });

    it('reports items Elasticsearch rejected as too busy as rejected, not failed', async () => {
      const { deps, client } = makeDeps();
      client.bulk.mockResolvedValue({
        items: [
          { create: { _id: 'wf-written', status: 201 } },
          {
            create: {
              _id: 'wf-rejected',
              status: 429,
              error: { type: 'es_rejected_execution_exception', reason: 'queue full' },
            },
          },
        ],
      });

      const service = new WorkflowCrudService(deps);
      const results = await service.bulkWriteWorkflowDocuments([
        { id: 'wf-written', document: makeSource() },
        { id: 'wf-rejected', document: makeSource() },
      ]);

      expect(results).toEqual([
        { status: 'written' },
        { status: 'rejected', error: new Error('queue full') },
      ]);
    });

    it.each([502, 503, 504])(
      'reports items that failed with status %i as index unavailable',
      async (status) => {
        const { deps, client } = makeDeps();
        client.bulk.mockResolvedValue({
          items: [
            {
              create: {
                _id: 'wf-unavailable',
                status,
                error: { type: 'node_not_connected_exception', reason: 'node disconnected' },
              },
            },
          ],
        });

        const service = new WorkflowCrudService(deps);
        const [result] = await service.bulkWriteWorkflowDocuments([
          { id: 'wf-unavailable', document: makeSource() },
        ]);

        expect(result.status === 'failed' && result.error).toBeInstanceOf(
          WorkflowIndexUnavailableError
        );
      }
    );

    it('reports items that failed for good with a plain error', async () => {
      const { deps, client } = makeDeps();
      client.bulk.mockResolvedValue({
        items: [
          {
            create: {
              _id: 'wf-invalid',
              status: 400,
              error: { type: 'document_parsing_exception', reason: 'strict mapping' },
            },
          },
        ],
      });

      const service = new WorkflowCrudService(deps);
      const [result] = await service.bulkWriteWorkflowDocuments([
        { id: 'wf-invalid', document: makeSource() },
      ]);

      expect(result.status === 'failed' && result.error).not.toBeInstanceOf(
        WorkflowIndexUnavailableError
      );
    });

    it('reports items whose shard was not available with an index unavailable error', async () => {
      const { deps, client } = makeDeps();
      client.bulk.mockResolvedValue({
        items: [
          {
            create: {
              _id: 'wf-unassigned',
              status: 503,
              error: {
                type: 'unavailable_shards_exception',
                reason: 'primary shard is not active',
              },
            },
          },
        ],
      });

      const service = new WorkflowCrudService(deps);
      const [result] = await service.bulkWriteWorkflowDocuments([
        { id: 'wf-unassigned', document: makeSource() },
      ]);

      expect(result).toEqual({
        status: 'failed',
        error: new WorkflowIndexUnavailableError('primary shard is not active'),
      });
      expect(result.status === 'failed' && result.error).toBeInstanceOf(
        WorkflowIndexUnavailableError
      );
    });

    it('reports every item as rejected when Elasticsearch rejects the whole request as too busy', async () => {
      const { deps, client } = makeDeps();
      const tooManyRequests = new errors.ResponseError({
        statusCode: 429,
        body: { error: { type: 'es_rejected_execution_exception' } },
        headers: {},
        warnings: [],
        meta: {} as any,
      });
      client.bulk.mockRejectedValue(tooManyRequests);

      const service = new WorkflowCrudService(deps);
      const results = await service.bulkWriteWorkflowDocuments([
        { id: 'wf-1', document: makeSource() },
        { id: 'wf-2', document: makeSource() },
      ]);

      expect(results).toEqual([
        { status: 'rejected', error: tooManyRequests },
        { status: 'rejected', error: tooManyRequests },
      ]);
    });

    it('throws when the whole request fails for another reason', async () => {
      const { deps, client } = makeDeps();
      client.bulk.mockRejectedValue(new Error('connection reset'));

      const service = new WorkflowCrudService(deps);

      await expect(
        service.bulkWriteWorkflowDocuments([{ id: 'wf-1', document: makeSource() }])
      ).rejects.toThrow('connection reset');
    });
  });

  describe('createWorkflow', () => {
    const validYaml = [
      'name: My Workflow',
      'enabled: true',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step-one',
      '    type: console',
      '    with:',
      '      message: "hi"',
    ].join('\n');

    const request = { auth: { credentials: { username: 'alice' } } } as any;

    it('validates the workflow id format before touching storage', async () => {
      const { deps, client } = makeDeps();
      const service = new WorkflowCrudService(deps);

      await expect(
        service.createWorkflow({ id: 'Invalid ID!', yaml: validYaml }, 'default', request)
      ).rejects.toThrow();
      expect(client.index).not.toHaveBeenCalled();
    });

    it('binds the scheduled task of a new workflow to the yaml it saved', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const scheduledYaml = [
        'name: Scheduled',
        'enabled: true',
        'triggers:',
        '  - type: scheduled',
        '    with:',
        '      every: 5m',
        'steps:',
        '  - name: step',
        '    type: console',
        '    with:',
        '      message: "m"',
      ].join('\n');

      const service = new WorkflowCrudService(deps);
      const { id } = await service.createWorkflow({ yaml: scheduledYaml }, 'default', request);

      const { document } = client.index.mock.calls[0][0];
      expect(taskScheduler.scheduleWorkflowTask).toHaveBeenCalledWith(
        id,
        'default',
        expect.objectContaining({ type: 'scheduled' }),
        { request, definitionHash: computeDefinitionBinding(document) }
      );
    });

    it.each(['owner', 'initiator'] as const)(
      'refuses settings.run_as: %s without writing a document',
      async (runAs) => {
        const { deps, client } = makeDeps();
        client.search.mockResolvedValue({ hits: { hits: [] } });
        const service = new WorkflowCrudService(deps);

        await expect(
          service.createWorkflow(
            { yaml: `${validYaml}\nsettings:\n  run_as: ${runAs}` },
            'default',
            request
          )
        ).rejects.toThrow(workflowPrepare.getRunAsModeUnavailableMessage(runAs));
        expect(client.index).not.toHaveBeenCalled();
        expect(client.bulk).not.toHaveBeenCalled();
      }
    );

    it('indexes a new workflow and returns the resulting DTO', async () => {
      const { deps, client } = makeDeps();
      // No existing workflow for the generated id.
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      const result = await service.createWorkflow({ yaml: validYaml }, 'default', request);

      expect(result.name).toBe('My Workflow');
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.any(String),
          refresh: true,
          document: expect.objectContaining({
            name: 'My Workflow',
            spaceId: 'default',
          }),
        })
      );
      const [{ document }] = client.index.mock.calls[0];
      expect(document).not.toHaveProperty('templateSlug');
      expect(document).not.toHaveProperty('templateOrigin');
    });

    it('stores a workflow that uses a managed-only step as invalid and disabled', async () => {
      jest
        .mocked(getStepExposure)
        .mockImplementation((stepType: string) =>
          stepType === 'console' ? 'managed_only' : 'open'
        );
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.createWorkflow({ yaml: validYaml }, 'default', request);
      jest.mocked(getStepExposure).mockImplementation(() => 'open');

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ valid: false, enabled: false, definition: null }),
        })
      );
    });

    it('stores the template origin of a workflow created from a template', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      const result = await service.createWorkflow({ yaml: validYaml }, 'default', request, {
        templateOrigin: {
          templateSlug: 'triage-alerts',
          templateVersion: '1.2.0',
          templateOrigin: 'catalog',
        },
      });

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            templateSlug: 'triage-alerts',
            templateVersion: '1.2.0',
            templateOrigin: 'catalog',
          }),
        })
      );
      expect(result).toMatchObject({
        templateSlug: 'triage-alerts',
        templateVersion: '1.2.0',
        templateOrigin: 'catalog',
      });
    });

    it('logs workflow create to change history after a successful index', async () => {
      const scopedChangeHistory = { logBulk: jest.fn() };
      const changeHistoryService = {
        isInitialized: () => true,
        asScoped: jest.fn().mockReturnValue(scopedChangeHistory),
      };
      const { deps, client } = makeDeps();
      deps.changeHistoryService = changeHistoryService as any;
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await service.createWorkflow({ yaml: validYaml }, 'default', request);

      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          action: WorkflowChangeHistoryAction.workflowCreate,
          spaceId: 'default',
          scopedChangeHistory,
          workflows: [
            expect.objectContaining({
              document: expect.objectContaining({ name: 'My Workflow' }),
            }),
          ],
        })
      );
    });

    it('does not generate a reserved workflow ID from the YAML name', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const reservedNameYaml = validYaml.replace('name: My Workflow', 'name: system-workflow Copy');

      const service = new WorkflowCrudService(deps);
      const result = await service.createWorkflow({ yaml: reservedNameYaml }, 'default', request);

      expect(result.id).toBe('workflow-system-workflow-copy');
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'workflow-system-workflow-copy',
          op_type: 'create',
          document: expect.objectContaining({
            name: 'system-workflow Copy',
          }),
        })
      );
    });

    it('throws WorkflowConflictError when a user-supplied id matches an existing workflow (including tombstones)', async () => {
      const { deps, client } = makeDeps();
      // checkExistingIds uses an ids query (no bool/must_not) and is index-wide
      // so it implicitly includes tombstones — soft-deleted workflows still have
      // their _id, so they will be returned.
      client.search.mockResolvedValue({
        hits: {
          hits: [{ _id: 'dup-id', _source: makeSource({ name: 'existing' }) }],
        },
      });

      const service = new WorkflowCrudService(deps);
      await expect(
        service.createWorkflow({ id: 'dup-id', yaml: validYaml }, 'default', request)
      ).rejects.toThrow(/already exists/);
      expect(client.index).not.toHaveBeenCalled();

      // The ID-uniqueness check must NOT be space-scoped (workflow IDs are globally
      // unique to preserve the human-readable quality) and must NOT exclude tombstones.
      const searchArgs = client.search.mock.calls[0][0];
      expect(searchArgs.query).toEqual({ ids: { values: ['dup-id'] } });
    });

    // --- Global uniqueness + TOCTOU regression coverage ---------------------
    //
    // Workflow IDs are intentionally globally unique across the whole index
    // (no per-space prefix) so that a generated "human-readable" ID stays
    // human-readable regardless of which space the user is in. The fixes in
    // fix/unique-id-check make two changes that these tests guard:
    //   1. The duplicate-ID search is no longer space-scoped — a candidate
    //      taken in another space must still be detected.
    //   2. index/bulk writes use op_type:'create' so a concurrent writer that
    //      slipped between the precheck and the write surfaces as a 409 the
    //      service can recover from (server-generated → retry; user-supplied
    //      → fail loudly).

    it('produces different IDs for the same base name in two spaces (global uniqueness)', async () => {
      const { deps, client } = makeDeps();
      const yamlA = [
        'name: My Workflow',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: s',
        '    type: console',
        '    with:',
        '      message: "m"',
      ].join('\n');

      // Space A: nothing in the index yet.
      client.search.mockResolvedValueOnce({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      const resultA = await service.createWorkflow({ yaml: yamlA }, 'space-a', request);

      // Space B: the same human-readable base ID ("my-workflow") is now taken
      // globally, so the resolver must skip it and fall through to "my-workflow-1".
      client.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _id: resultA.id, _source: makeSource({ spaceId: 'space-a' }) }],
        },
      });
      const resultB = await service.createWorkflow({ yaml: yamlA }, 'space-b', request);

      expect(resultA.id).toBe('my-workflow');
      expect(resultB.id).toBe('my-workflow-1');
      expect(resultA.id).not.toBe(resultB.id);

      // Both index() calls must use op_type:'create' so a concurrent writer
      // doesn't silently overwrite the other space's document.
      expect(client.index).toHaveBeenCalledTimes(2);
      expect(client.index).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          id: 'my-workflow',
          op_type: 'create',
          document: expect.objectContaining({ spaceId: 'space-a' }),
        })
      );
      expect(client.index).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          id: 'my-workflow-1',
          op_type: 'create',
          document: expect.objectContaining({ spaceId: 'space-b' }),
        })
      );
    });

    it('rejects a user-supplied ID that is taken in another space (global uniqueness)', async () => {
      const { deps, client } = makeDeps();
      // The user picks "shared-id" in space-b, but it is already taken in space-a.
      client.search.mockResolvedValue({
        hits: {
          hits: [{ _id: 'shared-id', _source: makeSource({ spaceId: 'space-a' }) }],
        },
      });

      const service = new WorkflowCrudService(deps);
      await expect(
        service.createWorkflow({ id: 'shared-id', yaml: validYaml }, 'space-b', request)
      ).rejects.toThrow(/already exists/);
      expect(client.index).not.toHaveBeenCalled();
    });

    it('rejects a user-supplied ID that matches a soft-deleted tombstone (any space)', async () => {
      const { deps, client } = makeDeps();
      // A workflow with this ID was soft-deleted earlier — the tombstone still
      // owns the `_id`, so reusing it would resurrect or collide with that doc.
      // The check must surface this case even though the document carries a
      // `deleted_at` timestamp and lives in a different space.
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'recycled-id',
              _source: makeSource({
                spaceId: 'space-other',
                deleted_at: '2024-06-01T00:00:00.000Z' as unknown as null,
              }),
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await expect(
        service.createWorkflow({ id: 'recycled-id', yaml: validYaml }, 'default', request)
      ).rejects.toThrow(/already exists/);
      expect(client.index).not.toHaveBeenCalled();

      // The check must use a flat ids query — a `bool.must_not exists deleted_at`
      // clause would silently let the caller reuse a tombstoned ID, which the
      // human-readable-ID contract forbids.
      const searchArgs = client.search.mock.calls[0][0];
      expect(searchArgs.query).toEqual({ ids: { values: ['recycled-id'] } });
    });

    it('skips a server-generated base ID that matches a soft-deleted tombstone', async () => {
      const { deps, client } = makeDeps();
      // The natural base ID derived from the YAML name ("my-workflow") is a
      // tombstone in some other space. The resolver must walk past it instead
      // of handing it back as available.
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'my-workflow',
              _source: makeSource({
                spaceId: 'space-other',
                deleted_at: '2024-06-01T00:00:00.000Z' as unknown as null,
              }),
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.createWorkflow({ yaml: validYaml }, 'default', request);

      expect(result.id).toBe('my-workflow-1');
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'my-workflow-1', op_type: 'create' })
      );
    });

    it('retries a server-generated ID that loses a TOCTOU race (op_type:create returns 409)', async () => {
      const { deps, client } = makeDeps();
      // Precheck #1 (resolver): nothing exists, picks "my-workflow".
      client.search.mockResolvedValueOnce({ hits: { hits: [] } });
      // Precheck #2 after the 409 (re-resolve): "my-workflow" now appears taken.
      client.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _id: 'my-workflow', _source: makeSource() }],
        },
      });

      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index
        .mockRejectedValueOnce(conflict) // first attempt loses the race
        .mockResolvedValueOnce({ result: 'created', _seq_no: 1, _primary_term: 1 }); // retry succeeds

      const service = new WorkflowCrudService(deps);
      const result = await service.createWorkflow({ yaml: validYaml }, 'default', request);

      expect(result.id).toBe('my-workflow-1');
      expect(client.index).toHaveBeenCalledTimes(2);
      expect(client.index).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ id: 'my-workflow', op_type: 'create' })
      );
      expect(client.index).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ id: 'my-workflow-1', op_type: 'create' })
      );
    });

    it('does NOT retry a user-supplied ID that loses a TOCTOU race (caller picked the ID)', async () => {
      const { deps, client } = makeDeps();
      // Precheck says it is free at the moment of the call.
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index.mockRejectedValueOnce(conflict);

      const service = new WorkflowCrudService(deps);
      await expect(
        service.createWorkflow({ id: 'my-id', yaml: validYaml }, 'default', request)
      ).rejects.toThrow(/already exists/);
      // No retry: caller picked the ID and silently rewriting it would be wrong.
      expect(client.index).toHaveBeenCalledTimes(1);
    });

    it('re-throws non-409 errors from index() without retrying', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const serverErr = Object.assign(new Error('cluster_block_exception'), {
        statusCode: 503,
      });
      client.index.mockRejectedValueOnce(serverErr);

      const service = new WorkflowCrudService(deps);
      await expect(service.createWorkflow({ yaml: validYaml }, 'default', request)).rejects.toThrow(
        /cluster_block_exception/
      );
      expect(client.index).toHaveBeenCalledTimes(1);
    });

    it('gives up after the TOCTOU retry budget when every attempt loses the race', async () => {
      const { deps, client } = makeDeps();
      // Every precheck reports the index is free, but every write loses to a concurrent writer.
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index.mockRejectedValue(conflict);

      const service = new WorkflowCrudService(deps);
      await expect(service.createWorkflow({ yaml: validYaml }, 'default', request)).rejects.toThrow(
        /Failed to allocate a unique workflow id/
      );
      // 1 initial attempt + bounded retries — must NOT be unbounded.
      expect(client.index.mock.calls.length).toBeGreaterThan(1);
      expect(client.index.mock.calls.length).toBeLessThan(20);
    });
  });

  // ---------------------------------------------------------------------------
  // findExistingWorkflowIds
  //
  // These tests verify the semantics that make the import-preflight dryRun
  // useful: the lookup must be index-wide (no space filter) and must include
  // soft-deleted tombstones, exactly mirroring the write-path checkExistingIds.
  // ---------------------------------------------------------------------------
  describe('findExistingWorkflowIds', () => {
    it('returns an empty array when no IDs are provided', async () => {
      const { deps, client } = makeDeps();
      const service = new WorkflowCrudService(deps);
      const result = await service.findExistingWorkflowIds([]);
      expect(result).toEqual([]);
      expect(client.search).not.toHaveBeenCalled();
    });

    it('returns only the subset of IDs that exist', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValueOnce({
        hits: { hits: [{ _id: 'a' }] },
      });
      const service = new WorkflowCrudService(deps);
      const result = await service.findExistingWorkflowIds(['a', 'b', 'c']);
      expect(result).toEqual(['a']);
    });

    it('uses an index-wide ids query (no space filter) so cross-space collisions are detected', async () => {
      // Regression: the old preflight used getWorkflowsSourceByIds which adds a
      // spaceId filter — a document owned by another space was invisible and the
      // conflict was silently missed. findExistingWorkflowIds must use a plain ids
      // query with no bool/must clause so cross-space documents are matched.
      const { deps, client } = makeDeps();
      client.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _id: 'cross-space-id', _source: makeSource({ spaceId: 'space-other' }) }],
        },
      });
      const service = new WorkflowCrudService(deps);
      const result = await service.findExistingWorkflowIds(['cross-space-id']);
      expect(result).toContain('cross-space-id');

      const searchArgs = client.search.mock.calls[0][0];
      expect(searchArgs.query).toEqual({ ids: { values: ['cross-space-id'] } });
      // Must NOT have a bool.must clause that would scope the query to a space.
      expect(searchArgs.query.bool).toBeUndefined();
    });

    it('returns soft-deleted tombstone IDs so import-preflight detects resurrection conflicts', async () => {
      // Regression: the old preflight called mgetWorkflows which excluded docs
      // with deleted_at set. A tombstoned workflow ID therefore appeared free,
      // and the import then failed with an opaque write conflict.
      // findExistingWorkflowIds uses a plain ids query that matches deleted docs.
      const { deps, client } = makeDeps();
      client.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'tombstoned-id',
              _source: makeSource({
                spaceId: 'default',
                deleted_at: '2024-01-01T00:00:00.000Z' as unknown as null,
              }),
            },
          ],
        },
      });
      const service = new WorkflowCrudService(deps);
      const result = await service.findExistingWorkflowIds(['tombstoned-id', 'new-id']);
      expect(result).toContain('tombstoned-id');
      expect(result).not.toContain('new-id');

      // The search must NOT include a must_not deleted_at clause.
      const searchArgs = client.search.mock.calls[0][0];
      expect(searchArgs.query).toEqual({ ids: { values: ['tombstoned-id', 'new-id'] } });
    });
  });

  describe('bulkCreateWorkflows', () => {
    const validYaml = (name: string) =>
      [
        `name: ${name}`,
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: step',
        '    type: console',
        '    with:',
        '      message: "m"',
      ].join('\n');

    const request = { auth: { credentials: { username: 'alice' } } } as any;

    it('returns empty result for an empty workflow list and does not call bulk', async () => {
      const { deps, client } = makeDeps();
      const service = new WorkflowCrudService(deps);

      const result = await service.bulkCreateWorkflows([], 'default', request);

      expect(result).toEqual({ created: [], failed: [] });
      expect(client.bulk).not.toHaveBeenCalled();
    });

    it('fails an item with settings.run_as: owner and writes nothing for it', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      const service = new WorkflowCrudService(deps);

      const result = await service.bulkCreateWorkflows(
        [{ id: 'reserved', yaml: `${validYaml('Reserved')}\nsettings:\n  run_as: owner` }],
        'default',
        request
      );

      expect(result.created).toEqual([]);
      expect(result.failed).toEqual([
        expect.objectContaining({
          id: 'reserved',
          error: workflowPrepare.getRunAsModeUnavailableMessage('owner'),
        }),
      ]);
      expect(client.bulk).not.toHaveBeenCalled();
      expect(client.index).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'stores ownership on new bulk documents (overwrite=%s)',
      async (overwrite) => {
        const core = coreMock.createStart();
        core.userProfile.getCurrentProfileId.mockResolvedValue('creator-profile');
        const { deps, client } = makeDeps(undefined, { getCoreStart: () => core });
        const existing = occSearchHit('existing', {
          owner_id: 'original-owner',
          access_control: { access_mode: 'public', entries: [] },
        });
        client.search.mockResolvedValue({ hits: { hits: overwrite ? [existing] : [] } });
        client.bulk.mockResolvedValue({
          items: [{ create: { _id: 'new-workflow', status: 201 } }],
        });
        const result = await new WorkflowCrudService(deps).bulkCreateWorkflows(
          [
            { id: 'new-workflow', yaml: validYaml('New') },
            ...(overwrite ? [{ id: 'existing', yaml: validYaml('Existing') }] : []),
          ],
          'default',
          request,
          { overwrite }
        );
        expect(result.failed).toEqual([]);
        expect(result.created.find(({ id }) => id === 'new-workflow')).toMatchObject({
          owner_id: 'creator-profile',
          access_control: { access_mode: 'public', entries: [] },
        });
        if (overwrite) {
          expect(result.created.find(({ id }) => id === 'existing')).toMatchObject({
            owner_id: 'original-owner',
            access_control: existing._source.access_control,
          });
        }
      }
    );

    it('maps per-item bulk failures to the failed list while still returning successes', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      // User-supplied IDs surface 409s directly (caller picked the ID, so
      // the service must not silently rewrite it).
      client.bulk.mockResolvedValue({
        items: [
          { create: { _id: 'id-a', status: 201 } },
          {
            create: {
              _id: 'id-b',
              status: 409,
              error: { type: 'version_conflict_engine_exception', reason: 'exists' },
            },
          },
        ],
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [
          { id: 'id-a', yaml: validYaml('A') },
          { id: 'id-b', yaml: validYaml('B') },
        ],
        'default',
        request
      );

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].error).toMatch(/exists/);
    });

    it('overwrite=true indexes existing workflows with OCC metadata', async () => {
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 4, workflowUid: 'uid-kept' }, 7, 2)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 4, workflowUid: 'uid-kept' }, 7, 2)],
          },
        });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 2 });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { ids: { values: ['wf-1'] } },
          seq_no_primary_term: true,
        })
      );
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'wf-1',
          refresh: true,
          if_seq_no: 7,
          if_primary_term: 2,
          document: expect.objectContaining({ version: 5, workflowUid: 'uid-kept' }),
        })
      );
    });

    it('overwrite=true does not assign a workflowUid when the stored document has none', async () => {
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 4 }, 7, 2)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 4 }, 7, 2)],
          },
        });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 2 });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      const indexed = client.index.mock.calls[0][0].document;
      expect(indexed.workflowUid).toBeUndefined();
    });

    it('overwrite=true resurrects a soft-deleted tombstone in the same space', async () => {
      const { deps, client } = makeDeps();
      const tombstoneHit = occSearchHit(
        'wf-deleted',
        {
          deleted_at: '2024-06-01T00:00:00.000Z' as unknown as null,
          version: 3,
          created_at: '2024-01-01T00:00:00.000Z',
          createdBy: 'original-user',
        },
        5,
        1
      );

      client.search
        .mockResolvedValueOnce({ hits: { hits: [tombstoneHit] } })
        .mockResolvedValueOnce({ hits: { hits: [tombstoneHit] } });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 6, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'wf-deleted', yaml: validYaml('Resurrected') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);
      expect(client.search).toHaveBeenLastCalledWith(
        expect.objectContaining({
          seq_no_primary_term: true,
          query: {
            bool: {
              must: [
                { ids: { values: ['wf-deleted'] } },
                {
                  bool: {
                    should: [{ term: { spaceId: 'default' } }, { term: { spaceId: '*' } }],
                    minimum_should_match: 1,
                  },
                },
              ],
              must_not: [],
            },
          },
        })
      );
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'wf-deleted',
          if_seq_no: 5,
          if_primary_term: 1,
          document: expect.objectContaining({
            version: 4,
            deleted_at: null,
            created_at: '2024-01-01T00:00:00.000Z',
            createdBy: 'original-user',
          }),
        })
      );
    });

    it('overwrite=true overwrites a workflow id taken in another space via unscoped OCC metadata', async () => {
      const { deps, client } = makeDeps();
      const otherSpaceHit = occSearchHit(
        'shared-id',
        {
          spaceId: 'space-a',
          version: 2,
          created_at: '2024-01-01T00:00:00.000Z',
          createdBy: 'user-a',
        },
        3,
        1
      );

      client.search.mockResolvedValueOnce({ hits: { hits: [otherSpaceHit] } });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 4, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'shared-id', yaml: validYaml('Taken Over') }],
        'space-b',
        request,
        { overwrite: true }
      );

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);
      expect(client.search).toHaveBeenCalledTimes(1);
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'shared-id',
          if_seq_no: 3,
          if_primary_term: 1,
          document: expect.objectContaining({
            spaceId: 'space-b',
            version: 3,
            created_at: '2024-01-01T00:00:00.000Z',
            createdBy: 'user-a',
          }),
        })
      );
    });

    describe('overwrite=true without read access to the existing workflow', () => {
      const setup = (sourceOverrides: Partial<WorkflowProperties>) => {
        const core = coreMock.createStart();
        core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
        const { deps, client } = makeDeps(undefined, { getCoreStart: () => core });
        client.search.mockResolvedValue({
          hits: { hits: [occSearchHit('wf-1', sourceOverrides, 7, 2)] },
        });
        return { service: new WorkflowCrudService(deps), client };
      };
      const hidden = {
        owner_id: 'owner',
        access_control: { access_mode: 'private' as const, entries: [] },
      };

      it.each([
        ['in the target space', 'default'],
        ['in another space', 'space-a'],
      ])('reports a hidden workflow %s as already existing', async (_, existingSpaceId) => {
        const { service, client } = setup({ ...hidden, spaceId: existingSpaceId });

        const result = await service.bulkCreateWorkflows(
          [{ id: 'wf-1', yaml: validYaml('A') }],
          'default',
          request,
          { overwrite: true }
        );

        expect(result.created).toEqual([]);
        expect(result.failed).toEqual([
          { index: 0, id: 'wf-1', error: "Workflow with id 'wf-1' already exists" },
        ]);
        expect(client.index).not.toHaveBeenCalled();
      });

      it('keeps the access error for a workflow the caller can read but not edit', async () => {
        const { service, client } = setup({
          ...hidden,
          access_control: {
            access_mode: 'private',
            entries: [{ type: 'user', id: 'outsider', role: 'viewer', added_at: '2026-09-10' }],
          },
        });

        const result = await service.bulkCreateWorkflows(
          [{ id: 'wf-1', yaml: validYaml('A') }],
          'default',
          request,
          { overwrite: true }
        );

        expect(result.failed).toEqual([
          { index: 0, id: 'wf-1', error: 'You do not have access to this workflow.' },
        ]);
        expect(client.index).not.toHaveBeenCalled();
      });
    });

    it('overwrite=true retries OCC conflicts for existing workflows', async () => {
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 2 }, 1, 1)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 2 }, 1, 1)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 3 }, 4, 1)],
          },
        });
      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ result: 'updated', _seq_no: 5, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(result.created).toHaveLength(1);
      expect(result.failed).toEqual([]);
      expect(client.index).toHaveBeenCalledTimes(2);
      expect(client.index).toHaveBeenLastCalledWith(
        expect.objectContaining({
          if_seq_no: 4,
          if_primary_term: 1,
          document: expect.objectContaining({ version: 4 }),
        })
      );
    });

    it('overwrite=true logs create for new ids and update for existing ids', async () => {
      mockedLogWorkflowChanges.mockClear();
      const scopedChangeHistory = { logBulk: jest.fn() };
      const changeHistoryService = {
        isInitialized: () => true,
        asScoped: jest.fn().mockReturnValue(scopedChangeHistory),
      };
      const { deps, client } = makeDeps();
      deps.changeHistoryService = changeHistoryService as any;

      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 1 }, 1, 1)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 1 }, 1, 1)],
          },
        });
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'wf-new', status: 201 } }],
      });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 2, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [
          { id: 'wf-existing', yaml: validYaml('Existing') },
          { id: 'wf-new', yaml: validYaml('New') },
        ],
        'default',
        request,
        { overwrite: true }
      );
      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          getAction: expect.any(Function),
          correlationId: expect.any(String),
          scopedChangeHistory,
        })
      );
      const callArgs = mockedLogWorkflowChanges.mock.calls[0][0];
      expect(callArgs.getAction!('wf-new')).toBe(WorkflowChangeHistoryAction.workflowCreate);
      expect(callArgs.getAction!('wf-existing')).toBe(WorkflowChangeHistoryAction.workflowUpdate);
    });

    it('overwrite=true creates new workflows without replacing concurrent inserts', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValueOnce({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'wf-new', status: 201 } }],
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'wf-new', yaml: validYaml('New') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(result.created).toHaveLength(1);
      expect(client.bulk).toHaveBeenCalledWith({
        operations: [
          {
            create: {
              _id: 'wf-new',
              document: expect.objectContaining({ version: 1 }),
            },
          },
        ],
        refresh: 'wait_for',
      });
      const bulkOp = client.bulk.mock.calls[0][0].operations[0].create;
      expect(bulkOp).not.toHaveProperty('if_seq_no');
      expect(bulkOp).not.toHaveProperty('if_primary_term');
      expect(client.index).not.toHaveBeenCalled();
    });

    it('rejects an import when another workflow takes the ID after the access check', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValueOnce({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({
        items: [
          {
            create: {
              _id: 'wf-new',
              status: 409,
              error: {
                type: 'version_conflict_engine_exception',
                reason: 'Document already exists',
              },
            },
          },
        ],
      });
      const result = await new WorkflowCrudService(deps).bulkCreateWorkflows(
        [{ id: 'wf-new', yaml: validYaml('New') }],
        'default',
        request,
        { overwrite: true }
      );
      expect(result.created).toHaveLength(0);
      expect(result.failed).toEqual([expect.objectContaining({ id: 'wf-new' })]);
      expect(client.index).not.toHaveBeenCalled();
    });

    it('overwrite=true logs workflowUpdate for existing ids only', async () => {
      mockedLogWorkflowChanges.mockClear();
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 2 }, 3, 1)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 2 }, 3, 1)],
          },
        });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 4, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-existing', yaml: validYaml('Existing') }],
        'default',
        request,
        { overwrite: true }
      );
      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          getAction: expect.any(Function),
          workflows: [expect.objectContaining({ id: 'wf-existing' })],
        })
      );
      const callArgs = mockedLogWorkflowChanges.mock.calls[0][0];
      expect(callArgs.getAction!('wf-existing')).toBe(WorkflowChangeHistoryAction.workflowUpdate);
    });

    it('overwrite=true logs workflowCreate for new ids only', async () => {
      mockedLogWorkflowChanges.mockClear();
      const { deps, client } = makeDeps();
      client.search.mockResolvedValueOnce({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'wf-new', status: 201 } }],
      });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-new', yaml: validYaml('New') }],
        'default',
        request,
        { overwrite: true }
      );
      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          getAction: expect.any(Function),
          workflows: [expect.objectContaining({ id: 'wf-new' })],
        })
      );
      const createCallArgs = mockedLogWorkflowChanges.mock.calls[0][0];
      expect(createCallArgs.getAction!('wf-new')).toBe(WorkflowChangeHistoryAction.workflowCreate);
    });

    it('overwrite=true preserves version and skips history when YAML is unchanged', async () => {
      mockedLogWorkflowChanges.mockClear();
      const scopedChangeHistory = { logBulk: jest.fn() };
      const changeHistoryService = {
        isInitialized: () => true,
        asScoped: jest.fn().mockReturnValue(scopedChangeHistory),
      };
      const { deps, client } = makeDeps();
      deps.changeHistoryService = changeHistoryService as any;
      const existingYaml = validYaml('Existing');
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 7, yaml: existingYaml }, 3, 1)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 7, yaml: existingYaml }, 3, 1)],
          },
        });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 4, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'wf-existing', yaml: existingYaml }],
        'default',
        request,
        { overwrite: true }
      );

      expect(result.created).toHaveLength(1);
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ version: 7, yaml: existingYaml }),
        })
      );
      expect(mockedLogWorkflowChanges).not.toHaveBeenCalled();
    });

    it('overwrite=true surfaces OCC conflicts as failures after retries are exhausted', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [occSearchHit('wf-1', { version: 2 }, 1, 1)],
        },
      });
      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index.mockRejectedValue(conflict);

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(result.created).toEqual([]);
      expect(result.failed).toEqual([
        expect.objectContaining({
          id: 'wf-1',
          index: 0,
          error: expect.stringContaining('updated concurrently'),
        }),
      ]);
      expect(client.index.mock.calls.length).toBeGreaterThan(1);
    });

    it('overwrite=true batch-reads all ids once before partitioning new vs existing writes', async () => {
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 1 }, 2, 1)],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-existing', { version: 1 }, 2, 1)],
          },
        });
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'wf-new', status: 201 } }],
      });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 3, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [
          { id: 'wf-existing', yaml: validYaml('Existing') },
          { id: 'wf-new', yaml: validYaml('New') },
        ],
        'default',
        request,
        { overwrite: true }
      );

      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { ids: { values: ['wf-existing', 'wf-new'] } },
          seq_no_primary_term: true,
        })
      );
    });

    it('does not overwrite a workflow created after the bulk existence check', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({
        items: [
          {
            create: {
              _id: 'race',
              status: 409,
              error: { type: 'version_conflict_engine_exception', reason: 'already exists' },
            },
          },
        ],
      });
      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'race', yaml: validYaml('Race') }],
        'default',
        request,
        { overwrite: true }
      );
      expect(result.created).toHaveLength(0);
      expect(result.failed).toHaveLength(1);
      expect(client.bulk.mock.calls[0][0].operations[0]).toHaveProperty('create');
      expect(client.index).not.toHaveBeenCalled();
    });

    it('uses conflict-safe create for new IDs even when overwrite is requested', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'id-a', status: 201 } }],
      });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows([{ yaml: validYaml('A') }], 'default', request, {
        overwrite: true,
      });

      const ops = client.bulk.mock.calls[0][0].operations;
      expect(ops[0]).toHaveProperty('create');
      expect(ops[0]).not.toHaveProperty('index');

      client.bulk.mockClear();
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'id-b', status: 201 } }],
      });
      await service.bulkCreateWorkflows([{ yaml: validYaml('B') }], 'default', request);
      const opsNoOverwrite = client.bulk.mock.calls[0][0].operations;
      expect(opsNoOverwrite[0]).toHaveProperty('create');
      expect(opsNoOverwrite[0]).not.toHaveProperty('index');
    });

    it('rejects a user-supplied id that collides with an existing workflow when overwrite=false', async () => {
      const { deps, client } = makeDeps();
      // Initial dup-check search during resolveAndDeduplicateBulkIds.
      client.search.mockResolvedValue({
        hits: {
          hits: [{ _id: 'taken-id', _source: makeSource() }],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'taken-id', yaml: validYaml('taken') }],
        'default',
        request
      );

      expect(result.created).toEqual([]);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('taken-id');
      // bulk must not be issued when every valid entry has been filtered out.
      expect(client.bulk).not.toHaveBeenCalled();
    });

    it('dedupes duplicate user-supplied ids within the same batch (first one wins)', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({
        items: [{ create: { _id: 'same', status: 201 } }],
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [
          { id: 'same', yaml: validYaml('one') },
          { id: 'same', yaml: validYaml('two') },
        ],
        'default',
        request
      );

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('same');
    });

    it('overwrite=true unschedules orphaned tasks when the new workflow has no scheduled triggers', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;

      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 1 });
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 4 })],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 4 })],
          },
        })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: makeSource({
              enabled: true,
              valid: true,
              definition: {
                name: 'A',
                enabled: true,
                triggers: [{ type: 'manual' }],
                steps: [],
              } as any,
            }),
          })
        );

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(taskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
      expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
    });

    it('overwrite=true reschedules in place when the persisted workflow still has a scheduled trigger', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;

      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 1 });
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 2 })],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 2 })],
          },
        })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: makeSource({
              enabled: true,
              valid: true,
              definition: {
                name: 'A',
                enabled: true,
                triggers: [{ type: 'scheduled', with: { every: '5m' } }],
                steps: [],
              } as any,
            }),
          })
        );

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
      expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'wf-1' }),
        'default',
        request
      );
      expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    });

    it('overwrite=true logs the workflows whose schedule could not be synced', async () => {
      const taskScheduler = makeTaskScheduler();
      taskScheduler.updateWorkflowTasks.mockRejectedValue(new Error('task manager down'));
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;

      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 1 });
      client.search
        .mockResolvedValueOnce({ hits: { hits: [occSearchHit('wf-1', { version: 2 })] } })
        .mockResolvedValueOnce({ hits: { hits: [occSearchHit('wf-1', { version: 2 })] } })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: makeSource({
              enabled: true,
              valid: true,
              definition: {
                name: 'A',
                enabled: true,
                triggers: [{ type: 'scheduled', with: { every: '5m' } }],
                steps: [],
              } as any,
            }),
          })
        );

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(result.created).toHaveLength(1);
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to sync the schedule of workflow wf-1')
      );
      expect(deps.logger.warn).toHaveBeenCalledWith(expect.stringContaining('task manager down'));
    });

    it('overwrite=true unschedules when the persisted workflow has scheduled triggers but is disabled', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;

      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 1 });
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 1 })],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [occSearchHit('wf-1', { version: 1 })],
          },
        })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: makeSource({
              enabled: false,
              valid: true,
              definition: {
                name: 'A',
                enabled: false,
                triggers: [{ type: 'scheduled', with: { every: '5m' } }],
                steps: [],
              } as any,
            }),
          })
        );

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: validYaml('A') }],
        'default',
        request,
        { overwrite: true }
      );

      expect(taskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
      expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
    });

    it('overwrite=false binds the scheduled task of each created workflow to the yaml it saved', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;

      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({ items: [{ create: { _id: 'gen-id', status: 201 } }] });
      const scheduledYaml = [
        'name: Scheduled',
        'enabled: true',
        'triggers:',
        '  - type: scheduled',
        '    with:',
        '      every: 5m',
        'steps:',
        '  - name: step',
        '    type: console',
        '    with:',
        '      message: "m"',
      ].join('\n');

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows([{ yaml: scheduledYaml }], 'default', request);

      const [{ create }] = client.bulk.mock.calls[0][0].operations;
      expect(taskScheduler.scheduleWorkflowTask).toHaveBeenCalledWith(
        create._id,
        'default',
        expect.objectContaining({ type: 'scheduled' }),
        { request, definitionHash: computeDefinitionBinding(create.document) }
      );
    });

    it('overwrite=false keeps the additive schedule path and never issues a post-write re-read', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;

      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({ items: [{ create: { _id: 'gen-id', status: 201 } }] });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows([{ yaml: validYaml('A') }], 'default', request);

      expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
      expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
      expect(taskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
      // Only the ID-resolution search runs — no post-write re-read for `syncSchedulerAfterSave`.
      expect(client.search).toHaveBeenCalledTimes(1);
    });

    // --- Global uniqueness + TOCTOU regression coverage ---------------------

    it('rejects bulk user-supplied IDs that are taken in another space (global uniqueness)', async () => {
      const { deps, client } = makeDeps();
      // resolveAndDeduplicateBulkIds queries existing IDs across the whole index;
      // a hit in another space must still surface as a conflict.
      client.search.mockResolvedValue({
        hits: {
          hits: [{ _id: 'taken', _source: makeSource({ spaceId: 'space-other' }) }],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'taken', yaml: validYaml('A') }],
        'space-current',
        request
      );

      expect(result.created).toEqual([]);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('taken');
      expect(client.bulk).not.toHaveBeenCalled();

      // The lookup must NOT include a spaceId filter — that's the regression
      // we're guarding. The query should be a flat ids query.
      const searchArgs = client.search.mock.calls[0][0];
      expect(searchArgs.query).toEqual({ ids: { values: ['taken'] } });
    });

    it('rejects a bulk user-supplied ID that matches a soft-deleted tombstone', async () => {
      const { deps, client } = makeDeps();
      // The collision lookup must include tombstones — bulk reuse of a
      // soft-deleted ID is just as wrong as direct create reuse.
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'recycled-id',
              _source: makeSource({
                spaceId: 'space-other',
                deleted_at: '2024-06-01T00:00:00.000Z' as unknown as null,
              }),
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'recycled-id', yaml: validYaml('A') }],
        'default',
        request
      );

      expect(result.created).toEqual([]);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('recycled-id');
      expect(client.bulk).not.toHaveBeenCalled();
    });

    it('queries the ID index globally without a spaceId filter for server-generated IDs', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({ items: [{ create: { _id: 'a', status: 201 } }] });

      const service = new WorkflowCrudService(deps);
      await service.bulkCreateWorkflows([{ yaml: validYaml('A') }], 'space-x', request);

      // The collision query must be a flat ids query — no `bool.must` term on spaceId.
      const searchArgs = client.search.mock.calls[0][0];
      expect(searchArgs.query).toMatchObject({ ids: { values: expect.any(Array) } });
      expect(searchArgs.query.bool).toBeUndefined();
    });

    it('retries server-generated bulk entries that hit a 409 in the bulk response', async () => {
      const { deps, client } = makeDeps();
      // First lookup: nothing is taken — resolver picks "my-workflow".
      client.search.mockResolvedValueOnce({ hits: { hits: [] } });
      // First bulk: the only entry loses the race with status 409.
      client.bulk.mockResolvedValueOnce({
        items: [
          {
            create: {
              _id: 'my-workflow',
              status: 409,
              error: { type: 'version_conflict_engine_exception', reason: 'exists' },
            },
          },
        ],
      });
      // Re-resolve lookup: "my-workflow" is now taken in the index.
      client.search.mockResolvedValueOnce({
        hits: { hits: [{ _id: 'my-workflow', _source: makeSource() }] },
      });
      // Second bulk: succeeds with the next candidate "my-workflow-1".
      client.bulk.mockResolvedValueOnce({
        items: [{ create: { _id: 'my-workflow-1', status: 201 } }],
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ yaml: validYaml('My Workflow') }],
        'default',
        request
      );

      expect(result.created).toHaveLength(1);
      expect(result.created[0].id).toBe('my-workflow-1');
      expect(result.failed).toHaveLength(0);
      expect(client.bulk).toHaveBeenCalledTimes(2);
    });

    it('does NOT retry user-supplied bulk entries that hit a 409 in the bulk response', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValueOnce({
        items: [
          {
            create: {
              _id: 'fixed',
              status: 409,
              error: { type: 'version_conflict_engine_exception', reason: 'exists' },
            },
          },
        ],
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.bulkCreateWorkflows(
        [{ id: 'fixed', yaml: validYaml('A') }],
        'default',
        request
      );

      expect(result.created).toEqual([]);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('fixed');
      // User-supplied IDs are surfaced directly — no retry, no second bulk call.
      expect(client.bulk).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateWorkflow', () => {
    const request = { auth: { credentials: { username: 'alice' } } } as any;

    it('throws when the workflow does not exist', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      const service = new WorkflowCrudService(deps);
      await expect(
        service.updateWorkflow('missing', { enabled: false }, 'default', request, {
          isManaged: false,
        })
      ).rejects.toThrow('Workflow with id missing not found');
      expect(client.index).not.toHaveBeenCalled();
    });

    it('refuses YAML with settings.run_as: initiator and keeps the stored version', async () => {
      const { deps, client } = makeDeps();
      const stored = makeSource({ name: 'Before', yaml: 'name: Before', valid: true });
      client.search.mockResolvedValue({
        hits: { hits: [{ _id: 'wf-1', _source: stored, _seq_no: 5, _primary_term: 1 }] },
      });
      const service = new WorkflowCrudService(deps);

      await expect(
        service.updateWorkflow(
          'wf-1',
          {
            yaml: [
              'name: After',
              'settings:',
              '  run_as: initiator',
              'triggers:',
              '  - type: manual',
              'steps:',
              '  - name: log',
              '    type: console',
              '    with:',
              '      message: hi',
            ].join('\n'),
          },
          'default',
          request,
          { isManaged: false }
        )
      ).rejects.toThrow(workflowPrepare.getRunAsModeUnavailableMessage('initiator'));
      expect(client.index).not.toHaveBeenCalled();
      expect(client.bulk).not.toHaveBeenCalled();
    });

    it('patches fields and indexes the merged document', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ name: 'Before', enabled: true, tags: ['t1'] }),
              _seq_no: 5,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.updateWorkflow(
        'wf-1',
        { tags: ['t1', 't2'] } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(result.id).toBe('wf-1');
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'wf-1',
          refresh: true,
          if_seq_no: 5,
          if_primary_term: 1,
          document: expect.objectContaining({
            tags: ['t1', 't2'],
            lastUpdatedBy: 'alice',
          }),
        })
      );
    });

    describe('with a managed-only step in the YAML', () => {
      const yaml = [
        'name: Uses a managed-only step',
        'enabled: true',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: log',
        '    type: console',
        '    with:',
        '      message: hi',
      ].join('\n');

      beforeEach(() => {
        jest
          .mocked(getStepExposure)
          .mockImplementation((stepType: string) =>
            stepType === 'console' ? 'managed_only' : 'open'
          );
      });

      afterEach(() => {
        jest.mocked(getStepExposure).mockImplementation(() => 'open');
      });

      it.each([
        { isManaged: false, valid: false },
        { isManaged: true, valid: true },
      ])('stores valid=$valid when isManaged=$isManaged', async ({ isManaged, valid }) => {
        const { deps, client } = makeDeps();
        client.search.mockResolvedValue({
          hits: {
            hits: [{ _id: 'wf-1', _source: makeSource(), _seq_no: 5, _primary_term: 1 }],
          },
        });

        const service = new WorkflowCrudService(deps);
        await service.updateWorkflow('wf-1', { yaml }, 'default', request, { isManaged });

        expect(client.index).toHaveBeenCalledWith(
          expect.objectContaining({ document: expect.objectContaining({ valid }) })
        );
      });
    });

    it('logs workflow update to change history after a successful write', async () => {
      const scopedChangeHistory = { logBulk: jest.fn() };
      const changeHistoryService = {
        isInitialized: () => true,
        asScoped: jest.fn().mockReturnValue(scopedChangeHistory),
      };
      const { deps, client } = makeDeps();
      deps.changeHistoryService = changeHistoryService as any;
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ name: 'Before', enabled: true, tags: ['t1'], version: 4 }),
              _seq_no: 5,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { tags: ['t1', 't2'] } as any, 'default', request, {
        isManaged: false,
      });

      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          action: WorkflowChangeHistoryAction.workflowUpdate,
          spaceId: 'default',
          scopedChangeHistory,
          workflows: [
            expect.objectContaining({
              id: 'wf-1',
              document: expect.objectContaining({ tags: ['t1', 't2'], version: 5 }),
            }),
          ],
        })
      );
    });

    it('preserves version and skips change history when YAML is unchanged', async () => {
      mockedLogWorkflowChanges.mockClear();
      const scopedChangeHistory = { logBulk: jest.fn() };
      const changeHistoryService = {
        isInitialized: () => true,
        asScoped: jest.fn().mockReturnValue(scopedChangeHistory),
      };
      const { deps, client } = makeDeps();
      deps.changeHistoryService = changeHistoryService as any;
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ version: 4 }),
              _seq_no: 5,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', {} as any, 'default', request, { isManaged: false });

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ version: 4 }),
        })
      );
      expect(mockedLogWorkflowChanges).not.toHaveBeenCalled();
    });

    it('heals legacy missing version and writes change history when YAML is unchanged', async () => {
      mockedLogWorkflowChanges.mockClear();
      const scopedChangeHistory = { logBulk: jest.fn() };
      const changeHistoryService = {
        isInitialized: () => true,
        asScoped: jest.fn().mockReturnValue(scopedChangeHistory),
      };
      const { deps, client } = makeDeps();
      deps.changeHistoryService = changeHistoryService as any;
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ version: undefined }),
              _seq_no: 5,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', {} as any, 'default', request, { isManaged: false });

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ version: 1 }),
        })
      );
      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          workflows: [expect.objectContaining({ id: 'wf-1' })],
        })
      );
    });

    it('records the caller in lastUpdatedBy on every update', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ lastUpdatedBy: 'someone-else' }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { tags: ['new'] } as any, 'default', request, {
        isManaged: false,
      });

      expect(client.index.mock.calls[0][0].document.lastUpdatedBy).toBe('alice');
    });

    it('refreshes scheduled task credentials when editing an enabled scheduled workflow', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      } as any;
      const existingSource = makeSource({
        enabled: true,
        valid: true,
        triggerTypes: ['scheduled'],
        definition: scheduledDefinition,
      });

      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: existingSource,
                _seq_no: 2,
                _primary_term: 1,
              },
            ],
          },
        })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: {
              ...existingSource,
              tags: ['new'],
              lastUpdatedBy: 'alice',
            },
          })
        );

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { tags: ['new'] } as any, 'default', request, {
        isManaged: false,
      });

      expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'wf-1', tags: ['new'] }),
        'default',
        request
      );
      expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    });

    it('warns with the persisted space when scheduler sync is unavailable', async () => {
      const { deps, client } = makeDeps();
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      } as any;
      const existingSource = makeSource({
        spaceId: '*',
        enabled: true,
        valid: true,
        triggerTypes: ['scheduled'],
        definition: scheduledDefinition,
      });

      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: existingSource,
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { tags: ['new'] } as any, 'default', request, {
        isManaged: false,
      });

      expect(deps.logger.warn).toHaveBeenCalledWith(
        'Skipping scheduler sync for workflow wf-1 in space *: task scheduler is unavailable'
      );
    });

    it('retries after a version conflict and merges against a fresh read', async () => {
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ name: 'Before', tags: ['t1'], version: 5 }),
                _seq_no: 5,
                _primary_term: 1,
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({
                  name: 'Concurrent Name',
                  tags: ['t1'],
                  version: 6,
                }),
                _seq_no: 8,
                _primary_term: 1,
              },
            ],
          },
        });

      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ result: 'updated', _seq_no: 9, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      const result = await service.updateWorkflow(
        'wf-1',
        { tags: ['t1', 't2'] } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(result.id).toBe('wf-1');
      expect(client.search).toHaveBeenCalledTimes(2);
      expect(client.search.mock.calls[0][0]).toEqual(
        expect.objectContaining({ seq_no_primary_term: true })
      );
      expect(client.index).toHaveBeenCalledTimes(2);
      expect(client.index).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          id: 'wf-1',
          if_seq_no: 5,
          if_primary_term: 1,
          document: expect.objectContaining({ version: 6 }),
        })
      );
      expect(client.index).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          id: 'wf-1',
          if_seq_no: 8,
          if_primary_term: 1,
          document: expect.objectContaining({
            name: 'Concurrent Name',
            tags: ['t1', 't2'],
            lastUpdatedBy: 'alice',
            version: 7,
          }),
        })
      );
    });

    it('increments version from the existing document on update', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ version: 12 }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { enabled: false }, 'default', request, {
        isManaged: false,
      });

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ version: 13, enabled: false }),
        })
      );
    });

    it('reads global and soft-deleted workflows when applying OCC updates', async () => {
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-global',
              _source: makeSource({ spaceId: '*', tags: ['global'] }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow(
        'wf-global',
        { tags: ['global', 'updated'] } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          seq_no_primary_term: true,
          query: {
            bool: {
              must: [
                { ids: { values: ['wf-global'] } },
                {
                  bool: {
                    should: [{ term: { spaceId: 'default' } }, { term: { spaceId: '*' } }],
                    minimum_should_match: 1,
                  },
                },
              ],
              must_not: [],
            },
          },
        })
      );
    });

    it('validates YAML once per request even when OCC retries after a conflict', async () => {
      const applyYamlUpdateSpy = jest.spyOn(workflowPrepare, 'applyYamlUpdate');
      const { deps, client } = makeDeps({
        search: jest.fn(),
      });
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ yaml: lightweightWorkflowYaml }),
                _seq_no: 1,
                _primary_term: 1,
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ yaml: lightweightWorkflowYaml, name: 'Concurrent Name' }),
                _seq_no: 4,
                _primary_term: 1,
              },
            ],
          },
        });

      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ result: 'updated', _seq_no: 5, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow(
        'wf-1',
        { yaml: lightweightWorkflowYaml } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(applyYamlUpdateSpy).toHaveBeenCalledTimes(1);
      applyYamlUpdateSpy.mockRestore();
    });

    it('applies hoisted YAML patch to the indexed document', async () => {
      const yamlWithoutTopLevelEnabled = [
        'name: Parsed Workflow',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "hi"',
      ].join('\n');
      const parsedDefinition = {
        name: 'Parsed Workflow',
        enabled: true,
        version: '1' as const,
        triggers: [],
        steps: [],
      };

      jest.spyOn(workflowPrepare, 'applyYamlUpdate').mockResolvedValue({
        updatedDataPatch: {
          definition: parsedDefinition,
          name: 'Parsed Workflow',
          enabled: true,
          description: '',
          tags: [],
          triggerTypes: ['manual'],
          valid: true,
          yaml: yamlWithoutTopLevelEnabled,
        },
        validationErrors: [],
        shouldUpdateScheduler: true,
      });

      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ name: 'Stored Name', yaml: 'name: Stored Name' }),
              _seq_no: 3,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.updateWorkflow(
        'wf-1',
        { yaml: yamlWithoutTopLevelEnabled } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(result.validationErrors).toEqual([]);
      expect(result.valid).toBe(true);
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            yaml: yamlWithoutTopLevelEnabled,
            name: 'Parsed Workflow',
            definition: parsedDefinition,
            valid: true,
          }),
        })
      );

      jest.restoreAllMocks();
    });

    it('resolves enabled from fresh existingSource on YAML OCC retry when yaml omits top-level enabled', async () => {
      const yamlWithoutTopLevelEnabled = [
        'name: Parsed Workflow',
        'triggers:',
        '  - type: manual',
        'steps:',
        '  - name: step-one',
        '    type: console',
        '    with:',
        '      message: "hi"',
      ].join('\n');
      const parsedDefinition = {
        name: 'Parsed Workflow',
        enabled: false,
        version: '1' as const,
        triggers: [],
        steps: [],
      };

      jest.spyOn(workflowPrepare, 'applyYamlUpdate').mockResolvedValue({
        updatedDataPatch: {
          definition: parsedDefinition,
          name: 'Parsed Workflow',
          enabled: true,
          description: '',
          tags: [],
          triggerTypes: ['manual'],
          valid: true,
          yaml: yamlWithoutTopLevelEnabled,
        },
        validationErrors: [],
        shouldUpdateScheduler: true,
      });

      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ enabled: false, yaml: yamlWithoutTopLevelEnabled }),
                _seq_no: 1,
                _primary_term: 1,
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ enabled: true, yaml: yamlWithoutTopLevelEnabled }),
                _seq_no: 4,
                _primary_term: 1,
              },
            ],
          },
        });

      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ result: 'updated', _seq_no: 5, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow(
        'wf-1',
        { yaml: yamlWithoutTopLevelEnabled } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(client.index).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          document: expect.objectContaining({ enabled: false }),
        })
      );
      expect(client.index).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          document: expect.objectContaining({
            enabled: true,
            definition: expect.objectContaining({ enabled: true }),
          }),
        })
      );

      jest.restoreAllMocks();
    });

    it('previews the same enabled state that saving YAML without top-level enabled stores', async () => {
      const yamlWithoutTopLevelEnabled = 'name: Parsed Workflow\nsteps: []';
      jest.spyOn(workflowPrepare, 'applyYamlUpdate').mockResolvedValue({
        updatedDataPatch: {
          definition: {
            name: 'Parsed Workflow',
            enabled: true,
            version: '1' as const,
            triggers: [],
            steps: [],
          },
          name: 'Parsed Workflow',
          enabled: true,
          triggerTypes: [],
          valid: true,
          yaml: yamlWithoutTopLevelEnabled,
        },
        validationErrors: [],
        shouldUpdateScheduler: true,
      });

      const service = new WorkflowCrudService(makeDeps().deps);
      const definition = await service.getDefinitionToStore(
        yamlWithoutTopLevelEnabled,
        { id: 'wf-1', enabled: false, managed: false },
        'default',
        request
      );

      expect(definition).toMatchObject({ name: 'Parsed Workflow', enabled: false });
      jest.restoreAllMocks();
    });

    it('previews a draft with settings.run_as: owner, so the save impact check reaches the save that refuses it', async () => {
      const service = new WorkflowCrudService(makeDeps().deps);

      const definition = await service.getDefinitionToStore(
        [
          'name: Nightly triage',
          'settings:',
          '  run_as: owner',
          'triggers:',
          '  - type: manual',
          'steps:',
          '  - name: log',
          '    type: console',
          '    with:',
          '      message: hi',
        ].join('\n'),
        { id: 'wf-1', enabled: true, managed: false },
        'default',
        request
      );

      expect(definition).toMatchObject({ settings: { run_as: 'owner' } });
    });

    it('field-only enabled toggle syncs definition.enabled in the persisted document', async () => {
      // Validates the fix for elastic/security-team#18145:
      // when enabled is toggled without a YAML edit, definition.enabled must
      // be kept in sync with the top-level enabled column so that export/import
      // round-trips preserve the correct enabled state.
      const existingDefinition = {
        name: 'Test Workflow',
        enabled: false,
        version: '1' as const,
        triggers: [],
        steps: [],
      };
      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({
                enabled: false,
                definition: existingDefinition,
                yaml: 'name: Test Workflow',
              }),
              _seq_no: 1,
              _primary_term: 1,
            },
          ],
        },
      });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 2, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      // Field-only update: no yaml key, just enabled: true
      await service.updateWorkflow(
        'wf-1',
        { enabled: true } satisfies Partial<EsWorkflow>,
        'default',
        request,
        { isManaged: false }
      );

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            enabled: true,
            definition: expect.objectContaining({ enabled: true }),
          }),
        })
      );
    });

    it('re-applies field updates against fresh existingSource on each OCC retry', async () => {
      const applyFieldUpdatesSpy = jest.spyOn(workflowPrepare, 'applyFieldUpdates');
      const { deps, client } = makeDeps();
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ name: 'Before', tags: ['t1'] }),
                _seq_no: 5,
                _primary_term: 1,
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: makeSource({ name: 'Concurrent Name', tags: ['t1'] }),
                _seq_no: 8,
                _primary_term: 1,
              },
            ],
          },
        });

      const conflict = Object.assign(new Error('version conflict'), {
        statusCode: 409,
        meta: { statusCode: 409 },
      });
      client.index
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ result: 'updated', _seq_no: 9, _primary_term: 1 });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { tags: ['t1', 't2'] } as any, 'default', request, {
        isManaged: false,
      });

      expect(applyFieldUpdatesSpy).toHaveBeenCalledTimes(2);
      expect(applyFieldUpdatesSpy).toHaveBeenNthCalledWith(
        1,
        { tags: ['t1', 't2'] },
        expect.objectContaining({ name: 'Before' }),
        { secretsEnabled: expect.any(Boolean) }
      );
      expect(applyFieldUpdatesSpy).toHaveBeenNthCalledWith(
        2,
        { tags: ['t1', 't2'] },
        expect.objectContaining({ name: 'Concurrent Name' }),
        { secretsEnabled: expect.any(Boolean) }
      );

      applyFieldUpdatesSpy.mockRestore();
    });

    it('returns hoisted YAML validation errors without changing stored definition', async () => {
      jest.spyOn(workflowPrepare, 'applyYamlUpdate').mockResolvedValue({
        updatedDataPatch: {
          definition: null,
          enabled: false,
          valid: false,
          triggerTypes: [],
        },
        validationErrors: ['YAML parse error'],
        shouldUpdateScheduler: true,
      });

      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({
                definition: {
                  name: 'Existing',
                  enabled: true,
                  version: '1' as const,
                  triggers: [],
                  steps: [],
                },
                valid: true,
              }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.updateWorkflow(
        'wf-1',
        { yaml: 'invalid: yaml:' } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(result.validationErrors).toEqual(['YAML parse error']);
      expect(result.valid).toBe(false);
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            definition: null,
            valid: false,
            enabled: false,
          }),
        })
      );

      jest.restoreAllMocks();
    });

    it('spreads the name from the yaml patch into the stored document', async () => {
      // `applyYamlUpdate` is mocked, so this asserts that `updateWorkflow` spreads the
      // returned patch (including `name`) into the indexed document — not that the name
      // is recovered from the raw YAML (that parsing is covered in workflow_prepare.test.ts).
      jest.spyOn(workflowPrepare, 'applyYamlUpdate').mockResolvedValue({
        updatedDataPatch: {
          definition: null,
          enabled: false,
          valid: false,
          triggerTypes: [],
          name: 'Renamed Invalid Workflow',
        },
        validationErrors: ['YAML schema error'],
        shouldUpdateScheduler: true,
      });

      const { deps, client } = makeDeps();
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ name: 'Old Name', valid: false }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow(
        'wf-1',
        { yaml: 'name: Renamed Invalid Workflow' } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ name: 'Renamed Invalid Workflow' }),
        })
      );

      jest.restoreAllMocks();
    });

    it('skips YAML merge when the zod schema is unavailable', async () => {
      const applyYamlUpdateSpy = jest.spyOn(workflowPrepare, 'applyYamlUpdate');
      const { deps, client } = makeDeps();
      (deps.validationService.getWorkflowZodSchema as jest.Mock).mockResolvedValue(undefined);

      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ name: 'Stored Name', tags: ['keep-me'] }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });

      const service = new WorkflowCrudService(deps);
      const result = await service.updateWorkflow(
        'wf-1',
        { yaml: lightweightWorkflowYaml } as any,
        'default',
        request,
        { isManaged: false }
      );

      expect(applyYamlUpdateSpy).not.toHaveBeenCalled();
      expect(result.validationErrors).toEqual([]);
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            name: 'Stored Name',
            tags: ['keep-me'],
            lastUpdatedBy: 'alice',
          }),
        })
      );

      applyYamlUpdateSpy.mockRestore();
    });

    it('commits enabled: false before unscheduling', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      } as any;
      const existingSource = makeSource({
        enabled: true,
        valid: true,
        triggerTypes: ['scheduled'],
        definition: scheduledDefinition,
      });
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'wf-1',
                _source: existingSource,
                _seq_no: 2,
                _primary_term: 1,
              },
            ],
          },
        })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: makeSource({
              ...existingSource,
              enabled: false,
              definition: { ...scheduledDefinition, enabled: false },
            }),
          })
        );

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { enabled: false }, 'default', request, {
        isManaged: false,
      });

      expect(taskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
      expect(client.index).toHaveBeenCalled();
      expect(client.index.mock.invocationCallOrder[0]).toBeLessThan(
        taskScheduler.unscheduleWorkflowTasks.mock.invocationCallOrder[0]
      );
    });

    it('records the disabled document change before unscheduling fails', async () => {
      const taskScheduler = makeTaskScheduler();
      taskScheduler.unscheduleWorkflowTasks.mockRejectedValue(new Error('tm down'));
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      mockedLogWorkflowChanges.mockClear();
      client.search.mockImplementation(
        readBackAfterWrite(client, {
          _id: 'wf-1',
          _source: makeSource({ enabled: true }),
          _seq_no: 2,
          _primary_term: 1,
        })
      );

      const service = new WorkflowCrudService(deps);
      await expect(
        service.updateWorkflow('wf-1', { enabled: false }, 'default', request, { isManaged: false })
      ).rejects.toThrow('tm down');
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ enabled: false }),
        })
      );
      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({
          action: WorkflowChangeHistoryAction.workflowUpdate,
          workflows: [
            expect.objectContaining({
              id: 'wf-1',
              document: expect.objectContaining({ enabled: false }),
            }),
          ],
        })
      );
      expect(mockedLogWorkflowChanges.mock.invocationCallOrder[0]).toBeLessThan(
        taskScheduler.unscheduleWorkflowTasks.mock.invocationCallOrder[0]
      );
    });

    it('does not unschedule when the workflow is not visible in the requested space', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      client.search.mockResolvedValue({
        hits: {
          hits: [],
        },
      });

      const service = new WorkflowCrudService(deps);
      await expect(
        service.updateWorkflow(
          'workflow-in-another-space',
          { enabled: false },
          'default',
          request,
          { isManaged: false }
        )
      ).rejects.toThrow('Workflow with id workflow-in-another-space not found');

      expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
      expect(client.index).not.toHaveBeenCalled();
    });

    it('does not unschedule when the workflow document write fails', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ enabled: true }),
              _seq_no: 2,
              _primary_term: 1,
            },
          ],
        },
      });
      client.index.mockRejectedValue(new Error('index unavailable'));

      const service = new WorkflowCrudService(deps);
      await expect(
        service.updateWorkflow('wf-1', { enabled: false }, 'default', request, { isManaged: false })
      ).rejects.toThrow('index unavailable');

      expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    });

    it('re-reads a global workflow in the persisted space and does not schedule it', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      } as any;
      const existingSource = makeSource({
        spaceId: '*',
        enabled: true,
        valid: true,
        triggerTypes: ['scheduled'],
        definition: scheduledDefinition,
      });
      client.search.mockImplementation(
        readBackAfterWrite(client, {
          _id: 'wf-1',
          _source: existingSource,
          _seq_no: 2,
          _primary_term: 1,
        })
      );

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { tags: ['new'] } as any, 'default', request, {
        isManaged: false,
      });

      expect(client.search).toHaveBeenCalledTimes(2);
      expect(client.search.mock.calls[1][0]).toEqual(
        expect.objectContaining({
          query: {
            bool: {
              must: [{ ids: { values: ['wf-1'] } }, { term: { spaceId: '*' } }],
            },
          },
        })
      );
      expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
      expect(deps.logger.warn).toHaveBeenCalledWith(
        'Skipping scheduled triggers for global workflow wf-1: scheduling global workflows is not supported yet (elastic/security-team#17380)'
      );
    });

    it('unschedules a global workflow disabled from a named space', async () => {
      const taskScheduler = makeTaskScheduler();
      const { deps, client } = makeDeps();
      (deps as any).getTaskScheduler = () => taskScheduler;
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      } as any;
      const existingSource = makeSource({
        spaceId: '*',
        enabled: true,
        valid: true,
        triggerTypes: ['scheduled'],
        definition: scheduledDefinition,
      });
      client.search
        .mockResolvedValueOnce({
          hits: {
            hits: [{ _id: 'wf-1', _source: existingSource, _seq_no: 2, _primary_term: 1 }],
          },
        })
        .mockImplementationOnce(
          readBackAfterWrite(client, {
            _id: 'wf-1',
            _source: makeSource({
              ...existingSource,
              enabled: false,
              definition: { ...scheduledDefinition, enabled: false },
            }),
          })
        );

      const service = new WorkflowCrudService(deps);
      await service.updateWorkflow('wf-1', { enabled: false }, 'default', request, {
        isManaged: false,
      });

      expect(taskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
      expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
    });
  });

  describe('disableWorkflow', () => {
    it('disables a soft-deleted workflow with OCC and unschedules its triggers', async () => {
      const taskScheduler = {
        ...makeTaskScheduler(),
        bulkUnscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
      };
      const { deps, client } = makeDeps(undefined, {
        getTaskScheduler: () => taskScheduler as any,
      });
      client.search.mockResolvedValue({
        hits: {
          hits: [
            occSearchHit(
              'wf-1',
              { enabled: true, yaml: 'name: Test Workflow\nenabled: true', deleted_at: new Date() },
              7,
              2
            ),
          ],
        },
      });
      client.index.mockResolvedValue({ result: 'updated', _seq_no: 8, _primary_term: 2 });

      await new WorkflowCrudService(deps).disableWorkflow('wf-1', 'default');

      expect(JSON.stringify(client.search.mock.calls[0][0])).not.toContain('deleted_at');
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'wf-1',
          if_seq_no: 7,
          if_primary_term: 2,
          document: expect.objectContaining({
            enabled: false,
            yaml: expect.stringContaining('enabled: false'),
          }),
        })
      );
      expect(taskScheduler.bulkUnscheduleWorkflowTasks).toHaveBeenCalledWith(['wf-1']);
    });
  });

  describe('disableAllWorkflows', () => {
    const request = { auth: { credentials: { username: 'alice' } } } as any;
    const disabledWorkflow = { id: 'wf-1', document: makeSource({ enabled: false }) };

    beforeEach(() => {
      mockedDisableAllWorkflowsLib.mockReset();
      mockedDisableAllWorkflowsLib.mockResolvedValue({
        total: 1,
        disabled: 1,
        failures: [],
        disabledWorkflows: [disabledWorkflow],
      });
    });

    it.each([true, false])(
      'passes the caller manage_security result to bulk disable (%s)',
      async (allowed) => {
        const core = {
          ...coreMock.createStart(),
          elasticsearch: elasticsearchServiceMock.createStart(),
          security: securityServiceMock.createStart(),
        };
        core.security.serviceAccounts.isEnabled.mockReturnValue(true);
        core.elasticsearch.client
          .asScoped()
          .asCurrentUser.security.hasPrivileges.mockResolvedValue({
            username: 'editor',
            has_all_requested: allowed,
            cluster: { manage_security: allowed },
            index: {},
            application: {},
          });
        mockedDisableAllWorkflowsLib.mockResolvedValue({
          total: 0,
          disabled: 0,
          failures: [],
          disabledWorkflows: [],
        });
        const { deps } = makeDeps(undefined, {
          getCoreStart: () => core,
          getServiceAccountBindings: () => core.security.serviceAccounts,
        });
        await new WorkflowCrudService(deps).disableAllWorkflows('default', request);
        expect(core.elasticsearch.client.asScoped).toHaveBeenCalledWith(request);
        expect(mockedDisableAllWorkflowsLib).toHaveBeenCalledWith(
          expect.objectContaining({ canModifyBoundWorkflows: allowed })
        );
      }
    );

    it('passes request to logWorkflowChangesAfterWrite when space-scoped', async () => {
      const logSpy = jest
        .spyOn(WorkflowCrudService.prototype, 'logWorkflowChangesAfterWrite')
        .mockResolvedValue(undefined);
      const { deps } = makeDeps();
      const service = new WorkflowCrudService(deps);

      await service.disableAllWorkflows('default', request);

      expect(logSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          workflows: [disabledWorkflow],
          spaceId: 'default',
          request,
        })
      );

      logSpy.mockRestore();
    });

    it('does not log history when spaceId is omitted', async () => {
      const logSpy = jest
        .spyOn(WorkflowCrudService.prototype, 'logWorkflowChangesAfterWrite')
        .mockResolvedValue(undefined);
      const { deps } = makeDeps();
      const service = new WorkflowCrudService(deps);

      await service.disableAllWorkflows();

      expect(logSpy).not.toHaveBeenCalled();

      logSpy.mockRestore();
    });

    it('omits request on history log when space-scoped but request is not provided', async () => {
      const logSpy = jest
        .spyOn(WorkflowCrudService.prototype, 'logWorkflowChangesAfterWrite')
        .mockResolvedValue(undefined);
      const { deps } = makeDeps();
      const service = new WorkflowCrudService(deps);

      await service.disableAllWorkflows('default');

      expect(logSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          spaceId: 'default',
          request: undefined,
        })
      );

      logSpy.mockRestore();
    });

    it('uses asScoped change history when request is provided', async () => {
      mockedLogWorkflowChanges.mockClear();
      const scopedChangeHistory = { logBulk: jest.fn() };
      const asScoped = jest.fn().mockReturnValue(scopedChangeHistory);
      const asSystemUser = jest.fn();
      const { deps } = makeDeps(undefined, {
        changeHistoryService: {
          isInitialized: () => true,
          asScoped,
          asSystemUser,
        } as any,
      });
      const service = new WorkflowCrudService(deps);

      await service.disableAllWorkflows('default', request);

      expect(asScoped).toHaveBeenCalledWith(request);
      expect(asSystemUser).not.toHaveBeenCalled();
      expect(mockedLogWorkflowChanges).toHaveBeenCalledWith(
        expect.objectContaining({ scopedChangeHistory })
      );
    });
  });
});

describe('WorkflowCrudService administrator writes', () => {
  it.each([false, true])(
    'requires an Editor grant before changing a scheduled workflow (editor=%s)',
    async (isEditor) => {
      const core = coreMock.createStart();
      const request = httpServerMock.createKibanaRequest();
      core.userProfile.getCurrentProfileId.mockResolvedValue('admin');
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(securityServiceMock.createMockAuthenticatedUser({ roles: ['superuser'] }));
      jest
        .mocked(core.elasticsearch.client.asScoped(request).asCurrentUser.security.hasPrivileges)
        .mockResolvedValue({
          has_all_requested: true,
          username: 'admin',
          application: {},
          cluster: {},
          index: {},
        });
      const taskScheduler = new WorkflowTaskScheduler(
        loggerMock.create(),
        taskManagerMock.createStart(),
        async () => null
      );
      jest.spyOn(taskScheduler, 'updateWorkflowTasks').mockResolvedValue();
      jest.spyOn(taskScheduler, 'unscheduleWorkflowTasks').mockResolvedValue();
      const { deps, client } = makeDeps(undefined, {
        getCoreStart: () => core,
        getTaskScheduler: () => taskScheduler,
      });
      client.search.mockImplementation(
        readBackAfterWrite(
          client,
          occSearchHit('scheduled', {
            enabled: true,
            valid: true,
            owner_id: 'owner',
            access_control: {
              access_mode: 'private',
              entries: isEditor
                ? [{ type: 'user', id: 'admin', role: 'editor', added_at: '2026-09-30' }]
                : [],
            },
            definition: {
              version: '1',
              name: 'Scheduled',
              enabled: true,
              triggers: [{ type: 'scheduled', with: { every: '30s' } }],
              steps: [],
            },
          })
        )
      );
      const update = new WorkflowCrudService(deps).updateWorkflow(
        'scheduled',
        { description: 'Fixed typo' },
        'default',
        request,
        { isManaged: false }
      );
      if (isEditor) {
        await expect(update).resolves.toMatchObject({ id: 'scheduled' });
        expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'scheduled' }),
          'default',
          request
        );
        expect(client.index).toHaveBeenCalledWith(
          expect.objectContaining({ document: expect.objectContaining({ owner_id: 'owner' }) })
        );
      } else {
        await expect(update).rejects.toThrow();
        expect(client.index).not.toHaveBeenCalled();
        expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
        expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
      }
    }
  );

  it.each([true, false])(
    'requires an Editor grant for edits and bulk overwrites (admin=%s)',
    async (isAdmin) => {
      const core = coreMock.createStart();
      const request = httpServerMock.createKibanaRequest();
      jest
        .mocked(core.elasticsearch.client.asScoped(request).asCurrentUser.security.hasPrivileges)
        .mockResolvedValue({
          has_all_requested: isAdmin,
          username: 'user',
          application: {},
          cluster: {},
          index: {},
        });
      core.userProfile.getCurrentProfileId.mockResolvedValue('non-owner');
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(
          securityServiceMock.createMockAuthenticatedUser({ roles: isAdmin ? ['superuser'] : [] })
        );
      const { deps, client } = makeDeps(undefined, { getCoreStart: () => core });
      client.search.mockResolvedValue({
        hits: {
          hits: [
            occSearchHit('private-workflow', {
              owner_id: 'owner',
              access_control: { access_mode: 'private', entries: [] },
            }),
          ],
        },
      });
      const service = new WorkflowCrudService(deps);
      const update = service.updateWorkflow(
        'private-workflow',
        { enabled: false },
        'default',
        request,
        { isManaged: false }
      );
      await expect(update).rejects.toThrow();
      expect(client.index).not.toHaveBeenCalled();
      const imported = await service.bulkCreateWorkflows(
        [{ id: 'private-workflow', yaml: lightweightWorkflowYaml }],
        'default',
        request,
        { overwrite: true }
      );
      expect(imported.created).toHaveLength(0);
      expect(imported.failed).toHaveLength(1);
      expect(core.security.audit.asScoped(request).log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'workflow_access_control_denied',
          }),
          message: expect.stringContaining('"entityId":"private-workflow"'),
        })
      );
    }
  );

  it.each([true, false])('requires an Editor grant for disable-all (admin=%s)', async (isAdmin) => {
    const core = coreMock.createStart();
    const request = httpServerMock.createKibanaRequest();
    jest
      .mocked(core.elasticsearch.client.asScoped(request).asCurrentUser.security.hasPrivileges)
      .mockResolvedValue({
        has_all_requested: isAdmin,
        username: 'user',
        application: {},
        cluster: {},
        index: {},
      });
    core.userProfile.getCurrentProfileId.mockResolvedValue('non-owner');
    jest
      .spyOn(core.security.authc, 'getCurrentUser')
      .mockReturnValue(
        securityServiceMock.createMockAuthenticatedUser({ roles: isAdmin ? ['superuser'] : [] })
      );
    const { deps } = makeDeps(undefined, { getCoreStart: () => core });
    mockedDisableAllWorkflowsLib
      .mockReset()
      .mockImplementation(async ({ assertCanEdit, accessControlFilter }) => {
        expect(accessControlFilter).toEqual(
          buildEntityReadAccessQuery({
            profileId: 'non-owner',
            ownerField: 'owner_id',
            accessControlField: 'access_control',
            includeMissing: true,
          })
        );
        const check = () =>
          assertCanEdit?.(
            makeSource({
              owner_id: 'owner',
              access_control: { access_mode: 'private', entries: [] },
            }),
            'private-workflow'
          );
        expect(check).toThrow();
        return { total: 0, disabled: 0, failures: [], disabledWorkflows: [] };
      });
    await new WorkflowCrudService(deps).disableAllWorkflows('default', request);
    expect(mockedDisableAllWorkflowsLib).toHaveBeenCalledTimes(1);
    expect(
      core.elasticsearch.client.asScoped(request).asCurrentUser.security.hasPrivileges
    ).not.toHaveBeenCalled();
  });
});

describe('WorkflowCrudService force deletion access', () => {
  it.each([
    ['legacy', undefined, 'another-user', 'deleted'],
    ['public non-owner', { access_mode: 'public', entries: [] }, 'another-user', 'deleted'],
    ['public API key', { access_mode: 'public', entries: [] }, undefined, 'deleted'],
    ['private owner', { access_mode: 'private', entries: [] }, 'owner', 'deleted'],
    ['private administrator', { access_mode: 'private', entries: [] }, 'admin', 'deleted'],
    ['private API key', { access_mode: 'private', entries: [] }, 'admin-api-key', 'hidden'],
    ['private non-owner', { access_mode: 'private', entries: [] }, 'another-user', 'hidden'],
    [
      'private editor',
      {
        access_mode: 'private',
        entries: [
          {
            type: 'user',
            id: 'another-user',
            role: 'editor',
            added_at: '2026-09-24T00:00:00.000Z',
          },
        ],
      },
      'another-user',
      'forbidden',
    ],
  ] as const)('%s', async (_, accessControl, profileId, outcome) => {
    const core = coreMock.createStart();
    const request = httpServerMock.createKibanaRequest();
    core.userProfile.getCurrentProfileId.mockResolvedValue(profileId ?? null);
    jest.spyOn(core.security.authc, 'getCurrentUser').mockReturnValue(
      securityServiceMock.createMockAuthenticatedUser({
        roles: profileId?.startsWith('admin') ? ['superuser'] : [],
        authentication_type: profileId === 'admin-api-key' ? 'api_key' : 'realm',
      })
    );
    const security = securityMock.createStart();
    security.authz.checkPrivilegesWithRequest.mockReturnValue({
      globally: jest.fn().mockResolvedValue({ hasAllRequested: profileId?.startsWith('admin') }),
      atSpace: jest.fn(),
      atSpaces: jest.fn(),
    });
    const { deps, client } = makeDeps(undefined, {
      getCoreStart: () => core,
      authz: security.authz,
    });
    client.search.mockResolvedValue({
      hits: {
        hits: [
          occSearchHit('wf-1', {
            enabled: false,
            owner_id: 'owner',
            access_control: accessControl && {
              ...accessControl,
              entries: [...accessControl.entries],
            },
          }),
        ],
      },
    });
    client.index.mockResolvedValue({ _seq_no: 6, _primary_term: 1 });
    const result = new WorkflowCrudService(deps).deleteWorkflows(
      ['wf-1'],
      'default',
      {
        force: true,
        acknowledgeAclLoss: accessControl?.access_mode === 'private',
      },
      request
    );

    if (profileId === 'admin') {
      await result;
      expect(core.security.audit.asScoped(request).log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'workflow_access_control_admin_override' }),
        })
      );
    }
    if (outcome === 'deleted') {
      await expect(result).resolves.toMatchObject({ deleted: 1, failures: [] });
      expect(core.elasticsearch.client.asInternalUser.delete).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'wf-1', if_seq_no: 6, if_primary_term: 1 })
      );
    } else {
      if (outcome === 'hidden') {
        await expect(result).resolves.toMatchObject({ deleted: 0, failures: [] });
      } else {
        await expect(result).rejects.toThrow();
      }
      expect(client.index).not.toHaveBeenCalled();
      expect(core.elasticsearch.client.asInternalUser.delete).not.toHaveBeenCalled();
      expect(deps.stepExecutionsDataClient.deleteByQuery).not.toHaveBeenCalled();
    }
  });
});

describe('binding compensation revision reads', () => {
  it('preserves a winning binding using real-time revisions after an OCC conflict', async () => {
    const core = {
      ...coreMock.createStart(),
      security: securityServiceMock.createStart(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    };
    const bindings = core.security.serviceAccounts;
    bindings.isEnabled.mockReturnValue(true);
    core.elasticsearch.client.asScoped().asCurrentUser.security.hasPrivileges.mockResolvedValue({
      has_all_requested: true,
      username: 'owner',
      cluster: { manage_security: true },
      index: {},
      application: {},
    });
    const binding = {
      pluginId: 'workflowsExecutionEngine',
      workloadType: 'workflow',
      workloadId: 'workflow',
      spaceId: 'default',
      serviceAccountId: 'b',
      boundAt: '2026-09-22',
      boundBy: { type: 'user' as const, username: 'owner' },
    };
    bindings.getWorkloadBinding
      .mockResolvedValueOnce({ ...binding, serviceAccountId: 'a' })
      .mockResolvedValueOnce(binding);
    bindings.bindWorkload.mockResolvedValue(binding);
    const revision = {
      _index: '.workflows-workflows',
      _id: 'workflow',
      found: true,
      _seq_no: 1,
      _primary_term: 1,
      _version: 1,
    };
    core.elasticsearch.client.asInternalUser.get.mockResolvedValueOnce({
      ...revision,
      _seq_no: 2,
      _version: 2,
      _source: { spaceId: 'default', definition: { settings: { run_as: 'b' } } },
    });
    const { deps, client } = makeDeps(undefined, {
      getCoreStart: () => core,
      getServiceAccountBindings: () => bindings,
    });
    client.index.mockRejectedValue(new Error('OCC conflict'));
    const previous = makeSource({
      definition: {
        version: '1',
        name: 'Test',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'a' },
      },
    });
    const service = new WorkflowCrudService(deps);
    await expect(
      service.indexWorkflowDocument(
        'workflow',
        makeSource({
          definition: {
            version: '1',
            name: 'Test',
            enabled: true,
            triggers: [{ type: 'manual' }],
            steps: [],
            settings: { run_as: 'b' },
          },
        }),
        {
          previousDocument: previous,
          request: httpServerMock.createKibanaRequest(),
          ifSeqNo: 1,
          ifPrimaryTerm: 1,
        }
      )
    ).rejects.toThrow('OCC conflict');
    expect(core.elasticsearch.client.asInternalUser.get).toHaveBeenCalledTimes(1);
    expect(core.elasticsearch.client.asInternalUser.get).toHaveBeenCalledWith({
      index: '.workflows-workflows',
      id: 'workflow',
      _source_includes: ['definition.settings.run_as', 'deleted_at', 'spaceId'],
      realtime: true,
    });
    expect(bindings.bindWorkload).toHaveBeenCalledTimes(1);
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
  });
});

describe('batched ordinary workflow deletion', () => {
  it('uses one read and one guarded bulk write when service accounts are disabled', async () => {
    const hits = Array.from({ length: 100 }, (_, index) =>
      occSearchHit(`ordinary-${index}`, undefined, index)
    );
    const { deps, client } = makeDeps();
    client.search.mockResolvedValue({ hits: { hits } });
    client.bulk.mockResolvedValue({
      items: hits.map((hit) => ({ index: { _id: hit._id, status: 200 } })),
    });
    const result = await new WorkflowCrudService(deps).deleteWorkflows(
      hits.map((hit) => hit._id),
      'default'
    );
    expect(result.deleted).toBe(100);
    expect(client.search).toHaveBeenCalledTimes(1);
    expect(client.bulk).toHaveBeenCalledTimes(1);
    expect(client.index).not.toHaveBeenCalled();
    expect(client.bulk.mock.calls[0][0].operations).toEqual(
      hits.map((hit) => ({
        index: {
          _id: hit._id,
          if_seq_no: hit._seq_no,
          if_primary_term: hit._primary_term,
          document: expect.objectContaining({ enabled: false, deleted_at: expect.any(Date) }),
        },
      }))
    );
  });

  it('bounds hard-delete concurrency and shares execution-data cleanup across the batch', async () => {
    const core = {
      ...coreMock.createStart(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    };
    const { deps, client } = makeDeps(undefined, { getCoreStart: () => core });
    const hits = Array.from({ length: 25 }, (_, index) => occSearchHit(`ordinary-${index}`));
    client.search.mockResolvedValue({ hits: { hits } });
    let active = 0;
    let maximum = 0;
    client.index.mockImplementation(async () => {
      active++;
      maximum = Math.max(maximum, active);
      await new Promise<void>((resolve) => setImmediate(resolve));
      active--;
      return { result: 'updated', _seq_no: 6, _primary_term: 1 };
    });
    const result = await new WorkflowCrudService(deps).deleteWorkflows(
      hits.map((hit) => hit._id),
      'default',
      { force: true }
    );
    expect(result.deleted).toBe(25);
    expect(maximum).toBeGreaterThan(1);
    expect(maximum).toBeLessThanOrEqual(10);
    expect(client.search).toHaveBeenCalledTimes(1);
    expect(deps.workflowExecutionsDataClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(deps.stepExecutionsDataClient.deleteByQuery).toHaveBeenCalledTimes(1);
  });

  it('does not retry a bulk deletion against a concurrently changed definition', async () => {
    const { deps, client } = makeDeps();
    client.search.mockResolvedValue({
      hits: { hits: [occSearchHit('changed'), occSearchHit('ordinary')] },
    });
    client.bulk.mockResolvedValue({
      items: [
        {
          index: {
            _id: 'changed',
            status: 409,
            error: { type: 'version_conflict_engine_exception', reason: 'changed concurrently' },
          },
        },
        { index: { _id: 'ordinary', status: 200 } },
      ],
    });
    const result = await new WorkflowCrudService(deps).deleteWorkflows(
      ['changed', 'ordinary'],
      'default'
    );
    expect(result.successfulIds).toEqual(['ordinary']);
    expect(result.failures).toEqual([
      { id: 'changed', error: expect.stringContaining('changed concurrently') },
    ]);
    expect(client.bulk).toHaveBeenCalledTimes(1);
    expect(client.search).toHaveBeenCalledTimes(1);
  });
});

describe('deleting hidden and already deleted workflows', () => {
  const hiddenSource = {
    owner_id: 'owner',
    access_control: { access_mode: 'private' as const, entries: [] },
  };

  const setup = () => {
    const core = coreMock.createStart();
    core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
    const { deps, client } = makeDeps(undefined, { getCoreStart: () => core });
    return {
      service: new WorkflowCrudService(deps),
      request: httpServerMock.createKibanaRequest(),
      client,
    };
  };

  it('deletes an already soft-deleted workflow again', async () => {
    const { service, request, client } = setup();
    client.search.mockResolvedValue({
      hits: {
        hits: [
          occSearchHit('gone', {
            enabled: false,
            deleted_at: new Date('2024-02-01T00:00:00.000Z'),
          }),
        ],
      },
    });

    await expect(service.deleteWorkflows(['gone'], 'default', {}, request)).resolves.toEqual({
      total: 1,
      deleted: 1,
      failures: [],
      successfulIds: ['gone'],
    });
  });

  it('skips a hidden workflow in a batch exactly like an unknown one', async () => {
    const { service, request, client } = setup();
    client.bulk.mockResolvedValue({ items: [{ index: { _id: 'visible', status: 200 } }] });
    client.search.mockResolvedValueOnce({
      hits: { hits: [occSearchHit('hidden', hiddenSource), occSearchHit('visible')] },
    });
    const hidden = await service.deleteWorkflows(['hidden', 'visible'], 'default', {}, request);
    client.search.mockResolvedValueOnce({ hits: { hits: [occSearchHit('visible')] } });
    const unknown = await service.deleteWorkflows(['unknown', 'visible'], 'default', {}, request);

    expect(hidden).toEqual({ total: 2, deleted: 1, failures: [], successfulIds: ['visible'] });
    expect(unknown).toEqual(hidden);
    for (const [{ operations }] of client.bulk.mock.calls) {
      expect(operations).toEqual([{ index: expect.objectContaining({ _id: 'visible' }) }]);
    }
  });

  it('skips a single hidden workflow without writing', async () => {
    const { service, request, client } = setup();
    client.search.mockResolvedValue({ hits: { hits: [occSearchHit('hidden', hiddenSource)] } });

    await expect(service.deleteWorkflows(['hidden'], 'default', {}, request)).resolves.toEqual({
      total: 1,
      deleted: 0,
      failures: [],
      successfulIds: [],
    });
    expect(client.index).not.toHaveBeenCalled();
    expect(client.bulk).not.toHaveBeenCalled();
  });
});

describe('bound workflow deletion errors', () => {
  afterEach(() => jest.restoreAllMocks());

  const setup = () => {
    const core = {
      ...coreMock.createStart(),
      security: securityServiceMock.createStart(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    };
    const bindings = core.security.serviceAccounts;
    bindings.isEnabled.mockReturnValue(true);
    core.elasticsearch.client.asScoped().asCurrentUser.security.hasPrivileges.mockResolvedValue({
      has_all_requested: true,
      username: 'owner',
      cluster: { manage_security: true },
      index: {},
      application: {},
    });
    const binding = {
      pluginId: 'workflowsExecutionEngine',
      workloadType: 'workflow',
      workloadId: 'bound',
      spaceId: 'default',
      serviceAccountId: 'account-a',
      boundAt: '2026-09-23',
      boundBy: { type: 'user' as const, username: 'owner' },
    };
    bindings.getWorkloadBinding.mockResolvedValueOnce(binding).mockResolvedValueOnce(null);
    bindings.bindWorkload.mockResolvedValue(binding);
    core.elasticsearch.client.asInternalUser.get.mockResolvedValue({
      _index: '.workflows-workflows',
      _id: 'bound',
      found: true,
      _seq_no: 1,
      _primary_term: 1,
      _version: 1,
      _source: { spaceId: 'default', definition: { settings: { run_as: 'account-a' } } },
    });
    const { deps, client } = makeDeps(undefined, {
      getCoreStart: () => core,
      getServiceAccountBindings: () => bindings,
    });
    client.search.mockImplementation(async (search) => ({
      hits: {
        hits: [
          ...(JSON.stringify(search).includes('ordinary') ? [occSearchHit('ordinary')] : []),
          ...(JSON.stringify(search).includes('bound')
            ? [
                occSearchHit(
                  'bound',
                  {
                    definition: {
                      version: '1',
                      name: 'Bound workflow',
                      enabled: true,
                      triggers: [{ type: 'manual' }],
                      steps: [],
                      settings: { run_as: 'account-a' },
                    },
                  },
                  1
                ),
              ]
            : []),
        ],
      },
    }));
    const conflict = new WorkflowConflictError('Workflow has an active execution', 'bound');
    const deleteDocuments = jest
      .spyOn(workflowDeletion, 'deleteWorkflows')
      .mockImplementation(async ({ ids }) => {
        if (ids.includes('bound')) throw conflict;
        return { total: 1, deleted: 1, failures: [], successfulIds: ['ordinary'] };
      });
    return {
      service: new WorkflowCrudService(deps),
      request: httpServerMock.createKibanaRequest(),
      bindings,
      core,
      deps,
      conflict,
      deleteDocuments,
    };
  };

  it('deletes ordinary items when a bound item is forbidden', async () => {
    const { service, request, core, bindings, deleteDocuments } = setup();
    core.elasticsearch.client.asScoped().asCurrentUser.security.hasPrivileges.mockResolvedValue({
      has_all_requested: false,
      username: 'editor',
      cluster: { manage_security: false },
      index: {},
      application: {},
    });
    deleteDocuments
      .mockReset()
      .mockResolvedValue({ total: 1, deleted: 1, failures: [], successfulIds: ['ordinary'] });
    await expect(
      service.deleteWorkflows(['bound', 'ordinary'], 'default', {}, request)
    ).resolves.toMatchObject({
      deleted: 1,
      successfulIds: ['ordinary'],
      failures: [{ id: 'bound', error: expect.stringContaining('manage_security') }],
    });
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
    expect(deleteDocuments).toHaveBeenCalledTimes(1);
  });

  it('rejects active-execution deletion before touching the binding', async () => {
    const { service, request, deps, bindings, deleteDocuments } = setup();
    jest
      .mocked(deps.executionQueryService.getWorkflowExecutions)
      .mockResolvedValue({ total: 1, results: [], page: 1, size: 1 });
    await expect(
      service.deleteWorkflows(['bound'], 'default', { force: true }, request)
    ).rejects.toThrow('running executions');
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
    expect(deleteDocuments).not.toHaveBeenCalled();
  });

  it('rejects a plain delete of a bound workflow with an active execution', async () => {
    const { service, request, deps, bindings, deleteDocuments } = setup();
    jest
      .mocked(deps.executionQueryService.getWorkflowExecutions)
      .mockResolvedValue({ total: 1, results: [], page: 1, size: 1 });
    await expect(service.deleteWorkflows(['bound'], 'default', {}, request)).rejects.toThrow(
      'Cannot delete workflow with running executions: bound'
    );
    expect(deps.executionQueryService.getWorkflowExecutions).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'bound' }),
      'default'
    );
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
    expect(deleteDocuments).not.toHaveBeenCalled();
  });

  it('keeps a bound workflow with an active execution out of a bulk delete', async () => {
    const { service, request, deps, bindings, deleteDocuments } = setup();
    jest
      .mocked(deps.executionQueryService.getWorkflowExecutions)
      .mockResolvedValue({ total: 1, results: [], page: 1, size: 1 });
    deleteDocuments
      .mockReset()
      .mockResolvedValue({ total: 1, deleted: 1, failures: [], successfulIds: ['ordinary'] });
    await expect(
      service.deleteWorkflows(['bound', 'ordinary'], 'default', {}, request)
    ).resolves.toMatchObject({
      deleted: 1,
      successfulIds: ['ordinary'],
      failures: [{ id: 'bound', error: expect.stringContaining('running executions') }],
    });
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
  });

  it('preserves a concurrent winning binding and returns a typed deletion conflict', async () => {
    const { service, request, bindings, deleteDocuments } = setup();
    bindings.getWorkloadBinding
      .mockReset()
      .mockResolvedValueOnce({
        pluginId: 'workflowsExecutionEngine',
        workloadType: 'workflow',
        workloadId: 'bound',
        spaceId: 'default',
        serviceAccountId: 'account-a',
        boundAt: '2026-09-23',
        boundBy: { type: 'user', username: 'owner' },
      })
      .mockResolvedValueOnce({
        pluginId: 'workflowsExecutionEngine',
        workloadType: 'workflow',
        workloadId: 'bound',
        spaceId: 'default',
        serviceAccountId: 'account-b',
        boundAt: '2026-09-23',
        boundBy: { type: 'user', username: 'owner' },
      });
    deleteDocuments
      .mockReset()
      .mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409, meta: { statusCode: 409 } })
      );
    await expect(service.deleteWorkflows(['bound'], 'default', {}, request)).rejects.toBeInstanceOf(
      WorkflowConflictError
    );
    expect(bindings.unbindWorkload).toHaveBeenCalledTimes(1);
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
  });

  it('rethrows the original single-delete conflict after restoring its binding', async () => {
    const { service, request, bindings, conflict } = setup();
    await expect(
      service.deleteWorkflows(['bound'], 'default', { force: true }, request)
    ).rejects.toBe(conflict);
    expect(bindings.unbindWorkload).toHaveBeenCalledTimes(1);
    expect(bindings.bindWorkload).toHaveBeenCalledWith(request, {
      workloadType: 'workflow',
      workloadId: 'bound',
      serviceAccountId: 'account-a',
    });
  });

  it('retains per-item failures and successes for a multi-workflow delete', async () => {
    const { service, request, conflict, deleteDocuments } = setup();
    await expect(
      service.deleteWorkflows(['bound', 'ordinary'], 'default', { force: true }, request)
    ).resolves.toEqual({
      total: 2,
      deleted: 1,
      failures: [{ id: 'bound', error: conflict.message }],
      successfulIds: ['ordinary'],
    });
    expect(deleteDocuments).toHaveBeenCalledTimes(2);
  });
});

describe('trusted managed service account upgrades', () => {
  afterEach(() => jest.restoreAllMocks());

  const setup = () => {
    const core = {
      ...coreMock.createStart(),
      security: securityServiceMock.createStart(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    };
    const bindings = core.security.serviceAccounts;
    bindings.isEnabled.mockReturnValue(true);
    bindings.getWorkloadBinding.mockResolvedValue({
      pluginId: 'workflowsExecutionEngine',
      workloadType: 'workflow',
      workloadId: 'system-test',
      spaceId: 'default',
      serviceAccountId: 'account-a',
      boundBy: { type: 'user', username: 'installer' },
      boundAt: '2026-09-22',
    });
    const { deps, client } = makeDeps(undefined, {
      getCoreStart: () => core,
      getServiceAccountBindings: () => bindings,
    });
    const service = new WorkflowCrudService(deps);
    const previous = makeSource({
      managed: true,
      managedBy: 'ownerPlugin',
      originManagedWorkflowId: 'system-test',
      managedVersion: 1,
      managedTemplateValues: { serviceAccountId: 'account-a' },
      definition: {
        version: '1',
        name: 'Managed v1',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'account-a' },
      },
    });
    const read = jest.spyOn(service, 'getWorkflowDocumentSource').mockResolvedValue(previous);
    const document = { ...previous, name: 'Managed v2', managedVersion: 2 };
    const params = {
      document,
      ifSeqNo: 5,
      ifPrimaryTerm: 1,
      managedWorkflowUpgrade: { pluginId: 'ownerPlugin', definitionId: 'system-test' },
    };
    const write = () => service.writeWorkflowDocumentWithOcc('system-test', 'default', params);
    return { core, bindings, client, service, previous, document, params, read, write };
  };

  it('upgrades with OCC and preserves the verified binding without user or SA credentials', async () => {
    const { core, bindings, client, document, write } = setup();
    await expect(write()).resolves.toEqual(document);
    expect(client.index).toHaveBeenCalledWith({
      id: 'system-test',
      document,
      if_seq_no: 5,
      if_primary_term: 1,
      refresh: true,
    });
    expect(bindings.getWorkloadBinding).toHaveBeenCalledWith({
      workloadType: 'workflow',
      workloadId: 'system-test',
      spaceId: 'default',
    });
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
    expect(bindings.withScopedRequestForWorkload).not.toHaveBeenCalled();
    expect(core.elasticsearch.client.asScoped).not.toHaveBeenCalled();
  });

  it.each(['account-b', undefined])(
    'rejects changing the run_as identity to %s',
    async (accountId) => {
      const { document, client, bindings, write } = setup();
      if (!document.definition) throw new Error('Missing test definition');
      document.definition = { ...document.definition, settings: { run_as: accountId } };
      await expect(write()).rejects.toThrow('preserve');
      expect(client.index).not.toHaveBeenCalled();
      expect(bindings.bindWorkload).not.toHaveBeenCalled();
      expect(bindings.unbindWorkload).not.toHaveBeenCalled();
    }
  );

  it.each(['missing', 'different', 'disabled'] as const)('rejects a %s binding', async (state) => {
    const { bindings, client, write } = setup();
    if (state === 'disabled') bindings.isEnabled.mockReturnValue(false);
    else if (state === 'missing') bindings.getWorkloadBinding.mockResolvedValue(null);
    else {
      const binding = await bindings.getWorkloadBinding({
        workloadType: 'workflow',
        workloadId: 'system-test',
        spaceId: 'default',
      });
      if (!binding) throw new Error('Missing test binding');
      bindings.getWorkloadBinding.mockResolvedValue({ ...binding, serviceAccountId: 'account-b' });
    }
    await expect(write()).rejects.toThrow();
    expect(client.index).not.toHaveBeenCalled();
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
  });

  it.each([
    { managed: false },
    { managedBy: 'otherPlugin' },
    { originManagedWorkflowId: 'system-other' },
    { spaceId: 'other-space' },
    { deleted_at: '2026-09-23' },
    { managedTemplateValues: { serviceAccountId: 'account-a', extra: 'untrusted' } },
  ])('rejects changed managed metadata %j', async (changed) => {
    const { document, client, write } = setup();
    Object.assign(document, changed);
    await expect(write()).rejects.toThrow('preserve');
    expect(client.index).not.toHaveBeenCalled();
  });

  it('rejects a stored workflow owned by another plugin', async () => {
    const { previous, client, write } = setup();
    previous.managedBy = 'otherPlugin';
    await expect(write()).rejects.toThrow('preserve');
    expect(client.index).not.toHaveBeenCalled();
  });

  it('does not create a missing workflow or binding', async () => {
    const { read, client, bindings, write } = setup();
    read.mockResolvedValue(null);
    await expect(write()).rejects.toThrow('preserve');
    expect(client.index).not.toHaveBeenCalled();
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
  });

  it('cannot authorize a request-scoped managed edit', async () => {
    const { service, params, client } = setup();
    await expect(
      service.writeWorkflowDocumentWithOcc('system-test', 'default', {
        ...params,
        request: httpServerMock.createKibanaRequest(),
      })
    ).rejects.toThrow();
    expect(client.index).not.toHaveBeenCalled();
  });

  it('keeps the normal requestless mutation gate without the trusted upgrade context', async () => {
    const { service, params, client } = setup();
    await expect(
      service.writeWorkflowDocumentWithOcc('system-test', 'default', {
        ...params,
        managedWorkflowUpgrade: undefined,
      })
    ).rejects.toThrow('authenticated request');
    expect(client.index).not.toHaveBeenCalled();
  });

  it('accepts legacy missing template values as empty values', async () => {
    const { previous, document, write } = setup();
    previous.managedTemplateValues = undefined;
    document.managedTemplateValues = null;
    await expect(write()).resolves.toEqual(document);
  });

  it('rejects creating a binding for a previously unbound managed workflow', async () => {
    const { previous, client, bindings, write } = setup();
    if (!previous.definition) throw new Error('Missing test definition');
    previous.definition = { ...previous.definition, settings: {} };
    await expect(write()).rejects.toThrow('preserve');
    expect(client.index).not.toHaveBeenCalled();
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
  });

  it.each([{}, { ifSeqNo: 5 }, { ifPrimaryTerm: 1 }])(
    'requires both OCC fields: %j',
    async (occ) => {
      const { service, params, document, client } = setup();
      await expect(
        service.indexWorkflowDocument('system-test', document, {
          managedWorkflowUpgrade: params.managedWorkflowUpgrade,
          ...occ,
        })
      ).rejects.toThrow('preserve');
      expect(client.index).not.toHaveBeenCalled();
    }
  );

  it('does not compensate or rebind if another document write wins OCC', async () => {
    const { client, bindings, write } = setup();
    const conflict = new Error('OCC conflict');
    client.index.mockRejectedValue(conflict);
    await expect(write()).rejects.toBe(conflict);
    expect(client.index).toHaveBeenCalledTimes(1);
    expect(bindings.bindWorkload).not.toHaveBeenCalled();
    expect(bindings.unbindWorkload).not.toHaveBeenCalled();
  });
});

describe('service account mutation race regressions', () => {
  afterEach(() => jest.restoreAllMocks());

  const setupProbe = (spaceId = 'default') => {
    const core = {
      ...coreMock.createStart(),
      security: securityServiceMock.createStart(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    };
    const bindings = core.security.serviceAccounts;
    bindings.isEnabled.mockReturnValue(true);
    core.elasticsearch.client.asScoped().asCurrentUser.security.hasPrivileges.mockResolvedValue({
      has_all_requested: true,
      username: 'owner',
      cluster: { manage_security: true },
      index: {},
      application: {},
    });
    const { deps, client } = makeDeps(undefined, {
      getCoreStart: () => core,
      getSpaceId: () => spaceId,
      getServiceAccountBindings: () => bindings,
    });
    return { core, bindings, client, service: new WorkflowCrudService(deps) };
  };

  it('lets a non-managing editor switch Owner to a service account, but still checks an unchanged binding', async () => {
    const { service, client, core, bindings } = setupProbe();
    const request = httpServerMock.createKibanaRequest();
    core.userProfile.getCurrentProfileId.mockResolvedValue('editor');
    const source = makeSource({
      yaml: `${lightweightWorkflowYaml}\nsettings:\n  run_as: owner`,
      run_as_owner: { username: 'alice', realm: 'native', profile_uid: 'owner' },
      owner_id: 'owner',
      run_as_activation_id: 'first',
      access_control: {
        access_mode: 'private',
        entries: [{ type: 'user', role: 'editor', id: 'editor', added_at: '2026-01-01' }],
      },
    });
    client.search.mockResolvedValue({ hits: { hits: [occSearchHit('existing', source)] } });
    const afterWrite = jest
      .spyOn(OwnerCredentialProvider.prototype, 'afterWrite')
      .mockResolvedValue();
    const save = () =>
      service.updateWorkflow(
        'existing',
        { yaml: `${lightweightWorkflowYaml}\nsettings:\n  run_as: account-a` },
        'default',
        request,
        { isManaged: false }
      );
    await save();
    expect(bindings.bindWorkload).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ serviceAccountId: 'account-a' })
    );
    const { document } = client.index.mock.calls[0][0];
    expect(document.access_control).toEqual(source.access_control);
    expect(document).not.toHaveProperty('run_as_activation_id');
    expect(afterWrite).toHaveBeenCalledWith(source, document, request);
    client.search.mockResolvedValue({ hits: { hits: [occSearchHit('existing', document)] } });
    core.elasticsearch.client.asScoped().asCurrentUser.security.hasPrivileges.mockResolvedValue({
      username: 'editor',
      has_all_requested: false,
      cluster: { manage_security: false },
      index: {},
      application: {},
    });
    await expect(save()).rejects.toThrow('manage_security');
    expect(client.index).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'keeps the first duplicate ID in a mixed ordinary/bound import (bound first=%s)',
    async (boundFirst) => {
      const { service, client, bindings } = setupProbe();
      client.search.mockResolvedValue({ hits: { hits: [] } });
      client.bulk.mockResolvedValue({ items: [{ create: { _id: 'same', status: 201 } }] });
      const bound = `${lightweightWorkflowYaml}\nsettings:\n  run_as: account-a\n`;
      const yamls = boundFirst
        ? [bound, lightweightWorkflowYaml]
        : [lightweightWorkflowYaml, bound];
      const result = await service.bulkCreateWorkflows(
        yamls.map((yaml) => ({ id: 'same', yaml })),
        'default',
        httpServerMock.createKibanaRequest()
      );
      expect(result.created).toHaveLength(1);
      expect(result.created[0].definition?.settings?.run_as).toBe(
        boundFirst ? 'account-a' : undefined
      );
      expect(result.failed).toEqual([
        { index: 1, id: 'same', error: "Duplicate workflow id 'same' in batch" },
      ]);
      expect(bindings.bindWorkload).toHaveBeenCalledTimes(boundFirst ? 1 : 0);
    }
  );

  it.each([
    {
      label: 'unnamed ACL entry before explicit-ID plain entry',
      unnamedHasAcl: true,
      explicitHasAcl: false,
    },
    {
      label: 'unnamed plain entry before explicit-ID ACL entry',
      unnamedHasAcl: false,
      explicitHasAcl: true,
    },
    {
      label: 'unnamed ACL entry before explicit-ID ACL entry',
      unnamedHasAcl: true,
      explicitHasAcl: true,
    },
  ])(
    'reserves explicit batch IDs before unnamed ACL entries ($label)',
    async ({ unnamedHasAcl, explicitHasAcl }) => {
      const { service, client, core } = setupProbe();
      core.userProfile.getCurrentProfileId.mockResolvedValue('owner');
      const writtenIds = new Set<string>();
      client.search.mockImplementation(async (params: any) => {
        const values: string[] = params?.query?.ids?.values ?? [];
        return {
          hits: {
            hits: values.filter((id) => writtenIds.has(id)).map((id) => ({ _id: id })),
          },
        } as any;
      });
      client.bulk.mockImplementation(async (params: any) => ({
        items: (params.operations as Array<{ create: { _id: string } }>).map(({ create }) => {
          const id = create._id;
          if (writtenIds.has(id)) {
            return { create: { _id: id, status: 409, error: { reason: 'version conflict' } } };
          }
          writtenIds.add(id);
          return { create: { _id: id, status: 201 } };
        }),
      }));
      client.index.mockImplementation(async (params: any) => {
        const id = params.id as string;
        if (writtenIds.has(id)) {
          throw Object.assign(new Error('version conflict'), { statusCode: 409 });
        }
        writtenIds.add(id);
        return { _id: id, _seq_no: 1, _primary_term: 1 } as any;
      });

      const privateAccess = { access_mode: 'private' as const, entries: [] };
      const unnamedYaml = `name: My Workflow\nenabled: false\ntriggers:\n  - type: manual\nsteps:\n  - name: step1\n    type: console\n    with:\n      message: "unnamed"\n`;
      const explicitYaml = `name: Explicit Workflow\nenabled: false\ntriggers:\n  - type: manual\nsteps:\n  - name: step1\n    type: console\n    with:\n      message: "explicit"\n`;

      const result = await service.bulkCreateWorkflows(
        [
          { yaml: unnamedYaml, ...(unnamedHasAcl && { access_control: privateAccess }) },
          {
            id: 'my-workflow',
            yaml: explicitYaml,
            ...(explicitHasAcl && { access_control: privateAccess }),
          },
        ],
        'default',
        httpServerMock.createKibanaRequest()
      );

      expect(result.failed).toEqual([]);
      expect(result.created).toHaveLength(2);
      expect(result.created).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'my-workflow', name: 'Explicit Workflow' }),
          expect.objectContaining({ id: 'my-workflow-1', name: 'My Workflow' }),
        ])
      );
    }
  );

  it('preserves reserved batch IDs across TOCTOU retries in bulkCreateWorkflows', async () => {
    const { service, client, core } = setupProbe();
    core.userProfile.getCurrentProfileId.mockResolvedValue('owner');
    const writtenIds = new Set<string>();
    let firstDailyReportConflict = true;

    client.search.mockImplementation(async (params: any) => {
      const values: string[] = params?.query?.ids?.values ?? [];
      return {
        hits: {
          hits: values.filter((id) => writtenIds.has(id)).map((id) => ({ _id: id })),
        },
      } as any;
    });
    client.bulk.mockImplementation(async (params: any) => ({
      items: (params.operations as Array<{ create: { _id: string } }>).map(({ create }) => {
        const id = create._id;
        // Simulate a concurrent external writer claiming 'daily-report' right before our first bulk write.
        if (id === 'daily-report' && firstDailyReportConflict) {
          firstDailyReportConflict = false;
          writtenIds.add(id);
          return { create: { _id: id, status: 409, error: { reason: 'version conflict' } } };
        }
        if (writtenIds.has(id)) {
          return { create: { _id: id, status: 409, error: { reason: 'version conflict' } } };
        }
        writtenIds.add(id);
        return { create: { _id: id, status: 201 } };
      }),
    }));
    client.index.mockImplementation(async (params: any) => {
      const id = params.id as string;
      if (writtenIds.has(id)) {
        throw Object.assign(new Error('version conflict'), { statusCode: 409 });
      }
      writtenIds.add(id);
      return { _id: id, _seq_no: 1, _primary_term: 1 } as any;
    });

    const unnamedYaml = `name: Daily Report\nenabled: false\ntriggers:\n  - type: manual\nsteps:\n  - name: step1\n    type: console\n    with:\n      message: "unnamed"\n`;
    const explicitYaml = `name: Reserved Report\nenabled: false\ntriggers:\n  - type: manual\nsteps:\n  - name: step1\n    type: console\n    with:\n      message: "reserved"\n`;

    const result = await service.bulkCreateWorkflows(
      [
        { yaml: unnamedYaml },
        {
          id: 'daily-report-1',
          yaml: explicitYaml,
          access_control: { access_mode: 'private', entries: [] },
        },
      ],
      'default',
      httpServerMock.createKibanaRequest()
    );

    expect(result.failed).toEqual([]);
    expect(result.created).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'daily-report-1', name: 'Reserved Report' }),
        expect.objectContaining({ id: 'daily-report-2', name: 'Daily Report' }),
      ])
    );
  });

  it.each([false, true])(
    'rejects a concurrent bind while deleting an initially unbound workflow (force=%s)',
    async (force) => {
      const { service, client, core, bindings } = setupProbe();
      const request = httpServerMock.createKibanaRequest();
      core.elasticsearch.client.asScoped().asCurrentUser.security.hasPrivileges.mockResolvedValue({
        has_all_requested: false,
        username: 'editor',
        cluster: { manage_security: false },
        index: {},
        application: {},
      });
      client.search.mockResolvedValue({ hits: { hits: [occSearchHit('workflow', undefined, 5)] } });
      // The admin's concurrent binding write advances the workflow to revision 6.
      client.index.mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409 })
      );
      await expect(
        service.deleteWorkflows(['workflow'], 'default', { force }, request)
      ).rejects.toBeInstanceOf(WorkflowConflictError);
      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ if_seq_no: 5, if_primary_term: 1 })
      );
      expect(bindings.unbindWorkload).not.toHaveBeenCalled();
      expect(client.bulk).not.toHaveBeenCalled();
      expect(core.elasticsearch.client.asInternalUser.delete).not.toHaveBeenCalled();
    }
  );

  it('does not adopt another space account when a create loses a global ID collision', async () => {
    const { service, client, core, bindings } = setupProbe('space-a');
    const request = httpServerMock.createKibanaRequest();
    const binding = {
      pluginId: 'workflowsExecutionEngine',
      workloadType: 'workflow',
      workloadId: 'workflow',
      spaceId: 'space-a',
      serviceAccountId: 'account-a',
      boundAt: '2026-09-27',
      boundBy: { type: 'user' as const, username: 'owner' },
    };
    bindings.getWorkloadBinding.mockResolvedValueOnce(null).mockResolvedValueOnce(binding);
    bindings.bindWorkload.mockResolvedValue(binding);
    client.index.mockRejectedValue(new Error('ID collision'));
    core.elasticsearch.client.asInternalUser.get.mockResolvedValue({
      _index: '.workflows-workflows',
      _id: 'workflow',
      found: true,
      _seq_no: 2,
      _primary_term: 1,
      _version: 1,
      _source: { spaceId: 'space-b', definition: { settings: { run_as: 'account-b' } } },
    });
    await expect(
      service.indexWorkflowDocument(
        'workflow',
        makeSource({
          spaceId: 'space-a',
          definition: {
            version: '1',
            name: 'Test',
            enabled: true,
            triggers: [{ type: 'manual' }],
            steps: [],
            settings: { run_as: 'account-a' },
          },
        }),
        { create: true, request }
      )
    ).rejects.toThrow('ID collision');
    expect(bindings.bindWorkload).not.toHaveBeenCalledWith(
      request,
      expect.objectContaining({
        serviceAccountId: 'account-b',
      })
    );
  });
});

describe('managed orphan cleanup without a request', () => {
  const ORPHAN = { managedBy: 'removedPlugin', definitionId: 'system-orphan' };

  const setup = ({ runAs = 'account-a' }: { runAs?: string } = {}) => {
    const core = {
      ...coreMock.createStart(),
      security: securityServiceMock.createStart(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    };
    const bindings = core.security.serviceAccounts;
    bindings.isEnabled.mockReturnValue(true);
    const getWorkflowExecutions = jest.fn().mockResolvedValue({ total: 0, results: [] });
    const { deps, client } = makeDeps(undefined, {
      getCoreStart: () => core,
      getServiceAccountBindings: () => bindings,
      executionQueryService: {
        getWorkflowExecutions,
      } as unknown as WorkflowExecutionQueryService,
    });
    const source = makeSource({
      managed: true,
      managedBy: ORPHAN.managedBy,
      originManagedWorkflowId: ORPHAN.definitionId,
      yaml: 'name: Test Workflow\nenabled: true',
      definition: {
        version: '1',
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: runAs ? { run_as: runAs } : {},
      },
    });
    client.search.mockResolvedValue({
      hits: {
        hits: [
          {
            ...occSearchHit('system-orphan', undefined, 5, 1),
            _source: source,
          },
        ],
      },
    });
    client.index.mockResolvedValue({
      result: 'updated',
      _seq_no: 6,
      _primary_term: 1,
    });
    return {
      core,
      bindings,
      client,
      source,
      deps,
      getWorkflowExecutions,
      service: new WorkflowCrudService(deps),
    };
  };

  describe('deleteManagedOrphan', () => {
    const expectBindingUntouched = (bindings: ReturnType<typeof setup>['bindings']) => {
      expect(bindings.bindWorkload).not.toHaveBeenCalled();
      expect(bindings.unbindWorkload).not.toHaveBeenCalled();
      expect(bindings.getWorkloadBinding).not.toHaveBeenCalled();
    };

    it('deletes the observed revision of a bound orphan and leaves its binding', async () => {
      const { core, bindings, client, deps, service } = setup();

      await expect(service.deleteManagedOrphan('system-orphan', 'default', ORPHAN)).resolves.toBe(
        true
      );

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ if_seq_no: 5, if_primary_term: 1 })
      );
      expect(core.elasticsearch.client.asInternalUser.delete).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'system-orphan', if_seq_no: 6, if_primary_term: 1 })
      );
      expectBindingUntouched(bindings);
      expect(core.elasticsearch.client.asScoped).not.toHaveBeenCalled();
      expect(deps.workflowExecutionsDataClient.deleteByQuery).not.toHaveBeenCalled();
      expect(deps.stepExecutionsDataClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it('deletes an unbound orphan', async () => {
      const { core, bindings, service } = setup({ runAs: '' });

      await expect(service.deleteManagedOrphan('system-orphan', 'default', ORPHAN)).resolves.toBe(
        true
      );

      expect(core.elasticsearch.client.asInternalUser.delete).toHaveBeenCalled();
      expectBindingUntouched(bindings);
    });

    it('resolves false when the workflow is already gone', async () => {
      const { client, core, service } = setup();
      client.search.mockResolvedValue({ hits: { hits: [] } });

      await expect(service.deleteManagedOrphan('system-orphan', 'default', ORPHAN)).resolves.toBe(
        false
      );
      expect(core.elasticsearch.client.asInternalUser.delete).not.toHaveBeenCalled();
    });

    it('restores the workflow when a run is found after the disable', async () => {
      const { core, client, getWorkflowExecutions, service } = setup();
      getWorkflowExecutions.mockResolvedValue({ total: 1, results: [] });

      await expect(
        service.deleteManagedOrphan('system-orphan', 'default', ORPHAN)
      ).rejects.toBeInstanceOf(WorkflowConflictError);

      // The disable write, then the restore of the original document.
      expect(client.index).toHaveBeenCalledTimes(2);
      expect(core.elasticsearch.client.asInternalUser.delete).not.toHaveBeenCalled();
    });

    it('fails when a concurrent save wins the guarded delete', async () => {
      const { core, service } = setup();
      core.elasticsearch.client.asInternalUser.delete.mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409 })
      );

      await expect(service.deleteManagedOrphan('system-orphan', 'default', ORPHAN)).rejects.toThrow(
        'version conflict'
      );
    });

    it.each([
      { managed: false },
      { managedBy: 'ownerPlugin' },
      { originManagedWorkflowId: 'system-other' },
      { spaceId: 'other-space' },
    ])('refuses a workflow that no longer matches the sweep snapshot %j', async (changed) => {
      const { client, source, service } = setup();
      Object.assign(source, changed);

      await expect(service.deleteManagedOrphan('system-orphan', 'default', ORPHAN)).rejects.toThrow(
        'observed'
      );
      expect(client.index).not.toHaveBeenCalled();
    });
  });

  describe('disableManagedWorkflowWithoutRequest', () => {
    it('disables a bound orphan with OCC without a request or binding change', async () => {
      const { core, bindings, client, service } = setup();

      await expect(
        service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).resolves.toEqual(expect.objectContaining({ enabled: false }));

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'system-orphan',
          if_seq_no: 5,
          if_primary_term: 1,
          document: expect.objectContaining({
            enabled: false,
            yaml: expect.stringContaining('enabled: false'),
            definition: expect.objectContaining({ settings: { run_as: 'account-a' } }),
          }),
        })
      );
      expect(bindings.getWorkloadBinding).not.toHaveBeenCalled();
      expect(bindings.bindWorkload).not.toHaveBeenCalled();
      expect(bindings.unbindWorkload).not.toHaveBeenCalled();
      expect(core.elasticsearch.client.asScoped).not.toHaveBeenCalled();
    });

    it('reads only live workflows', async () => {
      const { client, service } = setup();

      await service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN);

      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: expect.objectContaining({
              must_not: expect.arrayContaining([{ exists: { field: 'deleted_at' } }]),
            }),
          },
        })
      );
    });

    it.each([
      ['missing', null],
      ['not managed', { managed: false }],
      ['already off', { enabled: false }],
    ] as const)('resolves to null without writing when the workflow is %s', async (_, changed) => {
      const { client, source, service } = setup();
      if (changed) {
        Object.assign(source, changed);
      } else {
        client.search.mockResolvedValue({ hits: { hits: [] } });
      }

      await expect(
        service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).resolves.toBeNull();
      expect(client.index).not.toHaveBeenCalled();
    });

    it('fails instead of resolving to null when the guarded read is incomplete', async () => {
      const { client, service } = setup();
      client.search.mockResolvedValue({ timed_out: true, hits: { hits: [] } });

      await expect(
        service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).rejects.toThrow('incomplete search');
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
      expect(client.index).not.toHaveBeenCalled();
    });

    it('switches a bound workflow off for its registered owner without a binding change', async () => {
      const { bindings, client, source, service } = setup();
      source.managedBy = 'ownerPlugin';
      const owner = { managedBy: 'ownerPlugin', definitionId: 'system-orphan' };

      await expect(
        service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', owner)
      ).resolves.toEqual(
        expect.objectContaining({
          enabled: false,
          definition: expect.objectContaining({ settings: { run_as: 'account-a' } }),
        })
      );
      expect(client.index).toHaveBeenCalledTimes(1);
      expect(bindings.bindWorkload).not.toHaveBeenCalled();
      expect(bindings.unbindWorkload).not.toHaveBeenCalled();
    });

    // A lost OCC write re-reads the workflow; the re-read decides whether to write again.
    const loseFirstWriteThenReread = (
      { client, source }: ReturnType<typeof setup>,
      reread: WorkflowProperties | null
    ) => {
      client.search
        .mockResolvedValueOnce({
          hits: { hits: [{ ...occSearchHit('system-orphan', undefined, 5, 1), _source: source }] },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: reread
              ? [{ ...occSearchHit('system-orphan', undefined, 6, 1), _source: reread }]
              : [],
          },
        });
      client.index.mockRejectedValueOnce(Object.assign(new Error('conflict'), { statusCode: 409 }));
    };

    it('skips the write when the re-read finds the workflow already disabled', async () => {
      const context = setup();
      loseFirstWriteThenReread(context, { ...context.source, enabled: false });

      await expect(
        context.service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).resolves.toBeNull();
      expect(context.client.index).toHaveBeenCalledTimes(1);
    });

    it('skips the write when the re-read no longer finds the workflow because it was soft-deleted', async () => {
      const context = setup();
      // The live-only read filters out the tombstone, so the re-read comes back empty.
      loseFirstWriteThenReread(context, null);

      await expect(
        context.service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).resolves.toBeNull();
      expect(context.client.index).toHaveBeenCalledTimes(1);
    });

    it('refuses the write when the re-read finds the workflow owned by someone else', async () => {
      const context = setup();
      loseFirstWriteThenReread(context, { ...context.source, managedBy: 'otherPlugin' });

      await expect(
        context.service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).rejects.toThrow('observed');
      expect(context.client.index).toHaveBeenCalledTimes(1);
    });

    it('refuses a workflow that no longer matches the sweep snapshot', async () => {
      const { client, source, service } = setup();
      source.managedBy = 'ownerPlugin';

      await expect(
        service.disableManagedWorkflowWithoutRequest('system-orphan', 'default', ORPHAN)
      ).rejects.toThrow('observed');
      expect(client.index).not.toHaveBeenCalled();
    });

    const writeDisabled = (
      { service, source }: ReturnType<typeof setup>,
      overrides: Partial<WorkflowProperties> = {},
      options: Partial<IndexWorkflowDocumentOptions> = {}
    ) =>
      service.indexWorkflowDocument(
        'system-orphan',
        { ...applyWorkflowVersion(mutateWorkflowToDisabled(source), source), ...overrides },
        {
          ifSeqNo: 5,
          ifPrimaryTerm: 1,
          previousDocument: source,
          managedOrphanDisable: ORPHAN,
          ...options,
        }
      );

    it('accepts exactly the disable transformation', async () => {
      const context = setup();
      await expect(writeDisabled(context)).resolves.toEqual({ seqNo: 6, primaryTerm: 1 });
    });

    it.each([
      ['another field change', { name: 'Renamed' }, {}],
      [
        'a changed run_as',
        {
          definition: {
            version: '1',
            name: 'Test Workflow',
            enabled: true,
            triggers: [{ type: 'manual' }],
            steps: [],
            settings: { run_as: 'account-b' },
          },
        },
        {},
      ],
      ['a stale updated_at', { updated_at: '2024-01-01T00:00:00.000Z' }, {}],
      ['a request', {}, { request: httpServerMock.createKibanaRequest() }],
      ['missing OCC', {}, { ifPrimaryTerm: undefined }],
      ['a create', {}, { create: true }],
    ] as const)('rejects a write with %s', async (_name, overrides, options) => {
      const context = setup();
      await expect(
        writeDisabled(context, overrides as Partial<WorkflowProperties>, options)
      ).rejects.toThrow('observed');
      expect(context.client.index).not.toHaveBeenCalled();
    });

    it('keeps the normal disable path gated for bound workflows', async () => {
      const { client, service } = setup();

      await expect(service.disableWorkflow('system-orphan', 'default')).rejects.toThrow(
        'authenticated request'
      );
      expect(client.index).not.toHaveBeenCalled();
    });
  });
});

describe('workflow form lifecycle', () => {
  const formYaml = [
    'name: Form Workflow',
    'enabled: true',
    'triggers:',
    '  - type: form',
    '    title: Report',
    'steps:',
    '  - name: step-one',
    '    type: console',
    '    with:',
    '      message: "hi"',
  ].join('\n');

  /** Makes searches return the documents that index and bulk wrote, by id. */
  const storeWrites = (client: ReturnType<typeof makeStorageClient>) => {
    const stored = new Map<string, WorkflowProperties>();
    const index = client.index.getMockImplementation();
    client.index.mockImplementation(
      async (params: { id: string; document: WorkflowProperties }) => {
        stored.set(params.id, params.document);
        return index?.(params);
      }
    );
    const bulk = client.bulk.getMockImplementation();
    client.bulk.mockImplementation(
      async (params: {
        operations: Array<{ create?: { _id: string; document: WorkflowProperties } }>;
      }) => {
        params.operations.forEach(
          ({ create }) => create && stored.set(create._id, create.document)
        );
        return bulk?.(params);
      }
    );
    client.search.mockImplementation(async ({ query }: { query: unknown }) => {
      const text = JSON.stringify(query);
      return {
        timed_out: false,
        _shards: { failed: 0 },
        hits: {
          hits: [...stored]
            .filter(([id]) => text.includes(`"${id}"`))
            .map(([id, source]) => ({ _id: id, _source: source, _seq_no: 1, _primary_term: 1 })),
        },
      };
    });
    return stored;
  };

  const formTriggerDefinition = {
    triggers: [{ type: 'form', title: 'Report' }],
    steps: [],
  } as unknown as WorkflowProperties['definition'];
  const noFormYaml = formYaml.replace('  - type: form\n    title: Report', '  - type: manual');

  const setup = (depsOverrides: Partial<WorkflowCrudDeps> = {}) => {
    const formsService = {
      syncWorkflowForms: jest.fn().mockResolvedValue(undefined),
      retireRemovedForms: jest.fn().mockResolvedValue(undefined),
      unpublishWorkflowForms: jest.fn().mockResolvedValue(undefined),
      retireWorkflowForms: jest.fn().mockResolvedValue(undefined),
    };
    const { deps, client } = makeDeps(undefined, {
      formsSystemClient: formsService as unknown as WorkflowCrudDeps['formsSystemClient'],
      ...depsOverrides,
    });
    return {
      service: new WorkflowCrudService(deps),
      client,
      deps,
      formsService,
      request: httpServerMock.createKibanaRequest(),
    };
  };

  it('syncs the forms after a create', async () => {
    const { service, client, formsService, request } = setup();
    storeWrites(client);

    const { id } = await service.createWorkflow({ yaml: formYaml }, 'default', request);

    expect(formsService.syncWorkflowForms).toHaveBeenCalledWith({
      workflowId: id,
      workflowCreatedAt: expect.any(String),
      spaceId: 'default',
      definition: expect.objectContaining({
        triggers: [expect.objectContaining({ type: 'form' })],
      }),
      valid: true,
      request,
    });
  });

  it('keeps the created workflow when the form sync fails', async () => {
    const { service, client, deps, formsService, request } = setup();
    storeWrites(client);
    formsService.syncWorkflowForms.mockRejectedValue(new Error('boom'));

    await expect(service.createWorkflow({ yaml: formYaml }, 'default', request)).resolves.toEqual(
      expect.objectContaining({ name: 'Form Workflow' })
    );
    expect(deps.logger.error).toHaveBeenCalled();
  });

  it('syncs from the stored workflow when a newer save replaced the written one', async () => {
    const { service, client, formsService, request } = setup();
    const stored = storeWrites(client);
    client.index.mockImplementation(async ({ id, document }) => {
      stored.set(id, { ...document, definition: { ...document.definition, triggers: [] } });
      return { result: 'created', _seq_no: 1, _primary_term: 1 };
    });

    await service.createWorkflow({ yaml: formYaml }, 'default', request);

    expect(formsService.syncWorkflowForms).toHaveBeenCalledWith(
      expect.objectContaining({ definition: expect.objectContaining({ triggers: [] }) })
    );
  });

  it('skips the form sync when the workflow is gone by then', async () => {
    const { service, client, deps, formsService, request } = setup();
    client.search.mockResolvedValue({
      timed_out: false,
      _shards: { failed: 0 },
      hits: { hits: [] },
    });

    await service.createWorkflow({ yaml: formYaml }, 'default', request);

    expect(formsService.syncWorkflowForms).not.toHaveBeenCalled();
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  it('reads the workflows of a bulk write in one search', async () => {
    const { service, client, formsService, request } = setup();
    client.bulk.mockResolvedValue({
      items: [
        { create: { _id: 'first', status: 201 } },
        { create: { _id: 'second', status: 201 } },
      ],
    });
    storeWrites(client);

    await service.bulkCreateWorkflows(
      [
        { id: 'first', yaml: formYaml },
        { id: 'second', yaml: formYaml },
      ],
      'default',
      request
    );
    const [written] = client.bulk.mock.invocationCallOrder;
    const [firstSync] = formsService.syncWorkflowForms.mock.invocationCallOrder;

    expect(formsService.syncWorkflowForms).toHaveBeenCalledTimes(2);
    expect(
      client.search.mock.invocationCallOrder.filter((order) => order > written && order < firstSync)
    ).toHaveLength(1);
  });

  it('syncs the forms after an update, with the stored created_at', async () => {
    const { service, client, formsService, request } = setup();
    client.search.mockResolvedValue({
      timed_out: false,
      _shards: { failed: 0 },
      hits: {
        hits: [
          occSearchHit('wf-1', {
            created_at: '2024-01-01T00:00:00.000Z',
            definition: formTriggerDefinition,
          }),
        ],
      },
    });

    await service.updateWorkflow('wf-1', { tags: ['t'] } as any, 'default', request, {
      isManaged: false,
    });

    expect(formsService.syncWorkflowForms).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'wf-1',
        workflowCreatedAt: '2024-01-01T00:00:00.000Z',
        spaceId: 'default',
      })
    );
  });

  it.each([false, true])(
    'syncs the forms of every bulk-written workflow (overwrite=%s)',
    async (overwrite) => {
      const { service, client, formsService, request } = setup();
      client.bulk.mockResolvedValue({ items: [{ create: { _id: 'new-workflow', status: 201 } }] });
      const stored = storeWrites(client);
      if (overwrite) {
        stored.set('existing', makeSource({ created_at: '2024-01-01T00:00:00.000Z' }));
      }

      await service.bulkCreateWorkflows(
        [
          { id: 'new-workflow', yaml: formYaml },
          ...(overwrite ? [{ id: 'existing', yaml: formYaml }] : []),
        ],
        'default',
        request,
        { overwrite }
      );

      expect(formsService.syncWorkflowForms).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: 'new-workflow', spaceId: 'default' })
      );
      if (overwrite) {
        // An import over a workflow keeps its created_at, so its form keeps its secret.
        expect(formsService.syncWorkflowForms).toHaveBeenCalledWith(
          expect.objectContaining({
            workflowId: 'existing',
            workflowCreatedAt: '2024-01-01T00:00:00.000Z',
          })
        );
      }
    }
  );

  describe('retires dropped forms before the write', () => {
    const storeLive = (client: ReturnType<typeof makeStorageClient>, overrides = {}) => {
      const stored = storeWrites(client);
      stored.set(
        'wf-1',
        makeSource({ yaml: formYaml, definition: formTriggerDefinition, ...overrides })
      );
      return stored;
    };

    it('retires the forms a valid save drops, before the write', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client);

      await service.updateWorkflow('wf-1', { yaml: noFormYaml }, 'default', request, {
        isManaged: false,
      });

      expect(formsService.retireRemovedForms).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        spaceId: 'default',
        definition: expect.objectContaining({ triggers: [{ type: 'manual' }] }),
        request,
      });
      expect(formsService.retireRemovedForms.mock.invocationCallOrder[0]).toBeLessThan(
        client.index.mock.invocationCallOrder[0]
      );
    });

    it('fails the save and writes nothing when the retire fails', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client);
      formsService.retireRemovedForms.mockRejectedValue(new Error('retire failed'));

      await expect(
        service.updateWorkflow('wf-1', { yaml: noFormYaml }, 'default', request, {
          isManaged: false,
        })
      ).rejects.toThrow('retire failed');
      expect(client.index).not.toHaveBeenCalled();
    });

    it('unpublishes the forms on an invalid save, before the write, and retires none', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client);

      await service.updateWorkflow('wf-1', { yaml: 'triggers: [' }, 'default', request, {
        isManaged: false,
      });

      expect(formsService.unpublishWorkflowForms).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        spaceId: 'default',
        request,
      });
      expect(formsService.unpublishWorkflowForms.mock.invocationCallOrder[0]).toBeLessThan(
        client.index.mock.invocationCallOrder[0]
      );
      expect(formsService.retireRemovedForms).not.toHaveBeenCalled();
      expect(formsService.retireWorkflowForms).not.toHaveBeenCalled();
    });

    it('fails an invalid save and writes nothing when the unpublish fails', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client);
      formsService.unpublishWorkflowForms.mockRejectedValue(new Error('unpublish failed'));

      await expect(
        service.updateWorkflow('wf-1', { yaml: 'triggers: [' }, 'default', request, {
          isManaged: false,
        })
      ).rejects.toThrow('unpublish failed');
      expect(client.index).not.toHaveBeenCalled();
    });

    it('skips the form store when an invalid workflow is saved invalid again', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client, { definition: null, valid: false });

      await service.updateWorkflow('wf-1', { yaml: 'triggers: [' }, 'default', request, {
        isManaged: false,
      });

      expect(formsService.unpublishWorkflowForms).not.toHaveBeenCalled();
    });

    it('retires nothing for a user who cannot edit the workflow', async () => {
      const core = coreMock.createStart();
      core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
      const { service, client, formsService, request } = setup({ getCoreStart: () => core });
      storeLive(client, {
        owner_id: 'owner',
        access_control: { access_mode: 'private', entries: [] },
      });

      await expect(
        service.updateWorkflow('wf-1', { yaml: noFormYaml }, 'default', request, {
          isManaged: false,
        })
      ).rejects.toThrow('You do not have access to this workflow.');
      expect(formsService.retireRemovedForms).not.toHaveBeenCalled();
    });

    it('retires the dropped forms when an import overwrites a live workflow', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client);

      await service.bulkCreateWorkflows([{ id: 'wf-1', yaml: noFormYaml }], 'default', request, {
        overwrite: true,
      });

      expect(formsService.retireRemovedForms).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: 'wf-1', spaceId: 'default' })
      );
      expect(formsService.retireWorkflowForms).not.toHaveBeenCalled();
    });

    it('skips the form work when neither definition has a form trigger', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client, { yaml: noFormYaml, definition: null });

      await service.updateWorkflow('wf-1', { yaml: noFormYaml }, 'default', request, {
        isManaged: false,
      });

      expect(formsService.retireRemovedForms).not.toHaveBeenCalled();
      expect(formsService.syncWorkflowForms).not.toHaveBeenCalled();
    });

    it('retires the forms kept by an invalid stored workflow', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client, { definition: null, valid: false });

      await service.updateWorkflow('wf-1', { yaml: noFormYaml }, 'default', request, {
        isManaged: false,
      });

      expect(formsService.retireRemovedForms).toHaveBeenCalled();
    });

    it.each([
      ['a tags update', { tags: ['t'] }],
      ['a disable', { enabled: false }],
    ])('skips the form store on %s, which keeps every form', async (_, update) => {
      const { service, client, formsService, request } = setup();
      storeLive(client);
      formsService.retireRemovedForms.mockRejectedValue(new Error('form store down'));

      await service.updateWorkflow('wf-1', update as any, 'default', request, { isManaged: false });

      expect(client.index).toHaveBeenCalled();
      expect(formsService.retireRemovedForms).not.toHaveBeenCalled();
      expect(formsService.retireWorkflowForms).not.toHaveBeenCalled();
    });

    it('disables a form workflow while the form store is down', async () => {
      const { service, client, formsService } = setup();
      storeLive(client);
      formsService.retireRemovedForms.mockRejectedValue(new Error('form store down'));

      await service.disableWorkflow('wf-1', 'default');

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ enabled: false }) })
      );
    });

    it('retires nothing when a bound workflow save is rejected for missing manage_security', async () => {
      const core = coreMock.createStart();
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      scoped.asCurrentUser.security.hasPrivileges.mockResolvedValue({
        has_all_requested: false,
        username: 'editor',
        cluster: { manage_security: false },
        index: {},
        application: {},
      });
      jest.spyOn(core.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
      const bindings = securityServiceMock.createStart().serviceAccounts;
      bindings.isEnabled.mockReturnValue(true);
      const { service, client, formsService, request } = setup({
        getCoreStart: () => core,
        getServiceAccountBindings: () => bindings,
      });
      storeLive(client, {
        definition: {
          ...formTriggerDefinition,
          settings: { run_as: 'account-a' },
        } as WorkflowProperties['definition'],
      });

      await expect(
        service.updateWorkflow('wf-1', { yaml: noFormYaml }, 'default', request, {
          isManaged: false,
        })
      ).rejects.toThrow('manage_security');
      expect(formsService.retireRemovedForms).not.toHaveBeenCalled();
      expect(client.index).not.toHaveBeenCalled();
    });

    it('retires the forms in the old space when an import moves a workflow', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client, { spaceId: 'space-a' });

      await service.bulkCreateWorkflows([{ id: 'wf-1', yaml: noFormYaml }], 'default', request, {
        overwrite: true,
      });

      expect(formsService.retireWorkflowForms).toHaveBeenCalledWith({
        workflowIds: ['wf-1'],
        spaceId: 'space-a',
        reason: 'workflow_moved',
        request,
      });
      expect(formsService.retireWorkflowForms.mock.invocationCallOrder[0]).toBeLessThan(
        client.index.mock.invocationCallOrder[0]
      );
    });

    it('retires every old form when an import revives a soft-deleted workflow', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client, { enabled: false, deleted_at: new Date() });

      await service.bulkCreateWorkflows([{ id: 'wf-1', yaml: formYaml }], 'default', request, {
        overwrite: true,
      });

      expect(formsService.retireWorkflowForms).toHaveBeenCalledWith({
        workflowIds: ['wf-1'],
        spaceId: 'default',
        reason: 'workflow_revived',
        request,
      });
      expect(formsService.retireWorkflowForms.mock.invocationCallOrder[0]).toBeLessThan(
        client.index.mock.invocationCallOrder[0]
      );
    });

    it('fails the import of a soft-deleted workflow and writes nothing when the retire fails', async () => {
      const { service, client, formsService, request } = setup();
      storeLive(client, { enabled: false, deleted_at: new Date() });
      formsService.retireWorkflowForms.mockRejectedValue(new Error('retire failed'));

      const { failed } = await service.bulkCreateWorkflows(
        [{ id: 'wf-1', yaml: formYaml }],
        'default',
        request,
        { overwrite: true }
      );

      expect(failed).toEqual([expect.objectContaining({ id: 'wf-1', error: 'retire failed' })]);
      expect(client.index).not.toHaveBeenCalled();
    });
  });

  it('retires the forms of a deleted workflow', async () => {
    const { service, client, formsService, request } = setup();
    client.search.mockResolvedValue({
      hits: { hits: [occSearchHit('gone', { enabled: false, deleted_at: new Date() })] },
    });

    await service.deleteWorkflows(['gone'], 'default', {}, request);

    expect(formsService.retireWorkflowForms).toHaveBeenCalledWith({
      workflowIds: ['gone'],
      spaceId: 'default',
      reason: 'workflow_deleted',
      request,
    });
  });

  it('retires nothing when no workflow was deleted', async () => {
    const { service, client, formsService, request } = setup();
    client.search.mockResolvedValue({ hits: { hits: [] } });

    await service.deleteWorkflows(['unknown'], 'default', {}, request);

    expect(formsService.retireWorkflowForms).not.toHaveBeenCalled();
  });
});

describe('WorkflowCrudService secrets', () => {
  const request = httpServerMock.createKibanaRequest();
  // A console step cannot use secrets, so this workflow breaks a secret rule.
  const yamlWithMisplacedSecret = [
    'name: Uses a secret',
    'enabled: true',
    'triggers:',
    '  - type: manual',
    'steps:',
    '  - name: log',
    '    type: console',
    '    with:',
    '      message: "{{ secrets.token }}"',
  ].join('\n');
  const yamlWithSecret = yamlWithMisplacedSecret.replace('type: console', 'type: http');

  /** The search that finds the workflow to update, stored in this space. */
  const existingWorkflowHits = (spaceId: string) => ({
    hits: {
      hits: [{ _id: 'wf-1', _source: makeSource({ spaceId }), _seq_no: 5, _primary_term: 1 }],
    },
  });

  it.each([
    { secretsEnabled: true, valid: false, enabled: false },
    { secretsEnabled: false, valid: true, enabled: true },
  ])(
    'stores a created workflow with valid=$valid when secretsEnabled=$secretsEnabled',
    async ({ secretsEnabled, valid, enabled }) => {
      const { deps, client } = makeDeps(undefined, { secretsEnabled });
      client.search.mockResolvedValue({ hits: { hits: [] } });

      await new WorkflowCrudService(deps).createWorkflow(
        { yaml: yamlWithMisplacedSecret },
        'default',
        request
      );

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ valid, enabled }) })
      );
    }
  );

  it('stores an imported workflow that breaks a secret rule as invalid', async () => {
    const { deps, client } = makeDeps(undefined, { secretsEnabled: true });
    client.search.mockResolvedValue({ hits: { hits: [] } });
    client.bulk.mockResolvedValue({ items: [{ create: { _id: 'imported', status: 201 } }] });

    const { created } = await new WorkflowCrudService(deps).bulkCreateWorkflows(
      [{ id: 'imported', yaml: yamlWithMisplacedSecret }],
      'default',
      request
    );

    expect(created).toEqual([expect.objectContaining({ valid: false, enabled: false })]);
  });

  it('stores an updated workflow that breaks a secret rule as invalid', async () => {
    const { deps, client } = makeDeps(undefined, { secretsEnabled: true });
    client.search.mockResolvedValue(existingWorkflowHits('default'));

    await new WorkflowCrudService(deps).updateWorkflow(
      'wf-1',
      { yaml: yamlWithMisplacedSecret },
      'default',
      request,
      { isManaged: false }
    );

    expect(client.index).toHaveBeenCalledWith(
      expect.objectContaining({ document: expect.objectContaining({ valid: false }) })
    );
  });

  it.each([
    { secretsEnabled: true, valid: false, enabled: false },
    { secretsEnabled: false, valid: true, enabled: true },
  ])(
    'stores a field-only update that puts a secret in the description with valid=$valid when secretsEnabled=$secretsEnabled',
    async ({ secretsEnabled, valid, enabled }) => {
      const { deps, client } = makeDeps(undefined, { secretsEnabled });
      client.search.mockResolvedValue(existingWorkflowHits('default'));

      const response = await new WorkflowCrudService(deps).updateWorkflow(
        'wf-1',
        { description: '{{ secrets.token }}' },
        'default',
        request,
        { isManaged: false }
      );

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ valid, enabled }) })
      );
      expect(response.valid).toBe(valid);
      expect(response.validationErrors).toHaveLength(valid ? 0 : 1);
    }
  );

  describe('a workflow shared across all spaces, while secrets are enabled', () => {
    it('cannot get a secret through a field-only update', async () => {
      const { deps, client } = makeDeps(undefined, { secretsEnabled: true });
      client.search.mockResolvedValue(existingWorkflowHits(GLOBAL_WORKFLOW_SPACE_ID));

      await expect(
        new WorkflowCrudService(deps).updateWorkflow(
          'wf-1',
          { description: '{{ secrets.token }}' },
          GLOBAL_WORKFLOW_SPACE_ID,
          request,
          { isManaged: true }
        )
      ).rejects.toThrow(WorkflowValidationError);
      expect(client.index).not.toHaveBeenCalled();
    });

    it('can still be turned off when it already uses a secret', async () => {
      const { deps, client } = makeDeps(undefined, { secretsEnabled: true });
      client.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: makeSource({ spaceId: GLOBAL_WORKFLOW_SPACE_ID, yaml: yamlWithSecret }),
              _seq_no: 5,
              _primary_term: 1,
            },
          ],
        },
      });

      await new WorkflowCrudService(deps).updateWorkflow(
        'wf-1',
        { enabled: false },
        GLOBAL_WORKFLOW_SPACE_ID,
        request,
        { isManaged: true }
      );

      expect(client.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ enabled: false }) })
      );
    });

    it('cannot be installed when it uses a secret', async () => {
      const { deps } = makeDeps(undefined, { secretsEnabled: true });

      await expect(
        new WorkflowCrudService(deps).prepareWorkflowDocumentForStorage({
          isManaged: true,
          yaml: yamlWithSecret,
          actor: 'system',
          lightweightValidation: true,
          now: new Date('2024-01-01T00:00:00.000Z'),
          spaceId: GLOBAL_WORKFLOW_SPACE_ID,
        })
      ).rejects.toThrow(WorkflowValidationError);
    });

    it('cannot be updated to use a secret', async () => {
      const { deps, client } = makeDeps(undefined, { secretsEnabled: true });
      client.search.mockResolvedValue(existingWorkflowHits(GLOBAL_WORKFLOW_SPACE_ID));

      await expect(
        new WorkflowCrudService(deps).updateWorkflow(
          'wf-1',
          { yaml: yamlWithSecret },
          GLOBAL_WORKFLOW_SPACE_ID,
          request,
          { isManaged: true }
        )
      ).rejects.toThrow(WorkflowValidationError);
      expect(client.index).not.toHaveBeenCalled();
    });
  });
});
