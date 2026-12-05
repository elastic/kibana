/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { createHash } from 'node:crypto';
import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { isOccConflictError, OccWriter } from '@kbn/occ';
import type { WorkflowExecutionEngineModel, WorkflowYaml } from '@kbn/workflows';
import {
  getManagedWorkflowSelectorVisibilityContext,
  getManagedWorkflowSolutionVisibilityContext,
} from '@kbn/workflows/managed';
import type {
  ManagedWorkflowDefinition,
  ManagedWorkflowId,
  ManagedWorkflowManagement,
  ManagedWorkflowTemplateValues,
} from '@kbn/workflows/managed';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { WorkflowConflictError } from '@kbn/workflows-yaml';
import {
  MANAGED_INSTALL_BULK_MAX_BYTES,
  MANAGED_INSTALL_BULK_MAX_DOCUMENTS,
} from './managed_install_limits';
import { ManagedWorkflowsService } from './managed_workflows_service';
import type { VersionedWorkflowDocument, WorkflowCrudService } from './workflow_crud_service';
import type {
  ReadModifyWriteWorkflowDocumentParams,
  WorkflowDocumentBulkWrite,
  WorkflowDocumentBulkWriteResult,
  WriteWorkflowDocumentWithOccParams,
} from './workflow_occ_types';
import { WorkflowChangeHistoryAction } from '../../common/lib/workflow_change_history/constants';
import { WorkflowRequiresDelegatedIdentityError } from '../api/workflow_requires_delegated_identity_error';
import type { DeleteWorkflowsResponse } from '../api/workflows_management_api';
import { INITIAL_WORKFLOW_VERSION } from '../lib/workflow_version';
import type { WorkflowProperties } from '../storage/workflow_storage';
import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

let mockManagedWorkflowDefinitions: ManagedWorkflowDefinition[] = [];

jest.mock('@kbn/workflows/managed', () => ({
  getManagedWorkflowDefinition: (id: string) =>
    mockManagedWorkflowDefinitions.find((definition) => definition.id === id),
  getManagedWorkflowDefinitions: () => [...mockManagedWorkflowDefinitions],
  getManagedWorkflowSelectorVisibilityContext: (selector: string) => `selector:${selector}`,
  getManagedWorkflowSolutionVisibilityContext: (solution: string) => `solution:${solution}`,
  getManagedWorkflowVisibilityContexts: (visibility?: {
    selectors?: string[];
    solutions?: string[];
  }) => [
    ...(visibility?.selectors ?? []).map((selector) => `selector:${selector}`),
    ...(visibility?.solutions ?? []).map((solution) => `solution:${solution}`),
  ],
}));

const PLUGIN_ID = 'testPlugin';
const WORKFLOW_ID = 'system-test-workflow' as ManagedWorkflowId;
const SPACE_ID = 'default';

const defaultManagement: ManagedWorkflowManagement = {
  lifecycle: 'static',
  versionStrategy: 'auto',
  enablement: 'restorable',
};

interface TemplateValues extends ManagedWorkflowTemplateValues {
  recipient: string;
  enabled: boolean;
}

type YamlManagedWorkflowDefinition = ManagedWorkflowDefinition & { yaml: string };
type TemplateManagedWorkflowDefinition = ManagedWorkflowDefinition<TemplateValues> & {
  yamlTemplate: (values: TemplateValues) => string;
};

const workflowYaml = ({
  name = 'Managed Workflow',
  enabled = true,
}: {
  name?: string;
  enabled?: boolean;
} = {}) => `name: ${name}
enabled: ${enabled}
triggers: []
steps: []
`;

const definitionHash = (yaml: string): string => {
  return createHash('sha256').update(yaml.trim()).digest('hex');
};

const renderedHash = (
  definition: TemplateManagedWorkflowDefinition,
  values: TemplateValues
): string => definitionHash(definition.yamlTemplate(values));

const createDefinition = (
  overrides: {
    id?: string;
    pluginId?: string;
    version?: number;
    billable?: boolean;
    visibility?: ManagedWorkflowDefinition['visibility'];
    yaml?: string;
    management?: Partial<ManagedWorkflowManagement>;
  } = {}
): YamlManagedWorkflowDefinition => ({
  id: overrides.id ?? WORKFLOW_ID,
  pluginId: overrides.pluginId ?? PLUGIN_ID,
  version: overrides.version ?? 1,
  billable: overrides.billable ?? false,
  visibility: overrides.visibility,
  yaml: overrides.yaml ?? workflowYaml(),
  management: {
    ...defaultManagement,
    ...overrides.management,
  },
});

const createTemplateDefinition = (
  overrides: {
    id?: string;
    pluginId?: string;
    billable?: boolean;
    importedYaml?: string;
    management?: Partial<ManagedWorkflowManagement>;
  } = {}
): TemplateManagedWorkflowDefinition => ({
  id: overrides.id ?? WORKFLOW_ID,
  pluginId: overrides.pluginId ?? PLUGIN_ID,
  version: 1,
  billable: overrides.billable ?? false,
  yamlTemplate: ({ recipient, enabled }) =>
    `${workflowYaml({ name: `Managed Workflow - ${recipient}`, enabled })}${
      overrides.importedYaml ?? ''
    }`,
  management: {
    ...defaultManagement,
    ...overrides.management,
  },
});

const createWorkflowSource = (overrides: Partial<WorkflowProperties> = {}): WorkflowProperties => ({
  name: 'Managed Workflow',
  description: undefined,
  enabled: true,
  tags: [],
  triggerTypes: [],
  yaml: workflowYaml(),
  definition: { name: 'Managed Workflow', enabled: true } as WorkflowYaml,
  createdBy: 'elastic/kibana',
  lastUpdatedBy: 'elastic/kibana',
  spaceId: SPACE_ID,
  managed: true,
  managedBy: PLUGIN_ID,
  billable: false,
  managedVersion: 1,
  definitionHash: 'old-hash',
  managedTemplateValues: null,
  originManagedWorkflowId: WORKFLOW_ID,
  lifecycle: 'static',
  managedVisibilityContexts: [],
  deleted_at: null,
  valid: true,
  created_at: '2024-01-01T00:00:00.000Z',
  updated_at: '2024-01-01T00:00:00.000Z',
  ...overrides,
});

const createVersionedDocument = (
  source: WorkflowProperties,
  overrides: Partial<VersionedWorkflowDocument> = {}
): VersionedWorkflowDocument => ({
  source,
  seqNo: 7,
  primaryTerm: 13,
  ...overrides,
});

const getYamlEnabled = (yaml: string): boolean => !yaml.includes('enabled: false');

const mockPrepareReturnsInitialVersion = (
  crudService: ReturnType<typeof createCrudServiceMock>
) => {
  crudService.prepareWorkflowDocumentForStorage.mockImplementation(
    async ({
      id,
      yaml,
      actor,
      now,
      spaceId,
    }: {
      id: string;
      yaml: string;
      actor: string;
      now: Date;
      spaceId: string;
    }) => {
      const enabled = getYamlEnabled(yaml);
      return {
        workflowData: createWorkflowSource({
          name: id,
          enabled,
          yaml,
          definition: { name: id, enabled } as WorkflowYaml,
          version: INITIAL_WORKFLOW_VERSION,
          createdBy: actor,
          lastUpdatedBy: actor,
          spaceId,
          created_at: now.toISOString(),
          updated_at: now.toISOString(),
          managed: false,
          managedBy: null,
          billable: null,
          managedVersion: null,
          definitionHash: null,
          managedTemplateValues: null,
          originManagedWorkflowId: null,
          lifecycle: null,
        }),
      };
    }
  );
};

const createCrudServiceMock = () => {
  const crudService = {
    getWorkflowDocumentWithVersion: jest.fn(),
    getWorkflowDocumentsWithVersionByIds: jest.fn(
      async (_ids: readonly string[]): Promise<Map<string, VersionedWorkflowDocument>> => new Map()
    ),
    bulkWriteWorkflowDocuments: jest.fn(
      async (
        writes: readonly WorkflowDocumentBulkWrite[]
      ): Promise<WorkflowDocumentBulkWriteResult[]> => writes.map(() => ({ status: 'written' }))
    ),
    getWorkflowDocumentSource: jest.fn(),
    getManagedWorkflowDocumentsAllSpaces: jest.fn().mockResolvedValue([]),
    indexWorkflowDocument: jest.fn().mockResolvedValue({ seqNo: 1, primaryTerm: 1 }),
    createWorkflowDocument: jest.fn(
      async (_id, _spaceId, document: WorkflowProperties) => document
    ),
    writeWorkflowDocumentWithOcc: jest.fn(
      async (_id, _spaceId, params: WriteWorkflowDocumentWithOccParams) => params.document
    ),
    readModifyWriteWorkflowDocument: jest.fn(
      async (_id, _spaceId, params: ReadModifyWriteWorkflowDocumentParams) =>
        params.mutate(createWorkflowSource({}))
    ),
    deleteWorkflows: jest.fn(async (ids: string[]): Promise<DeleteWorkflowsResponse> => ({
      total: ids.length,
      deleted: ids.length,
      failures: [],
      successfulIds: ids,
    })),
    deleteManagedOrphan: jest.fn().mockResolvedValue(true),
    disableManagedWorkflowWithoutRequest: jest.fn(async (): Promise<WorkflowProperties | null> =>
      createWorkflowSource({ enabled: false })
    ),
    logWorkflowChangesAfterWrite: jest.fn().mockResolvedValue(undefined),
    prepareWorkflowDocumentForStorage: jest.fn(
      async ({
        id,
        yaml,
        actor,
        now,
        spaceId,
      }: {
        id: string;
        yaml: string;
        actor: string;
        now: Date;
        spaceId: string;
      }) => {
        const enabled = getYamlEnabled(yaml);
        return {
          workflowData: createWorkflowSource({
            name: id,
            enabled,
            yaml,
            definition: { name: id, enabled } as WorkflowYaml,
            createdBy: actor,
            lastUpdatedBy: actor,
            spaceId,
            created_at: now.toISOString(),
            updated_at: now.toISOString(),
            managed: false,
            managedBy: null,
            billable: null,
            managedVersion: null,
            definitionHash: null,
            managedTemplateValues: null,
            originManagedWorkflowId: null,
            lifecycle: null,
          }),
        };
      }
    ),
  };

  return crudService;
};

const wireOccAwareCrudWrites = (
  crudService: ReturnType<typeof createCrudServiceMock>,
  logger: ReturnType<typeof loggerMock.create>
) => {
  const index = async ({
    id: docId,
    document,
    create,
    ifSeqNo,
    ifPrimaryTerm,
  }: {
    id: string;
    document: WorkflowProperties;
    create?: boolean;
    ifSeqNo?: number;
    ifPrimaryTerm?: number;
  }) => crudService.indexWorkflowDocument(docId, document, { create, ifSeqNo, ifPrimaryTerm });

  const wrapConflict = async <T>(workflowId: string, operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      if (isOccConflictError(error)) {
        throw new WorkflowConflictError(
          `Workflow with id '${workflowId}' was updated concurrently. Please retry.`,
          workflowId
        );
      }
      throw error;
    }
  };

  const indexWriter = new OccWriter<WorkflowProperties>({
    index,
    logger,
  });

  crudService.createWorkflowDocument.mockImplementation(async (id, _spaceId, document) =>
    wrapConflict(id, async () => (await indexWriter.create({ id, document })).document)
  );

  crudService.writeWorkflowDocumentWithOcc.mockImplementation(async (id, _spaceId, params) =>
    wrapConflict(id, async () => {
      const { document } = await indexWriter.write({
        id,
        document: params.document,
        ifSeqNo: params.ifSeqNo,
        ifPrimaryTerm: params.ifPrimaryTerm,
      });
      return document;
    })
  );

  crudService.readModifyWriteWorkflowDocument.mockImplementation(async (id, spaceId, params) => {
    const readModifyWriter = new OccWriter<WorkflowProperties>({
      get: async (docId) => {
        const document = await crudService.getWorkflowDocumentWithVersion(docId, spaceId);
        if (!document) {
          return null;
        }
        return {
          id: docId,
          source: document.source,
          occ: { seqNo: document.seqNo, primaryTerm: document.primaryTerm },
        };
      },
      index,
      maxRetries: params.maxRetries,
      retryDelayMs: 0,
      logger,
    });

    return wrapConflict(id, async () => {
      const { document } = await readModifyWriter.readModifyWrite({
        id,
        mutate: params.mutate,
      });
      return document;
    });
  });
};

