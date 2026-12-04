/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Shared test fixtures for the `cases_analytics_v2` Jest suites.
 * Lives under `__test_helpers__/` (Jest's default `roots` ignore
 * folder) so it never compiles into production bundles.
 *
 * Add a fixture here only when it's used by more than one test file;
 * per-file fixtures stay local to their `*.test.ts`.
 */

import type {
  SavedObject,
  SavedObjectReference,
  SavedObjectsClientContract,
  SavedObjectsFindResponse,
} from '@kbn/core/server';
import type { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { DataView, DataViewSpec, RuntimeFieldSpec } from '@kbn/data-views-plugin/common';
import type { DataViewsServerPluginStart } from '@kbn/data-views-plugin/server';
import { stringify as stringifyYaml } from 'yaml';
import {
  CASE_FIELD_DEFINITION_SAVED_OBJECT,
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  CASE_TEMPLATE_SAVED_OBJECT,
  CASE_USER_ACTION_SAVED_OBJECT,
} from '../../../common/constants';
import {
  CasePersistedSeverity,
  CasePersistedStatus,
  type CasePersistedAttributes,
} from '../../common/types/case';
import type { UserActionPersistedAttributes } from '../../common/types/user_actions';
import type { CasesAnalyticsV2WriterContract } from '../writer';
import type { CasesActivityV2WriterContract } from '../writer/activity';

// ----- Saved-object factories -----

export const makeObservablePreviewResponse = (scopes: Array<Record<string, string[]>> = [{}]) => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { hits: [] },
  aggregations: Object.fromEntries(
    scopes.map((byCase, index) => [
      `scope${index}`,
      {
        refs: {
          cases: {
            caseIds: {
              buckets: Object.entries(byCase).map(([key, values]) => ({
                key,
                reverse: {
                  doc_count: values.length,
                  oldest: {
                    hits: {
                      hits: values.map((value) => ({
                        _source: { [CASE_OBSERVABLE_SAVED_OBJECT]: { type_key: 'domain', value } },
                      })),
                    },
                  },
                },
              })),
            },
          },
        },
      },
    ])
  ),
});

/**
 * Build a `cases` SO with safe defaults. Override timestamps when
 * the test cares about created/updated boundaries (reconciliation);
 * leave them alone otherwise (writer).
 */
export const makeCase = (
  id: string,
  opts: {
    createdAt?: string;
    updatedAt?: string | null;
    owner?: string;
  } = {}
): SavedObject<CasePersistedAttributes> =>
  ({
    type: CASE_SAVED_OBJECT,
    id,
    namespaces: ['default'],
    references: [],
    attributes: {
      owner: opts.owner ?? 'securitySolution',
      title: id,
      description: '',
      tags: [],
      assignees: [],
      severity: CasePersistedSeverity.LOW,
      status: CasePersistedStatus.OPEN,
      created_at: opts.createdAt ?? '2026-05-01T00:00:00.000Z',
      updated_at: opts.updatedAt === undefined ? '2026-05-01T00:00:00.000Z' : opts.updatedAt,
      closed_at: null,
      created_by: { username: 'jane', full_name: 'J', email: 'j@e.com', profile_uid: 'p-1' },
      closed_by: null,
      updated_by: null,
      duration: null,
      total_alerts: 0,
      total_comments: 0,
      connector: { name: 'none', type: '.none', fields: null },
      external_service: null,
      settings: { syncAlerts: false },
    } as unknown as CasePersistedAttributes,
  }) as SavedObject<CasePersistedAttributes>;

/** Provides an existing mirror revision and realtime case lookups for writer fixtures. */
export const stubExistingCaseMirrors = (
  es: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>,
  client: ReturnType<typeof savedObjectsClientMock.create>
): void => {
  es.mget.mockResponseImplementation((request) => ({
    body: {
      docs: (Array.isArray(request?.ids) ? request.ids : []).map((_id) => ({
        _id,
        _index: '.cases',
        found: true,
        _seq_no: 10,
        _primary_term: 1,
      })),
    },
  }));
  client.bulkGet.mockImplementation(async (requests) => ({
    saved_objects: requests.map(({ id, type, fields, namespaces }) =>
      fields
        ? { id, type, error: { statusCode: 404, error: 'Not Found', message: 'deleted' } }
        : { ...makeCase(id), namespaces }
    ),
  }));
};

/**
 * Build a `cases-user-actions` SO with safe defaults, for the activity
 * surface (writer, runner, doc-builder). Mirrors the real persisted
 * shape: the parent case lives in `references` (name `associated-cases`)
 * and, for connector actions, the connector id lives in `references`
 * under `CONNECTOR_ID_REFERENCE_NAME` (not in the payload).
 *
 * Override `namespaces` when a test exercises non-default-space
 * `space_id` resolution; leave it alone otherwise.
 */
export const makeUserAction = (
  id: string,
  opts: {
    type?: string;
    action?: string;
    payload?: Record<string, unknown>;
    owner?: string;
    createdAt?: string;
    namespaces?: string[];
    references?: SavedObjectReference[];
    createdBy?: UserActionPersistedAttributes['created_by'] | null;
    source?: UserActionPersistedAttributes['source'];
  } = {}
): SavedObject<UserActionPersistedAttributes> =>
  ({
    type: CASE_USER_ACTION_SAVED_OBJECT,
    id,
    namespaces: opts.namespaces ?? ['default'],
    references: opts.references ?? [
      { id: 'case-1', type: CASE_SAVED_OBJECT, name: 'associated-cases' },
    ],
    attributes: {
      action: opts.action ?? 'create',
      type: opts.type ?? 'create_case',
      payload: opts.payload ?? {},
      owner: opts.owner ?? 'securitySolution',
      created_at: opts.createdAt ?? '2026-05-01T00:00:00.000Z',
      created_by:
        opts.createdBy === undefined
          ? { username: 'jane', full_name: 'J', email: 'j@e.com', profile_uid: 'p-1' }
          : opts.createdBy,
      ...(opts.source !== undefined ? { source: opts.source } : {}),
    } as UserActionPersistedAttributes,
  }) as SavedObject<UserActionPersistedAttributes>;

/**
 * Build a `cases-templates` SO with the persisted shape the analytics-v2
 * data view service reads. The service parses `attributes.definition` (the
 * raw YAML) and resolves `$ref` fields against the template owner's field
 * library, so the factory renders the given field entries into a valid YAML
 * definition and carries an `owner`.
 *
 * Field entries are either inline (`{ name, type, control }`) or references
 * (`{ $ref, name? }`) so tests can exercise both resolution paths.
 */
export interface TemplateFieldLike {
  name?: string;
  label?: string;
  type?: string;
  control?: string;
  $ref?: string;
}

export interface TemplateLike {
  definition?: string;
  owner?: string;
}

export const makeTemplate = (
  id: string,
  fields: TemplateFieldLike[],
  { owner = 'securitySolution' }: { owner?: string } = {}
): SavedObject<TemplateLike> =>
  ({
    type: CASE_TEMPLATE_SAVED_OBJECT,
    id,
    namespaces: ['default'],
    references: [],
    attributes: { owner, definition: stringifyYaml({ fields }) },
  }) as unknown as SavedObject<TemplateLike>;

/**
 * Build a `cases-field-definitions` SO the analytics-v2 data view service
 * reads for runtime projection. The service consumes `attributes.name`
 * (what a template `$ref` points at), `attributes.owner` (scopes `$ref`
 * resolution), `attributes.definition` (a YAML string of a single field
 * entry), and `attributes.isGlobal`, so the factory derives the YAML from
 * `{ name, type, control }`.
 */
export interface FieldDefinitionLike {
  name: string;
  owner: string;
  definition: string;
  isGlobal?: boolean;
}

export const makeFieldDefinition = (
  id: string,
  {
    name,
    type,
    control = 'INPUT_TEXT',
    isGlobal = true,
    owner = 'securitySolution',
  }: { name: string; type: string; control?: string; isGlobal?: boolean; owner?: string }
): SavedObject<FieldDefinitionLike> =>
  ({
    type: CASE_FIELD_DEFINITION_SAVED_OBJECT,
    id,
    namespaces: ['default'],
    references: [],
    attributes: {
      name,
      owner,
      isGlobal,
      definition: stringifyYaml({ name, type, control }),
    },
  }) as unknown as SavedObject<FieldDefinitionLike>;

// ----- SO client `find` stub -----

/**
 * Stub the SO client's `find` to return one populated page, then
 * empty pages thereafter. Mirrors how the production callers
 * (`runner.ts`, `data_view/service.ts`) page until they see a short
 * response.
 *
 * Generic over the SO attributes shape so the same stub works for
 * cases, templates, or any other SO type a suite consumes.
 */