const getLastIndexedDocument = (
  crudService: ReturnType<typeof createCrudServiceMock>
): WorkflowProperties => {
  return crudService.indexWorkflowDocument.mock.calls.at(-1)?.[1] as WorkflowProperties;
};

const createExecutionEngineMock = () =>
  ({
    executeWorkflow: jest.fn().mockResolvedValue({ workflowExecutionId: 'execution-1' }),
  }) as unknown as WorkflowsExecutionEnginePluginStart;

const createService = (
  crudService = createCrudServiceMock(),
  taskScheduler?: { rebindWorkflowTask: jest.Mock }
) => {
  const workflowsExecutionEngine = createExecutionEngineMock();
  const logger = loggerMock.create();
  const audit = {
    logWorkflowCreated: jest.fn(),
    logWorkflowUpdated: jest.fn(),
    logWorkflowDeleted: jest.fn(),
  };
  const service = new ManagedWorkflowsService({
    crudService: crudService as unknown as WorkflowCrudService,
    workflowsExecutionEngine,
    logger,
    audit,
    retryDelayMs: 0,
    getTaskScheduler: () => (taskScheduler as unknown as WorkflowTaskScheduler) ?? null,
  });

  return {
    audit,
    crudService,
    workflowsExecutionEngine,
    logger,
    service,
  };
};

const getIndexedDocument = (
  crudService: ReturnType<typeof createCrudServiceMock>
): WorkflowProperties => {
  const indexed = crudService.indexWorkflowDocument.mock.calls.at(-1)?.[1] as
    | WorkflowProperties
    | undefined;
  if (indexed) {
    return indexed;
  }

  const createArgs = crudService.createWorkflowDocument.mock.calls.at(-1);
  if (createArgs) {
    return createArgs[2];
  }

  const writeArgs = crudService.writeWorkflowDocumentWithOcc.mock.calls.at(-1);
  if (writeArgs) {
    return writeArgs[2].document;
  }

  throw new Error('No indexed workflow document found in test mocks');
};