export const stubFindOnePage = <T>(
  client: ReturnType<typeof savedObjectsClientMock.create>,
  results: Array<SavedObject<T>>,
  perPage = 100
): void => {
  stubFindWithPages(client, [results], perPage);
};

/**
 * Stub the SO client's `find` to return a sequence of single-page
 * responses — one page per outer call to `client.find`. Once the
 * sequence is exhausted, every subsequent call returns an empty page.
 *
 * Use this when a test issues multiple `collectSnakeKeysForSpace` /
 * `runReconciliation` cycles and needs each cycle to see a different
 * template or case set (e.g. fingerprint cache-hit vs miss).
 */
export const stubFindWithPages = <T>(
  client: ReturnType<typeof savedObjectsClientMock.create>,
  pages: Array<Array<SavedObject<T>>>,
  perPage = 100
): void => {
  let callIdx = 0;
  client.find.mockImplementation(async (options) => {
    // The data view service reads two SO types per ensure cycle
    // (templates + field definitions). This legacy stub only feeds the
    // template/case page sequence; field-definition reads return empty so
    // they don't consume a page meant for the next cycle. Suites that
    // exercise global fields use `stubFindByType` instead.
    const type = (options as { type?: string })?.type;
    if (type === CASE_FIELD_DEFINITION_SAVED_OBJECT) {
      return emptyPage<T>(perPage);
    }
    const page = pages[callIdx] ?? [];
    callIdx++;
    return toFindResponse(page, perPage);
  });
};

const emptyPage = <T>(perPage: number): SavedObjectsFindResponse<T> =>
  toFindResponse<T>([], perPage);

const toFindResponse = <T>(
  page: Array<SavedObject<T>>,
  perPage: number
): SavedObjectsFindResponse<T> =>
  ({
    saved_objects: page.map((so, idx) => ({ ...so, score: 1, sort: [idx] })) as never,
    total: page.length,
    per_page: perPage,
    page: 1,
  }) as SavedObjectsFindResponse<T>;

/**
 * Route the SO client's `find` by requested `type`, each type serving its
 * own single populated page then empty pages thereafter. Use when a test
 * needs templates and field definitions to resolve independently (the
 * data view service reads both per ensure cycle).
 */
export const stubFindByType = (
  client: ReturnType<typeof savedObjectsClientMock.create>,
  results: {
    templates?: Array<SavedObject<TemplateLike>>;
    fieldDefinitions?: Array<SavedObject<FieldDefinitionLike>>;
  },
  perPage = 100
): void => {
  const served = { templates: false, fieldDefinitions: false };
  client.find.mockImplementation(async (options) => {
    const type = (options as { type?: string })?.type;
    if (type === CASE_FIELD_DEFINITION_SAVED_OBJECT) {
      if (served.fieldDefinitions) return emptyPage(perPage);
      served.fieldDefinitions = true;
      return toFindResponse(results.fieldDefinitions ?? [], perPage);
    }
    if (served.templates) return emptyPage(perPage);
    served.templates = true;
    return toFindResponse(results.templates ?? [], perPage);
  });
};

// ----- Writer mocks -----

/**
 * Mock implementation of the writer contract for tests that only
 * need to assert the right calls are made (reconciliation runner,
 * anything orchestrating bulk dispatches).
 *
 * Tests that exercise the real writer's retry / failure logic
 * construct it directly — see `writer/writer.test.ts`.
 */
export const makeWriterMock = (): jest.Mocked<CasesAnalyticsV2WriterContract> => ({
  upsertCase: jest.fn(),
  deleteCase: jest.fn(),
  bulkUpsertCases: jest.fn(),
  bulkDeleteCases: jest.fn(),
  bulkUpsertCasesAwait: jest.fn().mockResolvedValue(undefined),
});

/**
 * Mock implementation of the activity writer contract. Same intent as
 * `makeWriterMock` — for tests asserting the right calls are dispatched
 * (activity runner, service-layer cascade/mirror hooks). Tests that
 * exercise the real writer's retry / failure logic construct it directly
 * — see `writer/activity.test.ts`.
 */