const expectNoOccWrites = (crudService: ReturnType<typeof createCrudServiceMock>) => {
  expect(crudService.createWorkflowDocument).not.toHaveBeenCalled();
  expect(crudService.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
};

describe('ManagedWorkflowsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockManagedWorkflowDefinitions = [createDefinition()];
  });

  describe('installManagedWorkflow', () => {
    it('marks install incomplete when aborting before trackInstall so ready() does not delete desired docs', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      let stopping = true;
      const crudService = createCrudServiceMock();
      const logger = loggerMock.create();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
        isStopping: () => stopping,
      });

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.getWorkflowDocumentWithVersion).not.toHaveBeenCalled();
      expect(crudService.createWorkflowDocument).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping install '${WORKFLOW_ID}' (stopping)`)
      );

      stopping = false;
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: WORKFLOW_ID,
          source: createWorkflowSource({
            originManagedWorkflowId: WORKFLOW_ID,
          }),
        },
      ]);

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('dynamic auto upgrade'));
    });

    it('marks install incomplete when aborting create after trackInstall so ready() does not delete desired docs', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      let stopping = false;
      const crudService = createCrudServiceMock();
      const logger = loggerMock.create();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
        isStopping: () => stopping,
      });

      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);
      const prepareImpl = crudService.prepareWorkflowDocumentForStorage.getMockImplementation()!;
      crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
        const result = await prepareImpl(params);
        stopping = true;
        return result;
      });

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.createWorkflowDocument).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping install create '${WORKFLOW_ID}' (stopping)`)
      );

      stopping = false;
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: WORKFLOW_ID,
          source: createWorkflowSource({
            originManagedWorkflowId: WORKFLOW_ID,
          }),
        },
      ]);

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('dynamic auto upgrade'));
    });

    it('keeps existing v1 tracked and skips reconcile delete when update aborts mid-install', async () => {
      const definition = createDefinition({ version: 2 });
      mockManagedWorkflowDefinitions = [definition];
      let stopping = false;
      const crudService = createCrudServiceMock();
      mockPrepareReturnsInitialVersion(crudService);
      const logger = loggerMock.create();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
        isStopping: () => stopping,
      });

      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 5,
            definitionHash: 'old-hash',
            managedVersion: 1,
          })
        )
      );
      const prepareImpl = crudService.prepareWorkflowDocumentForStorage.getMockImplementation()!;
      crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
        const result = await prepareImpl(params);
        stopping = true;
        return result;
      });

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping install update '${WORKFLOW_ID}' (stopping)`)
      );

      stopping = false;
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: WORKFLOW_ID,
          source: createWorkflowSource({
            originManagedWorkflowId: WORKFLOW_ID,
            version: 5,
            definitionHash: 'old-hash',
            managedVersion: 1,
          }),
        },
      ]);

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('dynamic auto upgrade'));
    });

    it('skips ready() orphan cleanup when markInstallIncomplete was called for a facade-gated install', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const crudService = createCrudServiceMock();
      const logger = loggerMock.create();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
      });

      service.markInstallIncomplete(PLUGIN_ID);
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: WORKFLOW_ID,
          source: createWorkflowSource({
            originManagedWorkflowId: WORKFLOW_ID,
          }),
        },
      ]);

      expect(service.isPluginReady(PLUGIN_ID)).toBe(false);
      await service.pluginReady(PLUGIN_ID);

      expect(service.isPluginReady(PLUGIN_ID)).toBe(true);
      expect(crudService.getManagedWorkflowDocumentsAllSpaces).toHaveBeenCalledWith({
        pluginId: PLUGIN_ID,
      });
      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('dynamic auto upgrade'));
    });

    it('preserves the authenticated request through create, rebind and uninstall', async () => {
      const request = httpServerMock.createKibanaRequest();
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { audit, crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID, request);
      expect(crudService.createWorkflowDocument).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.any(Object),
        request
      );
      expect(audit.logWorkflowCreated).toHaveBeenCalledWith(request, expect.any(Object));
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(createWorkflowSource({ definitionHash: 'old-hash' }))
      );
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID, request);
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({ request })
      );
      expect(audit.logWorkflowUpdated).toHaveBeenCalledWith(request, expect.any(Object));
      crudService.getWorkflowDocumentSource.mockResolvedValue(createWorkflowSource());
      await service.uninstallManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        PLUGIN_ID,
        request
      );
      expect(crudService.deleteWorkflows).toHaveBeenCalledWith(
        [WORKFLOW_ID],
        SPACE_ID,
        { force: true },
        request
      );
      expect(audit.logWorkflowDeleted).toHaveBeenCalledWith(request, expect.any(Object));
    });

    it('creates a new managed workflow document', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { audit, crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.prepareWorkflowDocumentForStorage).toHaveBeenCalledWith(
        expect.objectContaining({
          lightweightValidation: true,
          isManaged: true,
        })
      );
      expect(crudService.createWorkflowDocument).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.any(Object),
        undefined
      );
      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument).toEqual(
        expect.objectContaining({
          managed: true,
          managedBy: PLUGIN_ID,
          billable: false,
          originManagedWorkflowId: WORKFLOW_ID,
          lifecycle: 'static',
          managedVersion: 1,
          definitionHash: definitionHash(definition.yaml),
        })
      );
      expect(audit.logWorkflowCreated).toHaveBeenCalledWith(undefined, {
        id: WORKFLOW_ID,
        managed: true,
        originalWorkflowId: WORKFLOW_ID,
        ownerPlugin: PLUGIN_ID,
        spaceId: SPACE_ID,
        reason: 'install',
      });
    });

    it('persists billable managed workflow definitions', async () => {
      const definition = createDefinition({ billable: true });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.billable).toBe(true);
    });

    it('persists managed workflow visibility metadata', async () => {
      const definition = createDefinition({
        visibility: { selectors: ['rule_action'], solutions: ['security'] },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.managedVisibilityContexts).toEqual([
        getManagedWorkflowSelectorVisibilityContext('rule_action'),
        getManagedWorkflowSolutionVisibilityContext('security'),
      ]);
    });

    it('sets document.version to 1 on managed create', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.version).toBe(INITIAL_WORKFLOW_VERSION);
      expect(crudService.createWorkflowDocument).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({ version: INITIAL_WORKFLOW_VERSION }),
        undefined
      );
    });

    it('bumps document.version and logs history when managed update changes YAML', async () => {
      const definition = createDefinition({
        version: 2,
        yaml: workflowYaml({ name: 'Managed Workflow - Updated' }),
      });
      mockManagedWorkflowDefinitions = [definition];
      const { audit, crudService, service } = createService();
      mockPrepareReturnsInitialVersion(crudService);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 5,
            definitionHash: 'old-hash',
            managedVersion: 1,
            yaml: workflowYaml({ name: 'Managed Workflow - Original' }),
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.prepareWorkflowDocumentForStorage).toHaveBeenCalledWith(
        expect.objectContaining({ isManaged: true })
      );
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({
          document: expect.objectContaining({ version: 6 }),
          ifSeqNo: 7,
          ifPrimaryTerm: 13,
        })
      );

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.version).toBe(6);

      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          action: WorkflowChangeHistoryAction.workflowUpdate,
          spaceId: SPACE_ID,
          workflows: [
            expect.objectContaining({
              id: WORKFLOW_ID,
              document: expect.objectContaining({ version: 6 }),
            }),
          ],
        })
      );
      expect(audit.logWorkflowUpdated).toHaveBeenCalledWith(undefined, {
        id: WORKFLOW_ID,
        managed: true,
        originalWorkflowId: WORKFLOW_ID,
        ownerPlugin: PLUGIN_ID,
        spaceId: SPACE_ID,
        reason: 'reinstall',
      });
    });

    it('keeps the existing workflowUid when a managed update rewrites the document', async () => {
      const definition = createDefinition({
        version: 2,
        yaml: workflowYaml({ name: 'Managed Workflow - Updated' }),
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      mockPrepareReturnsInitialVersion(crudService);
      const previous = crudService.prepareWorkflowDocumentForStorage.getMockImplementation();
      if (!previous) {
        throw new Error('prepareWorkflowDocumentForStorage mock is missing');
      }
      crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
        const prepared = await previous(params);
        return {
          ...prepared,
          workflowData: { ...prepared.workflowData, workflowUid: 'uid-generated' },
        };
      });
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 5,
            workflowUid: 'uid-kept',
            definitionHash: 'old-hash',
            managedVersion: 1,
            yaml: workflowYaml({ name: 'Managed Workflow - Original' }),
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(getIndexedDocument(crudService).workflowUid).toBe('uid-kept');
    });

    it('does not assign a workflowUid when a managed update rewrites a document that has none', async () => {
      const definition = createDefinition({
        version: 2,
        yaml: workflowYaml({ name: 'Managed Workflow - Updated' }),
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      mockPrepareReturnsInitialVersion(crudService);
      const previous = crudService.prepareWorkflowDocumentForStorage.getMockImplementation();
      if (!previous) {
        throw new Error('prepareWorkflowDocumentForStorage mock is missing');
      }
      crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
        const prepared = await previous(params);
        return {
          ...prepared,
          workflowData: { ...prepared.workflowData, workflowUid: 'uid-generated' },
        };
      });
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 5,
            definitionHash: 'old-hash',
            managedVersion: 1,
            yaml: workflowYaml({ name: 'Managed Workflow - Original' }),
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(getIndexedDocument(crudService).workflowUid).toBeUndefined();
    });

    it('preserves document.version and skips history when managed update YAML is unchanged', async () => {
      const definition = createDefinition({ version: 2 });
      mockManagedWorkflowDefinitions = [definition];
      const { audit, crudService, service } = createService();
      mockPrepareReturnsInitialVersion(crudService);
      const existingYaml = workflowYaml();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 5,
            definitionHash: 'old-hash',
            managedVersion: 1,
            yaml: existingYaml,
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({
          document: expect.objectContaining({ version: 5, managedVersion: 2 }),
        })
      );
      expect(crudService.logWorkflowChangesAfterWrite).not.toHaveBeenCalled();
      expect(audit.logWorkflowUpdated).toHaveBeenCalled();
    });

    it('logs workflow install to change history after creating a managed workflow', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          action: WorkflowChangeHistoryAction.workflowInstall,
          spaceId: SPACE_ID,
          workflows: [
            expect.objectContaining({
              id: WORKFLOW_ID,
              document: expect.objectContaining({ managed: true }),
            }),
          ],
        })
      );
    });

    it('preserves the stored enabled state when enablement is restorable', async () => {
      const definition = createDefinition({
        yaml: workflowYaml({ enabled: true }),
        management: { enablement: 'restorable', versionStrategy: 'auto' },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            enabled: false,
            yaml: workflowYaml({ enabled: false }),
            definitionHash: 'old-hash',
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.enabled).toBe(false);
      expect(indexedDocument.definition).toEqual(expect.objectContaining({ enabled: false }));
      expect(indexedDocument.yaml).toContain('enabled: false');
    });

    it('reapplies the definition enabled state when enablement is enforced', async () => {
      const definition = createDefinition({
        yaml: workflowYaml({ enabled: true }),
        management: { enablement: 'enforced', versionStrategy: 'auto' },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            enabled: false,
            yaml: workflowYaml({ enabled: false }),
            definitionHash: 'old-hash',
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.enabled).toBe(true);
      expect(indexedDocument.definition).toEqual(expect.objectContaining({ enabled: true }));
      expect(indexedDocument.yaml).toContain('enabled: true');
    });

    it('skips on_adopt updates during the startup window', async () => {
      const definition = createDefinition({
        management: { versionStrategy: 'on_adopt' },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(createWorkflowSource({ definitionHash: 'old-hash' }))
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expectNoOccWrites(crudService);
    });

    it('skips on_adopt updates during the startup window even when template values change', async () => {
      const definition = createTemplateDefinition({
        management: { versionStrategy: 'on_adopt' },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            definitionHash: renderedHash(definition, { recipient: 'Original', enabled: true }),
            managedTemplateValues: { recipient: 'Original', enabled: true },
            yaml: workflowYaml({ name: 'Managed Workflow - Original', enabled: true }),
          })
        )
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID, values: { recipient: 'Changed', enabled: false } },
        definition.pluginId
      );

      expectNoOccWrites(crudService);
    });

    it('applies on_adopt updates after the plugin is ready', async () => {
      const definition = createDefinition({
        management: { versionStrategy: 'on_adopt' },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(createWorkflowSource({ definitionHash: 'old-hash' }))
      );

      await service.pluginReady(definition.pluginId);
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({
          document: expect.any(Object),
          ifSeqNo: expect.any(Number),
          ifPrimaryTerm: expect.any(Number),
        })
      );
      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument).toEqual(
        expect.objectContaining({ definitionHash: definitionHash(definition.yaml) })
      );
    });

    it('short-circuits when the definition hash and template values are unchanged', async () => {
      const definition = createTemplateDefinition();
      const templateValues: TemplateValues = { recipient: 'World', enabled: true };
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            definitionHash: renderedHash(definition, templateValues),
            managedTemplateValues: templateValues,
          })
        )
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID, values: templateValues },
        definition.pluginId
      );

      expectNoOccWrites(crudService);
    });

    it('reindexes a template definition when only the YAML it imports changed', async () => {
      const templateValues: TemplateValues = { recipient: 'World', enabled: true };
      const install = async (importedYaml: string, stored: WorkflowProperties | null) => {
        const definition = createTemplateDefinition({ importedYaml });
        mockManagedWorkflowDefinitions = [definition];
        const { crudService, service } = createService();
        crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
          stored && createVersionedDocument(stored)
        );
        await service.installManagedWorkflow(
          WORKFLOW_ID,
          { spaceId: SPACE_ID, values: templateValues },
          definition.pluginId
        );
        return crudService;
      };

      const storedV1 = getIndexedDocument(await install('# imported v1', null));
      const crudServiceV2 = await install('# imported v2', storedV1);

      expect(getIndexedDocument(crudServiceV2)).toEqual(
        expect.objectContaining({ yaml: expect.stringContaining('# imported v2') })
      );
    });

    it('reindexes when the definition version changed but the hash is unchanged', async () => {
      const definition = createDefinition({ version: 2 });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            definitionHash: definitionHash(definition.yaml),
            managedVersion: 1,
          })
        )
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument).toEqual(expect.objectContaining({ managedVersion: 2 }));
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({
          document: expect.any(Object),
          ifSeqNo: expect.any(Number),
          ifPrimaryTerm: expect.any(Number),
        })
      );
    });

    it('re-renders and reindexes when template values change', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            definitionHash: renderedHash(definition, { recipient: 'World', enabled: true }),
            managedTemplateValues: { recipient: 'World', enabled: true },
          })
        )
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID, values: { recipient: 'Elastic', enabled: true } },
        definition.pluginId
      );

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.managedTemplateValues).toEqual({
        recipient: 'Elastic',
        enabled: true,
      });
      expect(indexedDocument.yaml).toContain('Managed Workflow - Elastic');
      expect(indexedDocument.enabled).toBe(true);
    });

    it('skips the write when the stored document version does not match expectedDocumentVersion', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 9,
            definitionHash: renderedHash(definition, { recipient: 'World', enabled: true }),
            managedTemplateValues: { recipient: 'World', enabled: true },
          })
        )
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          values: { recipient: 'Elastic', enabled: true },
          expectedDocumentVersion: 4,
        },
        definition.pluginId
      );

      expectNoOccWrites(crudService);
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining(`skipping install for '${WORKFLOW_ID}'`)
      );
    });

    it('writes when the stored document version matches expectedDocumentVersion', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          createWorkflowSource({
            version: 9,
            definitionHash: renderedHash(definition, { recipient: 'World', enabled: true }),
            managedTemplateValues: { recipient: 'World', enabled: true },
          })
        )
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          values: { recipient: 'Elastic', enabled: true },
          expectedDocumentVersion: 9,
        },
        definition.pluginId
      );

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalled();
    });

    it('does not write on retry when the document version changed after an OCC conflict', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      wireOccAwareCrudWrites(crudService, logger);
      const stored = createWorkflowSource({
        version: 9,
        definitionHash: renderedHash(definition, { recipient: 'World', enabled: true }),
        managedTemplateValues: { recipient: 'World', enabled: true },
      });
      const reads = [
        createVersionedDocument(stored, { seqNo: 1, primaryTerm: 1 }),
        createVersionedDocument({ ...stored, version: 10 }, { seqNo: 2, primaryTerm: 1 }),
      ];
      let readIndex = 0;
      crudService.getWorkflowDocumentWithVersion.mockImplementation(async () => {
        const document = reads[readIndex];
        readIndex += 1;
        return document;
      });
      crudService.indexWorkflowDocument.mockRejectedValueOnce(
        Object.assign(new Error('conflict'), { statusCode: 409 })
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          values: { recipient: 'Elastic', enabled: true },
          expectedDocumentVersion: 9,
        },
        definition.pluginId
      );

      expect(crudService.getWorkflowDocumentWithVersion).toHaveBeenCalledTimes(2);
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledTimes(1);
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining(`skipping install for '${WORKFLOW_ID}'`)
      );
    });

    it('does not create a document when expectedDocumentVersion is set and the document is missing', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          values: { recipient: 'Elastic', enabled: true },
          expectedDocumentVersion: 9,
        },
        definition.pluginId
      );

      expectNoOccWrites(crudService);
    });

    it('throws after exhausting version-conflict retries', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      wireOccAwareCrudWrites(crudService, logger);
      const conflictError = Object.assign(new Error('conflict'), { statusCode: 409 });
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);
      crudService.indexWorkflowDocument.mockRejectedValue(conflictError);

      await expect(
        service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId)
      ).rejects.toBeInstanceOf(WorkflowConflictError);
      expect(crudService.createWorkflowDocument).toHaveBeenCalledTimes(3);
      expect(crudService.indexWorkflowDocument).toHaveBeenCalledTimes(3);
    });
  });

  describe('installManagedWorkflow with OccWriter', () => {
    it('retries managed create through the outer install loop when create hits a conflict', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      wireOccAwareCrudWrites(crudService, logger);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);

      const conflict = Object.assign(new Error('conflict'), { statusCode: 409 });
      crudService.indexWorkflowDocument
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ seqNo: 1, primaryTerm: 1 });

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.createWorkflowDocument).toHaveBeenCalledTimes(2);
      expect(crudService.indexWorkflowDocument).toHaveBeenCalledTimes(2);
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining(`retrying install for '${WORKFLOW_ID}'`)
      );
    });

    it('re-prepares managed updates from fresh existing after an OCC write conflict', async () => {
      const definition = createDefinition({
        version: 2,
        yaml: workflowYaml({ name: 'Updated Managed Workflow' }),
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      wireOccAwareCrudWrites(crudService, logger);

      const existingEnabled = createWorkflowSource({
        managedVersion: 1,
        definitionHash: definitionHash(createDefinition().yaml),
        enabled: true,
      });
      const existingDisabled = createWorkflowSource({
        ...existingEnabled,
        enabled: false,
        yaml: workflowYaml({ enabled: false }),
      });

      const versionedReads = [
        createVersionedDocument(existingEnabled, { seqNo: 1, primaryTerm: 1 }),
        createVersionedDocument(existingDisabled, { seqNo: 2, primaryTerm: 1 }),
      ];
      let readIndex = 0;
      crudService.getWorkflowDocumentWithVersion.mockImplementation(async () => {
        const document = versionedReads[readIndex];
        readIndex += 1;
        return document;
      });

      const conflict = Object.assign(new Error('conflict'), { statusCode: 409 });
      crudService.indexWorkflowDocument
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ seqNo: 3, primaryTerm: 1 });

      await service.pluginReady(definition.pluginId);
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.getWorkflowDocumentWithVersion).toHaveBeenCalledTimes(2);
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledTimes(2);
      expect(crudService.indexWorkflowDocument).toHaveBeenCalledTimes(2);
      expect(getLastIndexedDocument(crudService).enabled).toBe(false);
    });

    it('uses optimistic OCC write with version metadata from the install pre-read', async () => {
      const definition = createDefinition({
        version: 2,
        yaml: workflowYaml({ name: 'Updated Managed Workflow' }),
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      wireOccAwareCrudWrites(crudService, logger);

      const existingEnabled = createWorkflowSource({
        managedVersion: 1,
        definitionHash: definitionHash(createDefinition().yaml),
        enabled: true,
      });
      const existingDisabled = createWorkflowSource({
        ...existingEnabled,
        enabled: false,
        yaml: workflowYaml({ enabled: false }),
      });

      const versionedReads = [
        createVersionedDocument(existingEnabled, { seqNo: 1, primaryTerm: 1 }),
        createVersionedDocument(existingDisabled, { seqNo: 2, primaryTerm: 1 }),
      ];
      let readIndex = 0;
      crudService.getWorkflowDocumentWithVersion.mockImplementation(async () => {
        const document = versionedReads[readIndex];
        readIndex += 1;
        return document;
      });

      const conflict = Object.assign(new Error('conflict'), { statusCode: 409 });
      crudService.indexWorkflowDocument
        .mockRejectedValueOnce(conflict)
        .mockResolvedValueOnce({ seqNo: 3, primaryTerm: 1 });

      await service.pluginReady(definition.pluginId);
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, definition.pluginId);

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenNthCalledWith(
        1,
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({ ifSeqNo: 1, ifPrimaryTerm: 1 })
      );
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenNthCalledWith(
        2,
        WORKFLOW_ID,
        SPACE_ID,
        expect.objectContaining({ ifSeqNo: 2, ifPrimaryTerm: 1 })
      );
    });
  });

  describe('bulkInstallManagedWorkflows', () => {
    const createDefinitions = (count: number): YamlManagedWorkflowDefinition[] =>
      Array.from({ length: count }, (_, index) =>
        createDefinition({ id: `system-batch-${index}` })
      );

    const toItems = (definitions: readonly ManagedWorkflowDefinition[]) =>
      definitions.map(({ id }) => ({ id: id as ManagedWorkflowId, spaceId: SPACE_ID }));

    const createInstalledSource = (
      definition: YamlManagedWorkflowDefinition,
      overrides: Partial<WorkflowProperties> = {}
    ): WorkflowProperties =>
      createWorkflowSource({
        originManagedWorkflowId: definition.id,
        definitionHash: definitionHash(definition.yaml),
        managedVersion: definition.version,
        ...overrides,
      });

    const getBulkWriteSizes = (crudService: ReturnType<typeof createCrudServiceMock>): number[] =>
      crudService.bulkWriteWorkflowDocuments.mock.calls.map(([writes]) => writes.length);

    const boundDefinition = {
      name: 'Bound Workflow',
      enabled: true,
      settings: { run_as: 'service-account-1' },
    } as WorkflowYaml;

    it('creates missing workflows with one read and one bulk write', async () => {
      const definitions = createDefinitions(2);
      mockManagedWorkflowDefinitions = definitions;
      const { audit, crudService, service } = createService();

      const result = await service.bulkInstallManagedWorkflows(toItems(definitions), PLUGIN_ID);

      expect(result).toEqual({ failed: [] });
      expect(crudService.getWorkflowDocumentsWithVersionByIds).toHaveBeenCalledTimes(1);
      expect(crudService.getWorkflowDocumentsWithVersionByIds).toHaveBeenCalledWith([
        'system-batch-0',
        'system-batch-1',
      ]);
      expect(crudService.bulkWriteWorkflowDocuments).toHaveBeenCalledTimes(1);
      expect(crudService.bulkWriteWorkflowDocuments.mock.calls[0][0]).toEqual(
        definitions.map((definition) => ({
          id: definition.id,
          previous: undefined,
          document: expect.objectContaining({
            managed: true,
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: definition.id,
            definitionHash: definitionHash(definition.yaml),
            managedVersion: definition.version,
            lifecycle: 'static',
            version: INITIAL_WORKFLOW_VERSION,
          }),
        }))
      );
      expect(crudService.createWorkflowDocument).not.toHaveBeenCalled();
      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledTimes(1);
      const [{ workflows, getAction, spaceId }] =
        crudService.logWorkflowChangesAfterWrite.mock.calls[0];
      expect(workflows.map(({ id }: { id: string }) => id)).toEqual([
        'system-batch-0',
        'system-batch-1',
      ]);
      expect(getAction('system-batch-0')).toBe(WorkflowChangeHistoryAction.workflowInstall);
      expect(spaceId).toBe(SPACE_ID);
      expect(audit.logWorkflowCreated).toHaveBeenCalledTimes(2);
      expect(audit.logWorkflowCreated).toHaveBeenCalledWith(undefined, {
        id: 'system-batch-0',
        managed: true,
        originalWorkflowId: 'system-batch-0',
        ownerPlugin: PLUGIN_ID,
        spaceId: SPACE_ID,
        reason: 'install',
      });
    });

    it('logs one summary of what the pass did', async () => {
      const unchanged = createDefinition({ id: 'system-unchanged' });
      const missing = createDefinition({ id: 'system-missing' });
      const dynamic = createDefinition({
        id: 'system-dynamic',
        management: { lifecycle: 'dynamic' },
      });
      mockManagedWorkflowDefinitions = [unchanged, missing, dynamic];
      const { crudService, logger, service } = createService();
      crudService.getWorkflowDocumentsWithVersionByIds.mockResolvedValue(
        new Map([[unchanged.id, createVersionedDocument(createInstalledSource(unchanged))]])
      );

      await service.bulkInstallManagedWorkflows(toItems([unchanged, missing, dynamic]), PLUGIN_ID);

      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(
            `^Managed workflows: installed 3 workflow\\(s\\) for plugin '${PLUGIN_ID}': ` +
              '1 created, 0 updated, 1 unchanged or deferred, 1 failed, ' +
              'with 1 bulk request\\(s\\) in \\d+ ms$'
          )
        )
      );
    });

    it('reads once and writes nothing when every workflow is unchanged', async () => {
      const definitions = createDefinitions(2);
      mockManagedWorkflowDefinitions = definitions;
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentsWithVersionByIds.mockResolvedValue(
        new Map(
          definitions.map((definition) => [
            definition.id,
            createVersionedDocument(createInstalledSource(definition)),
          ])
        )
      );

      const result = await service.bulkInstallManagedWorkflows(toItems(definitions), PLUGIN_ID);

      expect(result).toEqual({ failed: [] });
      expect(crudService.getWorkflowDocumentsWithVersionByIds).toHaveBeenCalledTimes(1);
      expect(crudService.prepareWorkflowDocumentForStorage).not.toHaveBeenCalled();
      expect(crudService.bulkWriteWorkflowDocuments).not.toHaveBeenCalled();
      expect(crudService.logWorkflowChangesAfterWrite).not.toHaveBeenCalled();
    });

    it('updates a changed workflow against its stored seq_no and keeps its enabled state and creation date', async () => {
      const definition = createDefinition({
        version: 2,
        yaml: workflowYaml({ name: 'Updated Managed Workflow' }),
      });
      mockManagedWorkflowDefinitions = [definition];
      const { audit, crudService, service } = createService();
      const stored = createVersionedDocument(
        createWorkflowSource({
          enabled: false,
          version: 1,
          managedVersion: 1,
          definitionHash: definitionHash(workflowYaml()),
        })
      );
      crudService.getWorkflowDocumentsWithVersionByIds.mockResolvedValue(
        new Map([[WORKFLOW_ID, stored]])
      );

      await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      const [[write]] = crudService.bulkWriteWorkflowDocuments.mock.calls[0];
      expect(write.previous).toBe(stored);
      expect(write.document).toEqual(
        expect.objectContaining({
          enabled: false,
          created_at: stored.source.created_at,
          managedVersion: 2,
          version: 2,
        })
      );
      const [{ getAction }] = crudService.logWorkflowChangesAfterWrite.mock.calls[0];
      expect(getAction(WORKFLOW_ID)).toBe(WorkflowChangeHistoryAction.workflowUpdate);
      expect(audit.logWorkflowUpdated).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ id: WORKFLOW_ID, reason: 'reinstall' })
      );
    });

    it('reports the items it cannot install and still installs the rest', async () => {
      const installable = createDefinition({ id: 'system-installable' });
      const dynamic = createDefinition({
        id: 'system-dynamic',
        management: { lifecycle: 'dynamic' },
      });
      const otherPlugin = createDefinition({ id: 'system-other-plugin', pluginId: 'otherPlugin' });
      const userWorkflow = createDefinition({ id: 'system-user-workflow' });
      const otherSpace = createDefinition({ id: 'system-other-space' });
      const deleted = createDefinition({ id: 'system-deleted' });
      mockManagedWorkflowDefinitions = [
        installable,
        dynamic,
        otherPlugin,
        userWorkflow,
        otherSpace,
        deleted,
      ];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentsWithVersionByIds.mockResolvedValue(
        new Map([
          [userWorkflow.id, createVersionedDocument(createWorkflowSource({ managed: false }))],
          [
            otherSpace.id,
            createVersionedDocument(createInstalledSource(otherSpace, { spaceId: 'other-space' })),
          ],
          [
            deleted.id,
            createVersionedDocument(
              createInstalledSource(deleted, { deleted_at: new Date('2024-02-01T00:00:00.000Z') })
            ),
          ],
        ])
      );

      const { failed } = await service.bulkInstallManagedWorkflows(
        [
          ...toItems([installable, dynamic, otherPlugin, userWorkflow, otherSpace, deleted]),
          { id: 'system-unknown' as ManagedWorkflowId, spaceId: SPACE_ID },
          { id: installable.id as ManagedWorkflowId, spaceId: SPACE_ID },
        ],
        PLUGIN_ID
      );

      expect(failed.map(({ id, error }) => [id, error.message])).toEqual([
        ['system-dynamic', expect.stringContaining('is dynamic')],
        ['system-other-plugin', expect.stringContaining("is owned by plugin 'otherPlugin'")],
        ['system-unknown', 'Unknown managed workflow id: system-unknown'],
        ['system-installable', expect.stringContaining('appears more than once in the batch')],
        [
          'system-user-workflow',
          expect.stringContaining('a user workflow with the same id already exists'),
        ],
        [
          'system-other-space',
          expect.stringContaining("a workflow with the same id exists in space 'other-space'"),
        ],
        [
          'system-deleted',
          expect.stringContaining('a deleted workflow with the same id is still stored'),
        ],
      ]);
      expect(crudService.bulkWriteWorkflowDocuments.mock.calls[0][0].map(({ id }) => id)).toEqual([
        'system-installable',
      ]);
    });

    it.each([
      [
        'the stored workflow is bound',
        (crudService: ReturnType<typeof createCrudServiceMock>) => {
          crudService.getWorkflowDocumentsWithVersionByIds.mockResolvedValue(
            new Map([
              [
                WORKFLOW_ID,
                createVersionedDocument(createWorkflowSource({ definition: boundDefinition })),
              ],
            ])
          );
        },
      ],
      [
        'the definition sets settings.run_as',
        (crudService: ReturnType<typeof createCrudServiceMock>) => {
          crudService.prepareWorkflowDocumentForStorage.mockResolvedValueOnce({
            workflowData: createWorkflowSource({ definition: boundDefinition }),
          });
        },
      ],
    ])('fails a workflow without writing it when %s', async (_case, setUp) => {
      const { crudService, service } = createService();
      setUp(crudService);

      const { failed } = await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      expect(failed).toEqual([
        {
          id: WORKFLOW_ID,
          workflowId: WORKFLOW_ID,
          spaceId: SPACE_ID,
          error: expect.objectContaining({
            message: expect.stringContaining('bound to a service account'),
          }),
        },
      ]);
      expect(crudService.bulkWriteWorkflowDocuments).not.toHaveBeenCalled();
    });

    it(`writes at most ${MANAGED_INSTALL_BULK_MAX_DOCUMENTS} workflows per bulk request`, async () => {
      const definitions = createDefinitions(MANAGED_INSTALL_BULK_MAX_DOCUMENTS + 1);
      mockManagedWorkflowDefinitions = definitions;
      const { crudService, service } = createService();

      await service.bulkInstallManagedWorkflows(toItems(definitions), PLUGIN_ID);

      expect(getBulkWriteSizes(crudService)).toEqual([MANAGED_INSTALL_BULK_MAX_DOCUMENTS, 1]);
      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledTimes(2);
    });

    it('starts a new bulk request before a chunk would exceed the byte limit', async () => {
      const padding = 'x'.repeat(Math.ceil(MANAGED_INSTALL_BULK_MAX_BYTES * 0.6));
      const definitions = [0, 1].map((index) =>
        createDefinition({
          id: `system-large-${index}`,
          yaml: `${workflowYaml({ name: `Large ${index}` })}description: ${padding}\n`,
        })
      );
      mockManagedWorkflowDefinitions = definitions;
      const { crudService, service } = createService();

      await service.bulkInstallManagedWorkflows(toItems(definitions), PLUGIN_ID);

      expect(getBulkWriteSizes(crudService)).toEqual([1, 1]);
    });

    it('re-reads a workflow that lost a concurrent write and skips it once another node installed it', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentsWithVersionByIds
        .mockResolvedValueOnce(new Map())
        .mockResolvedValueOnce(
          new Map([[WORKFLOW_ID, createVersionedDocument(createInstalledSource(definition))]])
        );
      crudService.bulkWriteWorkflowDocuments.mockResolvedValueOnce([{ status: 'conflict' }]);

      const result = await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      expect(result).toEqual({ failed: [] });
      expect(crudService.getWorkflowDocumentsWithVersionByIds).toHaveBeenCalledTimes(2);
      expect(crudService.bulkWriteWorkflowDocuments).toHaveBeenCalledTimes(1);
      expect(crudService.logWorkflowChangesAfterWrite).not.toHaveBeenCalled();
    });

    it('reports a workflow as conflicted after two retries', async () => {
      const { crudService, service } = createService();
      crudService.bulkWriteWorkflowDocuments.mockImplementation(async (writes) =>
        writes.map(() => ({ status: 'conflict' as const }))
      );

      const { failed } = await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      expect(crudService.bulkWriteWorkflowDocuments).toHaveBeenCalledTimes(3);
      expect(failed).toEqual([
        {
          id: WORKFLOW_ID,
          workflowId: WORKFLOW_ID,
          spaceId: SPACE_ID,
          error: expect.any(WorkflowConflictError),
        },
      ]);
      expect(failed[0].error.message).toContain('after 3 attempts');
    });

    it('writes a workflow again after Elasticsearch rejected it as too busy', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.bulkWriteWorkflowDocuments.mockResolvedValueOnce([
        { status: 'rejected', error: new Error('queue full') },
      ]);

      const result = await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      expect(result).toEqual({ failed: [] });
      expect(crudService.getWorkflowDocumentsWithVersionByIds).toHaveBeenCalledTimes(2);
      expect(crudService.bulkWriteWorkflowDocuments).toHaveBeenCalledTimes(2);
      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledTimes(1);
    });

    it('reports a workflow still rejected as too busy after two retries', async () => {
      const { crudService, service } = createService();
      crudService.bulkWriteWorkflowDocuments.mockImplementation(async (writes) =>
        writes.map(() => ({ status: 'rejected' as const, error: new Error('queue full') }))
      );

      const { failed } = await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      expect(crudService.bulkWriteWorkflowDocuments).toHaveBeenCalledTimes(3);
      expect(failed).toHaveLength(1);
      expect(failed[0].error).not.toBeInstanceOf(WorkflowConflictError);
      expect(failed[0].error.message).toBe(
        `Elasticsearch rejected the write of workflow '${WORKFLOW_ID}' as too many requests after 3 attempts: queue full`
      );
    });

    it('rejects when the first read fails', async () => {
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentsWithVersionByIds.mockRejectedValue(
        new Error('search failed')
      );

      await expect(
        service.bulkInstallManagedWorkflows([{ id: WORKFLOW_ID, spaceId: SPACE_ID }], PLUGIN_ID)
      ).rejects.toThrow('search failed');
      expect(crudService.bulkWriteWorkflowDocuments).not.toHaveBeenCalled();
    });

    it('reports the workflows of a failed bulk request and still writes the next chunk', async () => {
      const definitions = createDefinitions(MANAGED_INSTALL_BULK_MAX_DOCUMENTS + 1);
      mockManagedWorkflowDefinitions = definitions;
      const { crudService, service } = createService();
      crudService.bulkWriteWorkflowDocuments.mockRejectedValueOnce(new Error('bulk failed'));

      const { failed } = await service.bulkInstallManagedWorkflows(toItems(definitions), PLUGIN_ID);

      expect(failed).toHaveLength(MANAGED_INSTALL_BULK_MAX_DOCUMENTS);
      expect(failed.every(({ error }) => error.message === 'bulk failed')).toBe(true);
      expect(crudService.bulkWriteWorkflowDocuments).toHaveBeenCalledTimes(2);
      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledTimes(1);
    });

    it('stops before writing when Kibana is stopping, so ready() keeps persisted workflows', async () => {
      const installing = createDefinition({ id: 'system-installing' });
      const persisted = createDefinition({ id: 'system-persisted' });
      mockManagedWorkflowDefinitions = [installing, persisted];
      let stopping = false;
      const crudService = createCrudServiceMock();
      const logger = loggerMock.create();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
        isStopping: () => stopping,
      });
      crudService.getWorkflowDocumentsWithVersionByIds.mockImplementation(async () => {
        stopping = true;
        return new Map();
      });

      const result = await service.bulkInstallManagedWorkflows(toItems([installing]), PLUGIN_ID);

      expect(result).toEqual({ failed: [] });
      expect(crudService.bulkWriteWorkflowDocuments).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('(stopping)'));

      stopping = false;
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        { id: persisted.id, source: createInstalledSource(persisted) },
      ]);
      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
    });

    it('tracks the workflows it installs, so ready() removes only the static workflows it did not', async () => {
      const installed = createDefinition({ id: 'system-installed' });
      const orphan = createDefinition({ id: 'system-orphan' });
      mockManagedWorkflowDefinitions = [installed, orphan];
      const { crudService, service } = createService();

      await service.bulkInstallManagedWorkflows(toItems([installed]), PLUGIN_ID);
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue(
        [installed, orphan].map((definition) => ({
          id: definition.id,
          source: createInstalledSource(definition),
        }))
      );
      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).toHaveBeenCalledTimes(1);
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith('system-orphan', SPACE_ID, {
        managedBy: PLUGIN_ID,
        definitionId: 'system-orphan',
      });
    });
  });

  describe('uninstallManagedWorkflow', () => {
    it('force deletes and audits an existing managed workflow', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { audit, crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          managed: true,
          managedBy: PLUGIN_ID,
          originManagedWorkflowId: WORKFLOW_ID,
        })
      );

      await service.uninstallManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(crudService.deleteWorkflows).toHaveBeenCalledWith(
        [WORKFLOW_ID],
        SPACE_ID,
        { force: true },
        undefined
      );
      expect(audit.logWorkflowDeleted).toHaveBeenCalledWith(undefined, {
        id: WORKFLOW_ID,
        force: true,
        managed: true,
        originalWorkflowId: WORKFLOW_ID,
        ownerPlugin: PLUGIN_ID,
        spaceId: SPACE_ID,
        reason: 'uninstall',
      });
    });
  });

  describe('disableManagedWorkflow', () => {
    it('switches an enabled managed workflow off as its registered owner and records it', async () => {
      mockManagedWorkflowDefinitions = [createDefinition()];
      const { audit, crudService, service } = createService();

      await expect(
        service.disableManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).resolves.toBe(true);

      expect(crudService.disableManagedWorkflowWithoutRequest).toHaveBeenCalledWith(
        WORKFLOW_ID,
        SPACE_ID,
        { managedBy: PLUGIN_ID, definitionId: WORKFLOW_ID }
      );
      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          action: WorkflowChangeHistoryAction.workflowUpdate,
          spaceId: SPACE_ID,
          workflows: [
            expect.objectContaining({
              id: WORKFLOW_ID,
              document: expect.objectContaining({ enabled: false }),
            }),
          ],
        })
      );
      expect(audit.logWorkflowUpdated).toHaveBeenCalledWith(undefined, {
        id: WORKFLOW_ID,
        managed: true,
        originalWorkflowId: WORKFLOW_ID,
        ownerPlugin: PLUGIN_ID,
        spaceId: SPACE_ID,
        reason: 'disable',
      });
    });

    it('switches a bound workflow off and records it with its service account kept', async () => {
      mockManagedWorkflowDefinitions = [createDefinition()];
      const { audit, crudService, service } = createService();
      const boundAndDisabled = createWorkflowSource({ enabled: false });
      boundAndDisabled.definition = {
        version: '1',
        name: boundAndDisabled.name,
        enabled: false,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'account-a' },
      };
      crudService.disableManagedWorkflowWithoutRequest.mockResolvedValue(boundAndDisabled);

      await expect(
        service.disableManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).resolves.toBe(true);

      expect(crudService.logWorkflowChangesAfterWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          workflows: [
            {
              id: WORKFLOW_ID,
              document: expect.objectContaining({
                enabled: false,
                definition: expect.objectContaining({ settings: { run_as: 'account-a' } }),
              }),
            },
          ],
        })
      );
      expect(audit.logWorkflowUpdated).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ id: WORKFLOW_ID, reason: 'disable' })
      );
    });

    it('resolves to false and records nothing when the guarded write finds nothing to switch off', async () => {
      mockManagedWorkflowDefinitions = [createDefinition()];
      const { audit, crudService, service } = createService();
      crudService.disableManagedWorkflowWithoutRequest.mockResolvedValue(null);

      await expect(
        service.disableManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).resolves.toBe(false);

      expect(crudService.logWorkflowChangesAfterWrite).not.toHaveBeenCalled();
      expect(audit.logWorkflowUpdated).not.toHaveBeenCalled();
    });

    it('rejects a caller that did not register the definition before writing', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ pluginId: 'otherPlugin' })];
      const { crudService, service } = createService();

      await expect(
        service.disableManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).rejects.toThrow(
        `Managed workflow '${WORKFLOW_ID}' is owned by plugin 'otherPlugin' but was registered by '${PLUGIN_ID}'`
      );
      expect(crudService.disableManagedWorkflowWithoutRequest).not.toHaveBeenCalled();
    });

    it('records nothing when the guarded write refuses a workflow owned by someone else', async () => {
      mockManagedWorkflowDefinitions = [createDefinition()];
      const { audit, crudService, service } = createService();
      crudService.disableManagedWorkflowWithoutRequest.mockRejectedValue(
        Boom.forbidden('The managed workflow may only be switched off')
      );

      await expect(
        service.disableManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).rejects.toThrow('The managed workflow may only be switched off');

      expect(crudService.logWorkflowChangesAfterWrite).not.toHaveBeenCalled();
      expect(audit.logWorkflowUpdated).not.toHaveBeenCalled();
    });
  });

  describe('getManagedWorkflowStatus', () => {
    it('returns intact when the installed managed workflow matches the registry', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          definitionHash: definitionHash(definition.yaml),
          managedVersion: definition.version,
          originManagedWorkflowId: definition.id,
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual({
        status: 'intact',
        workflowId: WORKFLOW_ID,
        definitionId: WORKFLOW_ID,
        spaceId: SPACE_ID,
        installed: true,
        enabled: true,
        valid: true,
        managedBy: PLUGIN_ID,
        storedVersion: 1,
        registryVersion: 1,
        storedHash: definitionHash(definition.yaml),
        registryHash: definitionHash(definition.yaml),
      });
      expect(crudService.getWorkflowDocumentSource).toHaveBeenCalledWith(WORKFLOW_ID, SPACE_ID, {
        includeDeleted: true,
        includeGlobal: true,
      });
    });

    it('returns missing when the workflow document does not exist', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(null);

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual(
        expect.objectContaining({
          status: 'missing',
          installed: false,
          enabled: null,
          valid: null,
          managedBy: null,
          storedVersion: null,
          storedHash: null,
        })
      );
    });

    it('returns missing when the workflow document is soft-deleted', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({ deleted_at: new Date('2024-01-02T00:00:00.000Z') })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status.status).toBe('missing');
      expect(status.installed).toBe(false);
    });

    it('returns disabled when the installed managed workflow is disabled', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          enabled: false,
          definitionHash: definitionHash(definition.yaml),
          managedVersion: definition.version,
          originManagedWorkflowId: definition.id,
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status.status).toBe('disabled');
      expect(status.enabled).toBe(false);
    });

    it('returns invalid before disabled when the document has no valid definition', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          enabled: false,
          valid: false,
          definition: null,
          definitionHash: definitionHash(definition.yaml),
          managedVersion: definition.version,
          originManagedWorkflowId: definition.id,
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status.status).toBe('invalid');
      expect(status.valid).toBe(false);
    });

    it('returns drifted when the stored hash or version differs from the registry', async () => {
      const definition = createDefinition({ version: 2 });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          definitionHash: 'old-hash',
          managedVersion: 1,
          originManagedWorkflowId: definition.id,
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual(
        expect.objectContaining({
          status: 'drifted',
          storedVersion: 1,
          registryVersion: 2,
          storedHash: 'old-hash',
          registryHash: definitionHash(definition.yaml),
        })
      );
    });

    it('hashes a template rendered with the stored values', async () => {
      const templateValues: TemplateValues = { recipient: 'World', enabled: true };
      const expectedHash = (importedYaml: string): string =>
        renderedHash(createTemplateDefinition({ importedYaml }), templateValues);
      const getStatus = async (importedYaml: string) => {
        const definition = createTemplateDefinition({ importedYaml });
        mockManagedWorkflowDefinitions = [definition];
        const { crudService, service } = createService();
        crudService.getWorkflowDocumentSource.mockResolvedValue(
          createWorkflowSource({
            definitionHash: expectedHash('# imported v1'),
            managedTemplateValues: templateValues,
            managedVersion: definition.version,
            originManagedWorkflowId: definition.id,
          })
        );
        return service.getManagedWorkflowStatus(
          WORKFLOW_ID,
          { spaceId: SPACE_ID },
          definition.pluginId
        );
      };

      expect(await getStatus('# imported v1')).toEqual(
        expect.objectContaining({
          status: 'intact',
          registryHash: expectedHash('# imported v1'),
        })
      );
      expect(await getStatus('# imported v2')).toEqual(
        expect.objectContaining({
          status: 'drifted',
          registryHash: expectedHash('# imported v2'),
        })
      );
    });

    it('returns a null registryHash for a template that is not installed', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(null);

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual(expect.objectContaining({ status: 'missing', registryHash: null }));
    });

    it('returns a null registryHash for a soft-deleted template without rendering its values', async () => {
      const yamlTemplate = jest.fn((values: TemplateValues) =>
        createTemplateDefinition().yamlTemplate(values)
      );
      const definition: TemplateManagedWorkflowDefinition = {
        ...createTemplateDefinition(),
        yamlTemplate,
      };
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          deleted_at: new Date('2024-01-02T00:00:00.000Z'),
          managedTemplateValues: { recipient: 'World', enabled: true },
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual(expect.objectContaining({ status: 'missing', registryHash: null }));
      expect(yamlTemplate).not.toHaveBeenCalled();
    });

    it('returns drifted with a null registryHash when the template throws for the stored values', async () => {
      const definition: TemplateManagedWorkflowDefinition = {
        ...createTemplateDefinition(),
        yamlTemplate: () => {
          throw new Error('stored values no longer render');
        },
      };
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          definitionHash: null,
          managedTemplateValues: { recipient: 'World', enabled: true },
          managedVersion: definition.version,
          originManagedWorkflowId: definition.id,
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual(expect.objectContaining({ status: 'drifted', registryHash: null }));
      expect(logger.warn).toHaveBeenCalledWith(
        `Managed workflows: could not render '${WORKFLOW_ID}' with its stored values`,
        expect.objectContaining({ error: expect.any(Error) })
      );
    });

    it('returns not_managed when a non-managed workflow exists at the resolved id', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          managed: false,
          managedBy: null,
          managedVersion: null,
          definitionHash: null,
          originManagedWorkflowId: null,
        })
      );

      const status = await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        definition.pluginId
      );

      expect(status).toEqual(
        expect.objectContaining({
          status: 'not_managed',
          installed: true,
          managedBy: null,
          storedVersion: null,
          storedHash: null,
        })
      );
    });

    it('resolves explicit workflowId and workflowIdSuffix options', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          definitionHash: definitionHash(definition.yaml),
          managedVersion: definition.version,
          originManagedWorkflowId: definition.id,
        })
      );

      await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID, workflowId: `${WORKFLOW_ID}-custom` },
        definition.pluginId
      );
      await service.getManagedWorkflowStatus(
        WORKFLOW_ID,
        { spaceId: SPACE_ID, workflowIdSuffix: 'tenant-a' },
        definition.pluginId
      );

      expect(crudService.getWorkflowDocumentSource).toHaveBeenNthCalledWith(
        1,
        `${WORKFLOW_ID}-custom`,
        SPACE_ID,
        {
          includeDeleted: true,
          includeGlobal: true,
        }
      );
      expect(crudService.getWorkflowDocumentSource).toHaveBeenNthCalledWith(
        2,
        `${WORKFLOW_ID}-tenant-a`,
        SPACE_ID,
        {
          includeDeleted: true,
          includeGlobal: true,
        }
      );
    });

    it('throws clearly for unknown managed workflow ids', async () => {
      mockManagedWorkflowDefinitions = [];
      const { service } = createService();

      await expect(
        service.getManagedWorkflowStatus(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).rejects.toThrow(`Unknown managed workflow id: ${WORKFLOW_ID}`);
    });

    it('validates definition ownership before querying stored workflow state', async () => {
      const definition = createDefinition({ pluginId: 'otherPlugin' });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();

      await expect(
        service.getManagedWorkflowStatus(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).rejects.toThrow(
        `Managed workflow '${WORKFLOW_ID}' is owned by plugin 'otherPlugin' but was registered by '${PLUGIN_ID}'`
      );
      expect(crudService.getWorkflowDocumentSource).not.toHaveBeenCalled();
    });
  });

  describe('bound managed workflow upgrades', () => {
    const sourceWithAccount = (source: WorkflowProperties): WorkflowProperties => ({
      ...source,
      definition: {
        version: '1',
        name: source.name,
        enabled: source.enabled,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'account-a' },
      },
    });

    it.each(['static', 'dynamic'] as const)(
      'upgrades installed %s v1 to registered v2 after restart without a user request',
      async (lifecycle) => {
        const v1 = createDefinition({
          yaml: `${workflowYaml()}settings:\n  run_as: account-a\n`,
          management: { lifecycle },
        });
        mockManagedWorkflowDefinitions = [v1];
        const { service, crudService } = createService();
        const prepare = crudService.prepareWorkflowDocumentForStorage.getMockImplementation();
        if (!prepare) throw new Error('Missing prepare mock');
        crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
          const { workflowData } = await prepare(params);
          return { workflowData: sourceWithAccount(workflowData) };
        });
        const installer = httpServerMock.createKibanaRequest();
        crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);
        await service.installManagedWorkflow(
          WORKFLOW_ID,
          { spaceId: SPACE_ID },
          PLUGIN_ID,
          installer
        );
        expect(crudService.createWorkflowDocument).toHaveBeenCalledWith(
          WORKFLOW_ID,
          SPACE_ID,
          expect.any(Object),
          installer
        );
        const v1Document = crudService.createWorkflowDocument.mock.calls[0][2];
        crudService.createWorkflowDocument.mockClear();

        const v2 = createDefinition({
          version: 2,
          yaml: `${workflowYaml({ name: 'Upgraded v2' })}settings:\n  run_as: account-a\n`,
          management: { lifecycle },
        });
        mockManagedWorkflowDefinitions = [v2];
        crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
          createVersionedDocument(v1Document)
        );
        crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
          { id: WORKFLOW_ID, source: v1Document },
        ]);
        const { service: restarted } = createService(crudService);
        if (lifecycle === 'static') {
          await restarted.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID);
        }
        await restarted.pluginReady(PLUGIN_ID);

        expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledTimes(1);
        expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
          WORKFLOW_ID,
          SPACE_ID,
          expect.objectContaining({
            document: expect.objectContaining({
              managedVersion: 2,
              yaml: expect.stringContaining('Upgraded v2'),
              definition: expect.objectContaining({ settings: { run_as: 'account-a' } }),
            }),
            request: undefined,
            ifSeqNo: 7,
            ifPrimaryTerm: 13,
            managedWorkflowUpgrade: { pluginId: PLUGIN_ID, definitionId: WORKFLOW_ID },
          })
        );
        expect(crudService.createWorkflowDocument).not.toHaveBeenCalled();
        expect(crudService.deleteWorkflows).not.toHaveBeenCalled();
      }
    );

    it('does not give request-scoped edits the trusted upgrade context', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ version: 2 })];
      const { service, crudService } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(sourceWithAccount(createWorkflowSource()))
      );
      const request = httpServerMock.createKibanaRequest();
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID, request);
      const params = crudService.writeWorkflowDocumentWithOcc.mock.calls[0][2];
      expect(params.request).toBe(request);
      expect(params.managedWorkflowUpgrade).toBeUndefined();
    });

    it('does not trust changes to installed template values', async () => {
      mockManagedWorkflowDefinitions = [createTemplateDefinition()];
      const { service, crudService } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(
          sourceWithAccount(
            createWorkflowSource({
              managedTemplateValues: { recipient: 'original', enabled: true },
            })
          )
        )
      );
      await service.installManagedWorkflow(
        WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          values: { recipient: 'changed', enabled: true },
        },
        PLUGIN_ID
      );
      expect(
        crudService.writeWorkflowDocumentWithOcc.mock.calls[0][2].managedWorkflowUpgrade
      ).toBeUndefined();
    });

    it('does not upgrade on_adopt workflows at restart', async () => {
      mockManagedWorkflowDefinitions = [
        createDefinition({
          version: 2,
          management: { lifecycle: 'dynamic', versionStrategy: 'on_adopt' },
        }),
      ];
      const { service, crudService } = createService();
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(sourceWithAccount(createWorkflowSource()))
      );
      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID);
      await service.pluginReady(PLUGIN_ID);
      expect(crudService.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
    });
  });

  describe('schedule rebinding on upgrade', () => {
    const oldYaml = workflowYaml({ name: 'Scheduled v1' });
    const newYaml = workflowYaml({ name: 'Scheduled v2' });
    const scheduledDefinition = {
      name: 'Scheduled',
      enabled: true,
      triggers: [{ type: 'scheduled', with: { every: '1h' } }],
      steps: [],
    } as unknown as WorkflowYaml;

    const givenScheduledDocuments = (crudService: ReturnType<typeof createCrudServiceMock>) => {
      const prepare = crudService.prepareWorkflowDocumentForStorage.getMockImplementation();
      if (!prepare) throw new Error('Missing prepare mock');
      crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
        const { workflowData } = await prepare(params);
        return { workflowData: { ...workflowData, definition: scheduledDefinition } };
      });
    };

    const storedScheduled = (overrides: Partial<WorkflowProperties> = {}) =>
      createVersionedDocument(
        createWorkflowSource({
          yaml: oldYaml,
          definition: scheduledDefinition,
          definitionHash: definitionHash(oldYaml),
          managedVersion: 1,
          ...overrides,
        })
      );

    it('moves the task of an upgraded workflow to its new yaml', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ version: 2, yaml: newYaml })];
      const taskScheduler = { rebindWorkflowTask: jest.fn().mockResolvedValue(undefined) };
      const { crudService, service } = createService(undefined, taskScheduler);
      givenScheduledDocuments(crudService);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(storedScheduled());

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID);

      expect(taskScheduler.rebindWorkflowTask).toHaveBeenCalledTimes(1);
      expect(taskScheduler.rebindWorkflowTask).toHaveBeenCalledWith(
        WORKFLOW_ID,
        oldYaml,
        getIndexedDocument(crudService).yaml,
        { adoptUnbound: true }
      );
      expect(getIndexedDocument(crudService).yaml).toContain('Scheduled v2');
    });

    it('moves the tasks of upgraded workflows in a bulk install too', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ version: 2, yaml: newYaml })];
      const taskScheduler = { rebindWorkflowTask: jest.fn().mockResolvedValue(undefined) };
      const { crudService, service } = createService(undefined, taskScheduler);
      givenScheduledDocuments(crudService);
      crudService.getWorkflowDocumentsWithVersionByIds.mockResolvedValue(
        new Map([[WORKFLOW_ID, storedScheduled()]])
      );

      await service.bulkInstallManagedWorkflows(
        [{ id: WORKFLOW_ID, spaceId: SPACE_ID }],
        PLUGIN_ID
      );

      const [[write]] = crudService.bulkWriteWorkflowDocuments.mock.calls[0];
      expect(taskScheduler.rebindWorkflowTask).toHaveBeenCalledWith(
        WORKFLOW_ID,
        oldYaml,
        write.document.yaml,
        { adoptUnbound: true }
      );
    });

    it('does not rebind when a user request installs the upgrade', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ version: 2, yaml: newYaml })];
      const taskScheduler = { rebindWorkflowTask: jest.fn() };
      const { crudService, service } = createService(undefined, taskScheduler);
      givenScheduledDocuments(crudService);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(storedScheduled());

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID },
        PLUGIN_ID,
        httpServerMock.createKibanaRequest()
      );

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalled();
      expect(taskScheduler.rebindWorkflowTask).not.toHaveBeenCalled();
    });

    it('does not rebind when the template values changed', async () => {
      const definition = createTemplateDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const taskScheduler = { rebindWorkflowTask: jest.fn() };
      const { crudService, service } = createService(undefined, taskScheduler);
      givenScheduledDocuments(crudService);
      const previousValues: TemplateValues = { recipient: 'World', enabled: true };
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        storedScheduled({
          yaml: definition.yamlTemplate(previousValues),
          definitionHash: renderedHash(definition, previousValues),
          managedTemplateValues: previousValues,
        })
      );

      await service.installManagedWorkflow(
        WORKFLOW_ID,
        { spaceId: SPACE_ID, values: { recipient: 'Someone else', enabled: true } },
        PLUGIN_ID
      );

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalled();
      expect(taskScheduler.rebindWorkflowTask).not.toHaveBeenCalled();
    });

    it('does not adopt an unbound task of a definition with template values', async () => {
      const values: TemplateValues = { recipient: 'World', enabled: true };
      const previous = createTemplateDefinition();
      const definition = createTemplateDefinition({ importedYaml: '# imported v2' });
      mockManagedWorkflowDefinitions = [definition];
      const taskScheduler = { rebindWorkflowTask: jest.fn().mockResolvedValue(undefined) };
      const { crudService, service } = createService(undefined, taskScheduler);
      givenScheduledDocuments(crudService);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        storedScheduled({
          yaml: previous.yamlTemplate(values),
          definitionHash: renderedHash(previous, values),
          managedTemplateValues: values,
        })
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID, values }, PLUGIN_ID);

      expect(taskScheduler.rebindWorkflowTask).toHaveBeenCalledWith(
        WORKFLOW_ID,
        previous.yamlTemplate(values),
        getIndexedDocument(crudService).yaml,
        { adoptUnbound: false }
      );
    });

    it('does not rebind a workflow without a scheduled trigger', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ version: 2, yaml: newYaml })];
      const taskScheduler = { rebindWorkflowTask: jest.fn() };
      const { crudService, service } = createService(undefined, taskScheduler);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        storedScheduled({ definition: { name: 'Scheduled', enabled: true } as WorkflowYaml })
      );

      await service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID);

      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalled();
      expect(taskScheduler.rebindWorkflowTask).not.toHaveBeenCalled();
    });

    it('still installs the upgrade when the task cannot be rebound', async () => {
      mockManagedWorkflowDefinitions = [createDefinition({ version: 2, yaml: newYaml })];
      const taskScheduler = {
        rebindWorkflowTask: jest.fn().mockRejectedValue(new Error('tm down')),
      };
      const { crudService, service, logger } = createService(undefined, taskScheduler);
      givenScheduledDocuments(crudService);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(storedScheduled());

      await expect(
        service.installManagedWorkflow(WORKFLOW_ID, { spaceId: SPACE_ID }, PLUGIN_ID)
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('tm down'));
    });
  });

  describe('pluginReady', () => {
    it('deletes only static managed docs that were not installed during the startup window', async () => {
      const installedDefinition = createDefinition({ id: 'system-installed' });
      const orphanDefinition = createDefinition({ id: 'system-orphan' });
      const dynamicDefinition = createDefinition({
        id: 'system-dynamic',
        management: { lifecycle: 'dynamic', versionStrategy: 'on_adopt' },
      });
      mockManagedWorkflowDefinitions = [installedDefinition, orphanDefinition, dynamicDefinition];
      const { audit, crudService, service } = createService();

      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);
      await service.installManagedWorkflow(
        installedDefinition.id as ManagedWorkflowId,
        { spaceId: SPACE_ID },
        PLUGIN_ID
      );
      crudService.createWorkflowDocument.mockClear();
      crudService.writeWorkflowDocumentWithOcc.mockClear();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: installedDefinition.id,
          source: createWorkflowSource({
            originManagedWorkflowId: installedDefinition.id,
          }),
        },
        {
          id: orphanDefinition.id,
          source: createWorkflowSource({
            originManagedWorkflowId: orphanDefinition.id,
          }),
        },
        {
          id: dynamicDefinition.id,
          source: createWorkflowSource({
            originManagedWorkflowId: dynamicDefinition.id,
            lifecycle: 'dynamic',
          }),
        },
      ]);

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.getManagedWorkflowDocumentsAllSpaces).toHaveBeenCalledWith({
        pluginId: PLUGIN_ID,
      });
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledTimes(1);
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith('system-orphan', SPACE_ID, {
        managedBy: PLUGIN_ID,
        definitionId: 'system-orphan',
      });
      expect(audit.logWorkflowDeleted).toHaveBeenCalledWith(undefined, {
        id: 'system-orphan',
        force: true,
        managed: true,
        originalWorkflowId: 'system-orphan',
        ownerPlugin: PLUGIN_ID,
        spaceId: SPACE_ID,
        reason: 'ready_reconciliation',
      });
    });

    it('auto-updates dynamic workflows with auto version strategy at startup', async () => {
      const definition = createDefinition({
        id: 'system-dynamic',
        version: 2,
        yaml: workflowYaml({ name: 'Updated Dynamic Workflow', enabled: true }),
        management: {
          lifecycle: 'dynamic',
          versionStrategy: 'auto',
          enablement: 'restorable',
        },
      });
      const existingSource = createWorkflowSource({
        enabled: false,
        yaml: workflowYaml({ name: 'Old Dynamic Workflow', enabled: false }),
        definition: { name: 'Old Dynamic Workflow', enabled: false } as WorkflowYaml,
        definitionHash: 'old-hash',
        lifecycle: 'dynamic',
        managedVersion: 1,
        originManagedWorkflowId: definition.id,
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: definition.id,
          source: existingSource,
        },
      ]);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(existingSource)
      );

      await service.pluginReady(PLUGIN_ID);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.enabled).toBe(false);
      expect(indexedDocument.lifecycle).toBe('dynamic');
      expect(indexedDocument.managedVersion).toBe(2);
      expect(indexedDocument.definitionHash).toBe(definitionHash(definition.yaml));
      expect(indexedDocument.yaml).toContain('name: Updated Dynamic Workflow');
      expect(indexedDocument.yaml).toContain('enabled: false');
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        definition.id,
        SPACE_ID,
        expect.objectContaining({
          document: expect.any(Object),
          ifSeqNo: expect.any(Number),
          ifPrimaryTerm: expect.any(Number),
        })
      );
    });

    it('skips orphan deletes but still auto-upgrades dynamic workflows when install pass is incomplete', async () => {
      const staticDefinition = createDefinition({ id: 'system-static' });
      const dynamicDefinition = createDefinition({
        id: 'system-dynamic',
        version: 2,
        yaml: workflowYaml({ name: 'Updated Dynamic Workflow', enabled: true }),
        management: {
          lifecycle: 'dynamic',
          versionStrategy: 'auto',
          enablement: 'restorable',
        },
      });
      mockManagedWorkflowDefinitions = [staticDefinition, dynamicDefinition];
      const logger = loggerMock.create();
      const crudService = createCrudServiceMock();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
      });

      const dynamicSource = createWorkflowSource({
        enabled: false,
        yaml: workflowYaml({ name: 'Old Dynamic Workflow', enabled: false }),
        definition: { name: 'Old Dynamic Workflow', enabled: false } as WorkflowYaml,
        definitionHash: 'old-hash',
        lifecycle: 'dynamic',
        managedVersion: 1,
        originManagedWorkflowId: dynamicDefinition.id,
      });
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: staticDefinition.id,
          source: createWorkflowSource({
            originManagedWorkflowId: staticDefinition.id,
          }),
        },
        {
          id: dynamicDefinition.id,
          source: dynamicSource,
        },
      ]);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(dynamicSource)
      );

      service.markInstallIncomplete(PLUGIN_ID);
      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          `running 1 dynamic auto upgrade(s) for plugin '${PLUGIN_ID}' despite incomplete static installs`
        )
      );
      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.lifecycle).toBe('dynamic');
      expect(indexedDocument.managedVersion).toBe(2);
      expect(indexedDocument.definitionHash).toBe(definitionHash(dynamicDefinition.yaml));
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        dynamicDefinition.id,
        SPACE_ID,
        expect.objectContaining({
          document: expect.any(Object),
          ifSeqNo: expect.any(Number),
          ifPrimaryTerm: expect.any(Number),
        })
      );
    });

    it('preserves tracked static docs and would-be orphans when install pass is incomplete', async () => {
      const trackedDefinition = createDefinition({ id: 'system-tracked' });
      const orphanDefinition = createDefinition({ id: 'system-orphan' });
      mockManagedWorkflowDefinitions = [trackedDefinition, orphanDefinition];
      const logger = loggerMock.create();
      const crudService = createCrudServiceMock();
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
      });

      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(null);
      await service.installManagedWorkflow(
        trackedDefinition.id as ManagedWorkflowId,
        { spaceId: SPACE_ID },
        PLUGIN_ID
      );
      crudService.createWorkflowDocument.mockClear();
      crudService.writeWorkflowDocumentWithOcc.mockClear();

      service.markInstallIncomplete(PLUGIN_ID);
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: trackedDefinition.id,
          source: createWorkflowSource({
            originManagedWorkflowId: trackedDefinition.id,
          }),
        },
        {
          id: orphanDefinition.id,
          source: createWorkflowSource({
            originManagedWorkflowId: orphanDefinition.id,
          }),
        },
      ]);

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(crudService.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('dynamic auto upgrade'));
      expect(service.isPluginReady(PLUGIN_ID)).toBe(true);
    });

    it('skips dynamic auto upgrade writes when stopping mid-upgrade under an incomplete install pass', async () => {
      const dynamicDefinition = createDefinition({
        id: 'system-dynamic',
        version: 2,
        yaml: workflowYaml({ name: 'Updated Dynamic Workflow', enabled: true }),
        management: {
          lifecycle: 'dynamic',
          versionStrategy: 'auto',
          enablement: 'restorable',
        },
      });
      mockManagedWorkflowDefinitions = [dynamicDefinition];
      let stopping = false;
      const logger = loggerMock.create();
      const crudService = createCrudServiceMock();
      mockPrepareReturnsInitialVersion(crudService);
      const service = new ManagedWorkflowsService({
        crudService: crudService as unknown as WorkflowCrudService,
        workflowsExecutionEngine: createExecutionEngineMock(),
        logger,
        isStopping: () => stopping,
      });

      const dynamicSource = createWorkflowSource({
        enabled: false,
        yaml: workflowYaml({ name: 'Old Dynamic Workflow', enabled: false }),
        definition: { name: 'Old Dynamic Workflow', enabled: false } as WorkflowYaml,
        definitionHash: 'old-hash',
        lifecycle: 'dynamic',
        managedVersion: 1,
        originManagedWorkflowId: dynamicDefinition.id,
      });
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: dynamicDefinition.id,
          source: dynamicSource,
        },
      ]);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(dynamicSource)
      );
      const prepareImpl = crudService.prepareWorkflowDocumentForStorage.getMockImplementation()!;
      crudService.prepareWorkflowDocumentForStorage.mockImplementation(async (params) => {
        const result = await prepareImpl(params);
        stopping = true;
        return result;
      });

      service.markInstallIncomplete(PLUGIN_ID);
      await expect(service.pluginReady(PLUGIN_ID)).resolves.toBeUndefined();

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
      expect(crudService.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping ready() orphan cleanup for plugin '${PLUGIN_ID}'`)
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          `running 1 dynamic auto upgrade(s) for plugin '${PLUGIN_ID}' despite incomplete static installs`
        )
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`skipping install update '${dynamicDefinition.id}' (stopping)`)
      );
      expect(service.isPluginReady(PLUGIN_ID)).toBe(true);
    });

    it('preserves template values when auto-updating dynamic workflows at startup', async () => {
      const definition = createTemplateDefinition({
        id: 'system-dynamic-template',
        management: { lifecycle: 'dynamic', versionStrategy: 'auto' },
      });
      const templateValues: TemplateValues = { recipient: 'Persisted Override', enabled: false };
      const existingSource = createWorkflowSource({
        enabled: false,
        yaml: workflowYaml({ name: 'Old Dynamic Workflow', enabled: false }),
        definition: { name: 'Old Dynamic Workflow', enabled: false } as WorkflowYaml,
        definitionHash: 'old-hash',
        lifecycle: 'dynamic',
        managedTemplateValues: templateValues,
        originManagedWorkflowId: definition.id,
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: `${definition.id}-instance`,
          source: existingSource,
        },
      ]);
      crudService.getWorkflowDocumentWithVersion.mockResolvedValue(
        createVersionedDocument(existingSource)
      );

      await service.pluginReady(PLUGIN_ID);

      const indexedDocument = getIndexedDocument(crudService);
      expect(indexedDocument.managedTemplateValues).toEqual(templateValues);
      expect(indexedDocument.yaml).toContain('Managed Workflow - Persisted Override');
      expect(indexedDocument.yaml).toContain('enabled: false');
      expect(crudService.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
        `${definition.id}-instance`,
        SPACE_ID,
        expect.objectContaining({
          document: expect.any(Object),
          ifSeqNo: expect.any(Number),
          ifPrimaryTerm: expect.any(Number),
        })
      );
    });

    it('does not auto-update dynamic workflows with on_adopt version strategy at startup', async () => {
      const definition = createDefinition({
        id: 'system-dynamic',
        version: 2,
        management: { lifecycle: 'dynamic', versionStrategy: 'on_adopt' },
      });
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, service } = createService();

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.getManagedWorkflowDocumentsAllSpaces).not.toHaveBeenCalled();
      expectNoOccWrites(crudService);
    });

    it('does not update on_adopt templated dynamic workflows during startup reconciliation', async () => {
      const autoDefinition = createDefinition({
        id: 'system-dynamic-auto',
        management: { lifecycle: 'dynamic', versionStrategy: 'auto' },
      });
      const onAdoptDefinition = createTemplateDefinition({
        id: 'system-dynamic-on-adopt',
        management: { lifecycle: 'dynamic', versionStrategy: 'on_adopt' },
      });
      const templateValues: TemplateValues = { recipient: 'Persisted Override', enabled: false };
      mockManagedWorkflowDefinitions = [autoDefinition, onAdoptDefinition];
      const { crudService, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: `${onAdoptDefinition.id}-instance`,
          source: createWorkflowSource({
            enabled: false,
            definitionHash: 'old-hash',
            lifecycle: 'dynamic',
            managedTemplateValues: templateValues,
            originManagedWorkflowId: onAdoptDefinition.id,
          }),
        },
      ]);

      await service.pluginReady(PLUGIN_ID);

      expect(crudService.getWorkflowDocumentWithVersion).not.toHaveBeenCalled();
      expectNoOccWrites(crudService);
    });

    it('is idempotent when called more than once', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();

      await service.pluginReady(PLUGIN_ID);
      await service.pluginReady(PLUGIN_ID);

      expect(crudService.getManagedWorkflowDocumentsAllSpaces).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        `Managed workflows: plugin '${PLUGIN_ID}' called ready() more than once. Ignoring.`
      );
    });

    it('stays not ready when reconciliation fails, so ready() can run it again', async () => {
      const definition = createDefinition();
      mockManagedWorkflowDefinitions = [definition];
      const { crudService, logger, service } = createService();
      const readFailure = new Error('There are no living connections');
      crudService.getManagedWorkflowDocumentsAllSpaces
        .mockRejectedValueOnce(readFailure)
        .mockResolvedValueOnce([]);

      await expect(service.pluginReady(PLUGIN_ID)).rejects.toBe(readFailure);
      expect(service.isPluginReady(PLUGIN_ID)).toBe(false);

      await service.pluginReady(PLUGIN_ID);

      expect(service.isPluginReady(PLUGIN_ID)).toBe(true);
      expect(crudService.getManagedWorkflowDocumentsAllSpaces).toHaveBeenCalledTimes(2);
      expect(logger.warn).not.toHaveBeenCalledWith(
        `Managed workflows: plugin '${PLUGIN_ID}' called ready() more than once. Ignoring.`
      );
    });
  });

  describe('cleanupUnregisteredOrphans', () => {
    it('deletes managed docs whose owner or definition is no longer registered', async () => {
      const knownDefinition = createDefinition({ id: 'system-known' });
      mockManagedWorkflowDefinitions = [knownDefinition];
      const { audit, crudService, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-known',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: knownDefinition.id,
          }),
        },
        {
          id: 'system-unregistered-owner',
          source: createWorkflowSource({
            managedBy: 'removedPlugin',
            originManagedWorkflowId: knownDefinition.id,
          }),
        },
        {
          id: 'system-removed-definition',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
        {
          id: 'system-missing-owner',
          source: createWorkflowSource({
            managedBy: null,
            originManagedWorkflowId: knownDefinition.id,
            spaceId: 'other-space',
          }),
        },
        {
          id: 'system-missing-definition',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: null,
            spaceId: 'other-space',
          }),
        },
      ]);

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(crudService.getManagedWorkflowDocumentsAllSpaces).toHaveBeenCalledWith({
        includeDeleted: true,
      });
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledTimes(4);
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith(
        'system-unregistered-owner',
        SPACE_ID,
        { managedBy: 'removedPlugin', definitionId: knownDefinition.id }
      );
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith(
        'system-removed-definition',
        SPACE_ID,
        { managedBy: PLUGIN_ID, definitionId: 'system-removed' }
      );
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith(
        'system-missing-owner',
        'other-space',
        { managedBy: null, definitionId: knownDefinition.id }
      );
      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith(
        'system-missing-definition',
        'other-space',
        { managedBy: PLUGIN_ID, definitionId: null }
      );
      expect(audit.logWorkflowDeleted).toHaveBeenCalledWith(undefined, {
        id: 'system-missing-owner',
        force: true,
        managed: true,
        originalWorkflowId: knownDefinition.id,
        ownerPlugin: null,
        spaceId: 'other-space',
        reason: 'orphan_cleanup',
      });
      expect(audit.logWorkflowDeleted).toHaveBeenCalledWith(undefined, {
        id: 'system-missing-definition',
        force: true,
        managed: true,
        originalWorkflowId: null,
        ownerPlugin: PLUGIN_ID,
        spaceId: 'other-space',
        reason: 'orphan_cleanup',
      });
    });

    it('continues removing orphans when one delete throws', async () => {
      const knownDefinition = createDefinition({ id: 'system-known' });
      mockManagedWorkflowDefinitions = [knownDefinition];
      const { audit, crudService, logger, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-removed-definition',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
        {
          id: 'system-unregistered-owner',
          source: createWorkflowSource({
            managedBy: 'removedPlugin',
            originManagedWorkflowId: knownDefinition.id,
          }),
        },
      ]);
      crudService.deleteManagedOrphan.mockImplementation(async (id: string) => {
        if (id === 'system-removed-definition') {
          throw new Error('doc delete failed');
        }
        return true;
      });

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(audit.logWorkflowDeleted).toHaveBeenCalledTimes(1);
      expect(audit.logWorkflowDeleted).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ id: 'system-unregistered-owner', reason: 'orphan_cleanup' })
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('system-removed-definition'),
        expect.objectContaining({ error: expect.any(Error) })
      );
      expect(crudService.disableManagedWorkflowWithoutRequest).toHaveBeenCalledTimes(1);
      expect(crudService.disableManagedWorkflowWithoutRequest).toHaveBeenCalledWith(
        'system-removed-definition',
        SPACE_ID,
        { managedBy: PLUGIN_ID, definitionId: 'system-removed' }
      );
    });

    it('disables an orphan that is no longer there to delete', async () => {
      mockManagedWorkflowDefinitions = [];
      const { audit, crudService, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-gone-orphan',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
      ]);
      crudService.deleteManagedOrphan.mockResolvedValue(false);

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(audit.logWorkflowDeleted).not.toHaveBeenCalled();
      expect(crudService.disableManagedWorkflowWithoutRequest).toHaveBeenCalledWith(
        'system-gone-orphan',
        SPACE_ID,
        { managedBy: PLUGIN_ID, definitionId: 'system-removed' }
      );
    });

    it('keeps sweeping when disabling an undeleted orphan fails', async () => {
      mockManagedWorkflowDefinitions = [];
      const { crudService, logger, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-first',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
        {
          id: 'system-second',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
      ]);
      crudService.deleteManagedOrphan.mockImplementation(async (id: string) => {
        if (id === 'system-first') {
          throw new Error('running executions');
        }
        return true;
      });
      crudService.disableManagedWorkflowWithoutRequest.mockRejectedValueOnce(
        new Error('disable failed')
      );

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(crudService.deleteManagedOrphan).toHaveBeenCalledWith('system-second', SPACE_ID, {
        managedBy: PLUGIN_ID,
        definitionId: 'system-removed',
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining("failed to disable orphaned workflow 'system-first'"),
        expect.objectContaining({ error: expect.any(Error) })
      );
    });

    it('retries an orphan delete after a concurrent write conflict', async () => {
      mockManagedWorkflowDefinitions = [];
      const { audit, crudService, logger, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-contended',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
      ]);
      crudService.deleteManagedOrphan
        .mockRejectedValueOnce(Object.assign(new Error('version conflict'), { statusCode: 409 }))
        .mockResolvedValueOnce(true);

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(crudService.deleteManagedOrphan).toHaveBeenCalledTimes(2);
      expect(audit.logWorkflowDeleted).toHaveBeenCalledTimes(1);
      expect(crudService.disableManagedWorkflowWithoutRequest).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('warns instead of erroring when orphan delete conflicts persist', async () => {
      mockManagedWorkflowDefinitions = [];
      const { crudService, logger, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-contended',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
      ]);
      crudService.deleteManagedOrphan.mockRejectedValue(
        Object.assign(new Error('version conflict'), { meta: { statusCode: 409 } })
      );

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(crudService.deleteManagedOrphan).toHaveBeenCalledTimes(3);
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("failed to remove orphaned workflow 'system-contended'"),
        expect.objectContaining({ error: expect.any(Error) })
      );
      expect(crudService.disableManagedWorkflowWithoutRequest).toHaveBeenCalledTimes(1);
    });

    it('does not retry an orphan with running executions', async () => {
      mockManagedWorkflowDefinitions = [];
      const { crudService, logger, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: 'system-running',
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: 'system-removed',
          }),
        },
      ]);
      crudService.deleteManagedOrphan.mockRejectedValue(
        new WorkflowConflictError(
          'Cannot force-delete workflow with running executions: system-running',
          'system-running'
        )
      );

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(crudService.deleteManagedOrphan).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining("failed to remove orphaned workflow 'system-running'"),
        expect.objectContaining({ error: expect.any(WorkflowConflictError) })
      );
    });

    it('does not delete managed docs for registered owners with known definitions', async () => {
      const staticDefinition = createDefinition({ id: 'system-static' });
      const dynamicDefinition = createDefinition({
        id: 'system-dynamic',
        management: { lifecycle: 'dynamic' },
      });
      mockManagedWorkflowDefinitions = [staticDefinition, dynamicDefinition];
      const { crudService, service } = createService();
      crudService.getManagedWorkflowDocumentsAllSpaces.mockResolvedValue([
        {
          id: staticDefinition.id,
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: staticDefinition.id,
          }),
        },
        {
          id: dynamicDefinition.id,
          source: createWorkflowSource({
            managedBy: PLUGIN_ID,
            originManagedWorkflowId: dynamicDefinition.id,
            lifecycle: 'dynamic',
          }),
        },
      ]);

      await service.cleanupUnregisteredOrphans([PLUGIN_ID]);

      expect(crudService.deleteManagedOrphan).not.toHaveBeenCalled();
    });
  });

  describe('executeManagedWorkflow', () => {
    it('executes a global managed workflow from a tenant space using tenant execution context', async () => {
      const definition = createDefinition();
      const request = {} as KibanaRequest;
      const { crudService, workflowsExecutionEngine, service } = createService();
      mockManagedWorkflowDefinitions = [definition];
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          spaceId: '*',
          workflowUid: 'uid-current',
          definition: { name: 'Managed Workflow', enabled: true } as WorkflowYaml,
        })
      );

      const executionId = await service.executeManagedWorkflow(
        WORKFLOW_ID,
        request,
        {
          spaceId: SPACE_ID,
          inputs: { foo: 'bar' },
          triggeredBy: 'test',
          metadata: { source: 'unit-test' },
        },
        definition.pluginId
      );

      expect(executionId).toBe('execution-1');
      expect(crudService.getWorkflowDocumentSource).toHaveBeenCalledWith(WORKFLOW_ID, SPACE_ID, {
        includeGlobal: true,
      });
      expect(workflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining<Partial<WorkflowExecutionEngineModel>>({
          id: WORKFLOW_ID,
          managed: true,
          managedBy: PLUGIN_ID,
          originManagedWorkflowId: WORKFLOW_ID,
          managedVersion: 1,
          workflowUid: 'uid-current',
        }),
        {
          spaceId: SPACE_ID,
          inputs: { foo: 'bar' },
          triggeredBy: 'test',
          metadata: { source: 'unit-test' },
        },
        request
      );
    });

    it('refuses a workflow whose identity can only come from a parent', async () => {
      // This method starts the engine directly, bypassing the runWorkflow standalone
      // gate, so it must apply the delegated-identity check itself.
      const definition = createDefinition();
      const request = {} as KibanaRequest;
      const { crudService, workflowsExecutionEngine, service } = createService();
      mockManagedWorkflowDefinitions = [definition];
      crudService.getWorkflowDocumentSource.mockResolvedValue(
        createWorkflowSource({
          spaceId: '*',
          definition: {
            name: 'Managed Workflow',
            enabled: true,
            steps: [
              {
                id: 'child',
                type: 'workflow.execute',
                with: { 'run-as-mode': 'inherit' },
              },
            ],
          } as unknown as WorkflowYaml,
        })
      );

      await expect(
        service.executeManagedWorkflow(
          WORKFLOW_ID,
          request,
          { spaceId: SPACE_ID, inputs: {} },
          definition.pluginId
        )
      ).rejects.toThrow(WorkflowRequiresDelegatedIdentityError);
      expect(workflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
    });
  });
});