export const makeActivityWriterMock = (): jest.Mocked<CasesActivityV2WriterContract> => ({
  upsertAction: jest.fn(),
  bulkUpsertActions: jest.fn(),
  bulkDeleteActionsByCaseIds: jest.fn(),
  bulkUpsertActionsAwait: jest.fn().mockResolvedValue(undefined),
});

// ----- Data-views service mocks -----

export interface MockDvService {
  get: jest.Mock;
  /**
   * `create(spec, skipFetchFields)` — builds an (unsaved) data view from the
   * spec. The production bootstrap uses `create` + `createSavedObject`
   * instead of `createAndSave` specifically to avoid `createAndSave`'s
   * unconditional `setDefault` side effect (which would hijack the space's
   * default data view). The default implementation echoes the spec back as
   * the "data view" so tests can assert on the spec passed to `create` and
   * so the object handed to `createSavedObject` carries the same `id`.
   */
  create: jest.Mock;
  createSavedObject: jest.Mock;
  /**
   * Present so tests can assert the bootstrap never calls it. `createAndSave`
   * would call `setDefault` internally; the production code deliberately does
   * not use it.
   */
  createAndSave: jest.Mock;
  /**
   * Present so tests can assert the bootstrap never sets the default data
   * view. Nothing in the analytics-v2 bootstrap should touch it.
   */
  setDefault: jest.Mock;
  updateSavedObject: jest.Mock;
}

export const makeMockDvService = (): MockDvService => {
  const service: MockDvService = {
    get: jest.fn(),
    create: jest.fn(),
    createSavedObject: jest.fn(),
    createAndSave: jest.fn(),
    setDefault: jest.fn(),
    updateSavedObject: jest.fn(),
  };
  // Echo the spec back as the created data view so `createSavedObject`
  // receives an object with the same `id`/`runtimeFieldMap` and tests can
  // read the spec off `create.mock.calls`.
  service.create.mockImplementation((spec: DataViewSpec) => Promise.resolve(spec));
  return service;
};

/**
 * Wrap a mock data views service into the plugin-start contract
 * shape the analytics-v2 service consumes. The cast to
 * `DataViewsServerPluginStart` is safe because every test only
 * pulls `dataViewsServiceFactory`.
 */
export const makeDataViewsPluginStart = (dvService: MockDvService): DataViewsServerPluginStart =>
  ({
    dataViewsServiceFactory: jest.fn().mockResolvedValue(dvService),
  }) as unknown as DataViewsServerPluginStart;

/**
 * Mock data view that round-trips its runtime field map through
 * `toSpec()` and `replaceAllRuntimeFields()` — the two surfaces the
 * diff branch in `ensureOrRefreshForSpace` touches.
 *
 * `__runtimeFieldMap` is the mutable backing store; tests can read
 * or overwrite it directly to seed equality / drift fixtures.
 */
export interface MockDataView {
  id: string;
  toSpec: jest.Mock<DataViewSpec, []>;
  replaceAllRuntimeFields: jest.Mock<void, [Record<string, unknown>]>;
  __runtimeFieldMap: Record<string, RuntimeFieldSpec>;
}

export const makeDataViewWithRuntime = (
  id: string,
  runtimeFieldMap: Record<string, RuntimeFieldSpec>
): MockDataView => {
  const dv: MockDataView = {
    id,
    __runtimeFieldMap: { ...runtimeFieldMap },
    toSpec: jest.fn(),
    replaceAllRuntimeFields: jest.fn(),
  };
  // `toSpec` returns a fresh shallow copy so the diff in the service
  // uses the recorded state, not whatever happens after a later
  // `replaceAllRuntimeFields` call.
  dv.toSpec.mockImplementation(
    () =>
      ({
        id,
        title: '.cases,.cases-activity,.cases-attachments',
        runtimeFieldMap: { ...dv.__runtimeFieldMap },
      }) as DataViewSpec
  );
  // Mirror the real method's behavior so any test that later calls
  // `toSpec` sees the updated map.
  dv.replaceAllRuntimeFields.mockImplementation((newMap) => {
    dv.__runtimeFieldMap = newMap as Record<string, RuntimeFieldSpec>;
  });
  return dv;
};

/** Cast helper for places that take a `DataView`-typed parameter. */
export const asDataView = (dv: MockDataView): DataView => dv as unknown as DataView;

/** Convenience for the SO client type used everywhere in this suite. */
export type SoClient = SavedObjectsClientContract;
