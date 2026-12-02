/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import { savedObjectsServiceMock } from '@kbn/core-saved-objects-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { createCoreSetupMock } from '@kbn/core-lifecycle-browser-mocks/src/core_setup.mock';
import type {
  AnalyticsServiceSetup,
  CoreSetup,
  ElasticsearchClient,
  KibanaRequest,
} from '@kbn/core/server';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import type { IFieldsMetadataClient } from '@kbn/fields-metadata-plugin/server/services/fields_metadata/types';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { AutomaticImportTelemetryEventType } from '../../common';
import { AutomaticImportService } from './automatic_import_service';
import type { AutomaticImportPluginStartDependencies } from '../types';
import { IntegrationAlreadyExistsError, InvalidFieldTypeChangeError } from '../errors';
import { validateFieldMappings } from './build_integration/validate_fields';

jest.mock('./samples_index/index_service', () => ({
  AutomaticImportSamplesIndexService: jest.fn().mockImplementation(() => ({
    initialize: jest.fn(),
    getSamplesForDataStream: jest.fn(),
  })),
}));

jest.mock('./build_integration/validate_fields', () => ({
  validateFieldMappings: jest.fn().mockResolvedValue({ valid: true, errors: [] }),
}));

type Doc = Record<string, unknown>;
type Processor = Record<string, Record<string, unknown>>;

const USER_PROCESSOR = { json: { field: 'message', target_field: 'parsed' } };
const VERSION = 'WzEsMV0=';
/** A harmless pipeline change, so a save isn't skipped as resubmitting what's stored. */
const EDITED_PROCESSORS = [USER_PROCESSOR, { set: { field: 'extra', value: 'x' } }];

const generatedConvert = (field: string, type: string, extras: Record<string, unknown> = {}) => ({
  convert: {
    description: `Converts ${field} to match its ${
      type === 'string' ? 'keyword' : type
    } field type.`,
    ...extras,
    tag: `automatic_import_field_type:${field}`,
    field,
    type,
    ignore_missing: true,
  },
});

/** Applies the convert processors the way Elasticsearch would, for top-level fields only. */
const runConvert = (source: Doc, config: Record<string, unknown>): string | undefined => {
  const field = String(config.field);
  const value = source[field];
  if (value === undefined || config.if === 'false') return undefined;
  const failure = `Processor 'convert' with tag '${config.tag}' in pipeline '_simulate_pipeline' failed with message 'unable to convert [${value}]'`;

  if (config.type === 'long' || config.type === 'integer') {
    if (!/^-?\d+$/.test(String(value))) return failure;
    source[field] = Number(value);
  } else if (config.type === 'double' || config.type === 'float') {
    if (Number.isNaN(Number(value))) return failure;
    source[field] = Number(value);
  } else if (config.type === 'string') {
    source[field] = String(value);
  }
  return undefined;
};

describe('AutomaticImportService data stream edits', () => {
  let service: AutomaticImportService;
  let savedObjectService: Record<string, jest.Mock>;
  let samplesIndexService: { getSamplesForDataStream: jest.Mock };
  let esClient: { ingest: { simulate: jest.Mock } };
  let dataStreamAttributes: Record<string, unknown>;
  let integrationAttributes: Record<string, unknown>;
  let parsedSamples: Doc[];
  let reportEvent: jest.Mock;
  /** How the simulated pipeline's `on_failure` records a failed convert. */
  let onFailure: 'standard' | 'tagless' | 'marker' | 'none';

  const fieldsMetadataClient = {
    find: jest.fn().mockResolvedValue({ toPlain: () => ({}) }),
  } as unknown as IFieldsMetadataClient;

  /** Reports each processor until the first one that fails, like a verbose simulate. */
  const fakeVerboseResults = (processors: Processor[], source: Doc) => {
    const results = [];
    for (const processor of processors) {
      const [[processorType, config]] = Object.entries(processor);
      const failed = Boolean(
        processor.fail || (processor.convert && runConvert(source, processor.convert))
      );
      results.push({
        processor_type: processorType,
        status: failed ? 'error' : 'success',
        tag: config.tag,
        ...(failed ? { error: {} } : {}),
      });
      if (failed) break;
    }
    return results;
  };

  /** Picks the parsed sample for a simulated sample message such as `s2`. */
  const getParsedSample = (doc: { _source: Doc }, index: number): Doc => {
    const match = /^s(\d+)$/.exec(String(doc._source.message));
    const sampleIndex = match ? Number(match[1]) - 1 : index;
    return { ...parsedSamples[sampleIndex % parsedSamples.length] };
  };

  const fakeSimulate = ({
    pipeline,
    docs,
    verbose,
  }: {
    pipeline: { processors: Processor[] };
    docs: Array<{ _source: Doc }>;
    verbose?: boolean;
  }) => ({
    docs: docs.map((doc, index) => {
      const source = getParsedSample(doc, index);
      if (verbose) return { processor_results: fakeVerboseResults(pipeline.processors, source) };
      for (const processor of pipeline.processors) {
        if (processor.set) source[String(processor.set.field)] = processor.set.value;
        if (processor.fail) {
          return { error: { type: 'fail_processor_exception', reason: 'Failed on purpose' } };
        }
        const failure = processor.convert ? runConvert(source, processor.convert) : undefined;
        if (failure && onFailure === 'none') {
          return { error: { type: 'illegal_argument_exception', reason: 'unable to convert' } };
        }
        if (failure && onFailure === 'marker') {
          return { doc: { _source: { ...source, event: { kind: 'pipeline_error' } } } };
        }
        if (failure) {
          const message = onFailure === 'tagless' ? 'Processor convert failed' : failure;
          return { doc: { _source: { ...source, error: { message: [message] } } } };
        }
      }
      return { doc: { _source: source } };
    }),
  });

  const applyEdits = ({
    processors = [USER_PROCESSOR],
    changes = [],
    dryRun = false,
    acknowledgeBreakingChanges = false,
    ingestPipeline,
    sessionId,
    version = VERSION,
    abortSignal,
  }: {
    processors?: Array<Record<string, unknown>>;
    changes?: Array<{ name: string; type: string }>;
    dryRun?: boolean;
    acknowledgeBreakingChanges?: boolean;
    ingestPipeline?: string;
    sessionId?: string;
    version?: string;
    abortSignal?: AbortSignal;
  } = {}) =>
    service.applyDataStreamEdits({
      integrationId: 'int_1',
      dataStreamId: 'ds_1',
      ingestPipeline: ingestPipeline ?? { processors },
      changes,
      version,
      dryRun,
      acknowledgeBreakingChanges,
      sessionId,
      abortSignal,
      esClient: esClient as unknown as ElasticsearchClient,
      fieldsMetadataClient,
    });

  const getReportedEdits = () => {
    expect(reportEvent).toHaveBeenCalledTimes(1);
    const [[eventType, payload]] = reportEvent.mock.calls;
    expect(eventType).toBe(AutomaticImportTelemetryEventType.DataStreamEditsSubmitted);
    return payload;
  };

  const getSaved = () => {
    const [[saved]] = savedObjectService.updateDataStreamSavedObjectAttributes.mock.calls;
    return saved;
  };

  beforeEach(() => {
    reportEvent = jest.fn();
    onFailure = 'standard';
    service = new AutomaticImportService(
      loggerMock.create(),
      savedObjectsServiceMock.createSetupContract(),
      { registerTaskDefinitions: jest.fn() } as unknown as TaskManagerSetupContract,
      createCoreSetupMock() as unknown as CoreSetup<AutomaticImportPluginStartDependencies>,
      { reportEvent, registerEventType: jest.fn() } as unknown as AnalyticsServiceSetup
    );

    parsedSamples = [
      { port: '443', code: 200, when: '2024-01-01T00:00:00Z', label: 'a', bytes: '10' },
      { port: 'abc', code: 300, when: '2024-01-02', label: 'b', bytes: '20' },
    ];
    dataStreamAttributes = {
      data_stream_id: 'ds_1',
      job_info: { status: 'completed' },
      metadata: {},
      field_type_overrides: [],
      result: {
        ingest_pipeline: { processors: [USER_PROCESSOR] },
        field_mapping: [],
        pipeline_docs: [],
      },
    };
    integrationAttributes = { integration_id: 'int_1', status: 'completed', metadata: {} };

    savedObjectService = {
      getDataStream: jest.fn().mockImplementation(async () => ({
        attributes: dataStreamAttributes,
        version: VERSION,
      })),
      getIntegration: jest.fn().mockImplementation(async () => integrationAttributes),
      getIntegrationSavedObject: jest.fn().mockImplementation(async () => ({
        attributes: integrationAttributes,
        version: 'integration-version',
      })),
      getAllDataStreams: jest.fn().mockImplementation(async () => [dataStreamAttributes]),
      updateDataStreamSavedObjectAttributes: jest.fn().mockResolvedValue(undefined),
      updateIntegration: jest.fn().mockResolvedValue(undefined),
      updateIntegrationAttributes: jest
        .fn()
        .mockImplementation(
          async (
            _integrationId: string,
            update: (current: Record<string, unknown>) => Record<string, unknown> | undefined
          ) => {
            const updated = update(integrationAttributes);
            if (updated) integrationAttributes = updated;
          }
        ),
      resetDataStreamForReanalysis: jest.fn().mockResolvedValue(undefined),
    };
    samplesIndexService = {
      getSamplesForDataStream: jest.fn().mockResolvedValue(['s1', 's2']),
    };
    esClient = { ingest: { simulate: jest.fn().mockImplementation(fakeSimulate) } };
    jest.mocked(validateFieldMappings).mockResolvedValue({ valid: true, errors: [] });

    const internals = service as unknown as {
      savedObjectService: unknown;
      samplesIndexService: unknown;
    };
    internals.savedObjectService = savedObjectService;
    internals.samplesIndexService = samplesIndexService;
  });

  describe('approved data streams', () => {
    const approve = (approvedFieldTypes?: Array<{ name: string; type: string }>) => {
      integrationAttributes.metadata = { last_approved_data_stream_ids: ['ds_1'] };
      if (approvedFieldTypes) dataStreamAttributes.approved_field_types = approvedFieldTypes;
    };

    it('reports whether the data stream is approved with its results', async () => {
      expect(await service.getDataStreamResults('int_1', 'ds_1')).toEqual(
        expect.objectContaining({ data_stream_approved: false, approved_field_types: [] })
      );

      approve([{ name: 'bytes', type: 'keyword' }]);

      expect(await service.getDataStreamResults('int_1', 'ds_1')).toEqual(
        expect.objectContaining({
          data_stream_approved: true,
          approved_field_types: [{ name: 'bytes', type: 'keyword' }],
        })
      );
    });

    it('treats every data stream of an integration approved before the ids were stored as approved', async () => {
      integrationAttributes = { integration_id: 'int_1', status: 'approved', metadata: {} };

      expect(await service.getDataStreamResults('int_1', 'ds_1')).toEqual(
        expect.objectContaining({ data_stream_approved: true })
      );
    });

    it('checks approval without listing every data stream', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: { last_approved_data_stream_ids: ['ds_1'] },
      };
      await service.getDataStreamResults('int_1', 'ds_1');

      integrationAttributes = { integration_id: 'int_1', status: 'approved', metadata: {} };
      await service.getDataStreamResults('int_1', 'ds_1');

      expect(savedObjectService.getAllDataStreams).not.toHaveBeenCalled();
    });

    it('treats no data stream as approved once such an integration is sent back', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'completed',
        metadata: {},
        changelog: [{ version: '1.1.0', changes: [] }],
      };

      expect(await service.getDataStreamResults('int_1', 'ds_1')).toEqual(
        expect.objectContaining({ data_stream_approved: false })
      );
    });

    it('stores the approved data stream ids when a saved edit sends such an integration back', async () => {
      integrationAttributes = { integration_id: 'int_1', status: 'approved', metadata: {} };

      const result = await applyEdits({
        processors: [USER_PROCESSOR, { set: { field: 'extra', value: 'x' } }],
      });

      expect(result.status).toBe('saved');
      expect(integrationAttributes).toEqual(
        expect.objectContaining({
          status: 'completed',
          metadata: expect.objectContaining({ last_approved_data_stream_ids: ['ds_1'] }),
        })
      );
    });

    it('keeps the stored approved types when saving a data stream that is not approved', async () => {
      dataStreamAttributes.approved_field_types = [{ name: 'bytes', type: 'keyword' }];

      const result = await applyEdits({ changes: [{ name: 'code', type: 'keyword' }] });

      expect(result.status).toBe('saved');
      expect(getSaved().approvedFieldTypes).toEqual([{ name: 'bytes', type: 'keyword' }]);
    });

    it('rejects field type changes, including for fields added since approval', async () => {
      approve([{ name: 'code', type: 'long' }]);

      await expect(
        applyEdits({ changes: [{ name: 'bytes', type: 'long' }] })
      ).rejects.toBeInstanceOf(InvalidFieldTypeChangeError);
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    });

    it('accepts field type changes for data streams added since the last approval', async () => {
      integrationAttributes.metadata = { last_approved_data_stream_ids: ['ds_other'] };

      const result = await applyEdits({ changes: [{ name: 'bytes', type: 'long' }] });

      expect(result).toEqual(
        expect.objectContaining({ status: 'saved', data_stream_approved: false })
      );
      expect(getSaved().fieldTypeOverrides).toEqual([
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ]);
    });

    it('falls back to the current field types for data streams approved before they were stored', async () => {
      approve();
      (dataStreamAttributes.result as Doc).field_mapping = [
        { name: 'label', type: 'long', is_ecs: false },
      ];

      expect(await applyEdits()).toEqual({
        status: 'failure',
        field_errors: [
          {
            name: 'label',
            issue: 'not_numeric',
            failing_documents: 2,
            total_documents: 2,
            approved_type: 'long',
          },
        ],
      });
    });

    it('rejects deleting the generated processor of an approved field', async () => {
      approve([{ name: 'bytes', type: 'long' }]);
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ];

      expect(await applyEdits({ processors: [USER_PROCESSOR] })).toEqual({
        status: 'failure',
        field_errors: [{ name: 'bytes', issue: 'approved_field_locked', approved_type: 'long' }],
      });
    });

    it('rejects hand-added generated processors, including for fields added since approval', async () => {
      approve([{ name: 'code', type: 'long' }]);

      expect(
        await applyEdits({
          processors: [
            USER_PROCESSOR,
            generatedConvert('bytes', 'long'),
            generatedConvert('code', 'string'),
          ],
        })
      ).toEqual({
        status: 'failure',
        field_errors: [{ name: 'bytes', issue: 'unsupported_generated_processor' }],
      });
      expect(
        await applyEdits({ processors: [USER_PROCESSOR, generatedConvert('code', 'string')] })
      ).toEqual({
        status: 'failure',
        field_errors: [{ name: 'code', issue: 'approved_field_locked', approved_type: 'long' }],
      });
    });

    it('keeps approved types when the pipeline infers a different type', async () => {
      approve([{ name: 'code', type: 'keyword' }]);

      const result = await applyEdits({ processors: EDITED_PROCESSORS });

      expect(result.status).toBe('saved');
      expect(getSaved().fieldMapping).toEqual(
        expect.arrayContaining([{ name: 'code', type: 'keyword', is_ecs: false }])
      );
      expect(getSaved().ingestPipeline.processors).toEqual(EDITED_PROCESSORS);
      expect(getSaved().fieldTypeOverrides).toEqual([]);
    });

    it('reports values that can no longer be stored as the approved type', async () => {
      approve([{ name: 'label', type: 'long' }]);

      expect(await applyEdits()).toEqual({
        status: 'failure',
        field_errors: [
          {
            name: 'label',
            issue: 'not_numeric',
            failing_documents: 2,
            total_documents: 2,
            approved_type: 'long',
          },
        ],
      });
    });

    it('reports approved fields that became objects', async () => {
      approve([{ name: 'label', type: 'keyword' }]);
      parsedSamples = parsedSamples.map((sample) => ({ ...sample, label: { text: 'a' } }));

      expect(await applyEdits()).toEqual({
        status: 'failure',
        field_errors: [{ name: 'label', issue: 'approved_field_locked', approved_type: 'keyword' }],
      });
    });

    it('saves pipeline edits and resets approval', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: {
          title: 'Integration',
          version: '1.0.0',
          last_approved_data_stream_ids: ['ds_1'],
        },
      };
      dataStreamAttributes.approved_field_types = [{ name: 'code', type: 'long' }];
      const renamed = { rename: { field: 'label', target_field: 'name' } };

      const result = await applyEdits({ processors: [USER_PROCESSOR, renamed] });

      expect(result).toEqual(
        expect.objectContaining({
          status: 'saved',
          approved_field_types: [{ name: 'code', type: 'long' }],
          removed_approved_fields: [],
        })
      );
      expect(getSaved().ingestPipeline.processors).toEqual([USER_PROCESSOR, renamed]);
      expect(getSaved().approvedFieldTypes).toEqual([{ name: 'code', type: 'long' }]);
      expect(integrationAttributes).toEqual(
        expect.objectContaining({
          status: 'completed',
          metadata: expect.objectContaining({ version: '1.1.0' }),
        })
      );
    });

    describe('when the pipeline stops producing approved fields', () => {
      beforeEach(() => {
        approve([
          { name: 'label', type: 'keyword' },
          { name: 'event.severity', type: 'long' },
          { name: 'code', type: 'long' },
        ]);
        (dataStreamAttributes.result as Doc).field_mapping = [
          { name: 'label', type: 'keyword', is_ecs: false },
          { name: 'event.severity', type: 'long', is_ecs: true },
          { name: 'code', type: 'long', is_ecs: false },
        ];
        parsedSamples = parsedSamples.map(({ label: _label, ...sample }) => sample);
      });

      it('lists the removed custom and ECS fields in the preview', async () => {
        expect(await applyEdits({ dryRun: true })).toEqual(
          expect.objectContaining({
            status: 'preview',
            removed_approved_fields: ['label', 'event.severity'],
          })
        );
      });

      it('fails a save that is not acknowledged and writes nothing', async () => {
        expect(await applyEdits({ processors: EDITED_PROCESSORS })).toEqual({
          status: 'failure',
          field_errors: [],
          removed_approved_fields: ['label', 'event.severity'],
        });
        expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
        expect(getReportedEdits()).toEqual(
          expect.objectContaining({
            outcome: 'breaking_changes_unacknowledged',
            dataStreamApproved: true,
            removedApprovedFieldCount: 2,
            breakingChangesAcknowledged: false,
          })
        );
      });

      it('saves an acknowledged save and keeps the removed fields pinned', async () => {
        const result = await applyEdits({
          processors: EDITED_PROCESSORS,
          acknowledgeBreakingChanges: true,
        });

        expect(result).toEqual(
          expect.objectContaining({
            status: 'saved',
            removed_approved_fields: ['label', 'event.severity'],
          })
        );
        expect(getSaved().approvedFieldTypes).toEqual([
          { name: 'label', type: 'keyword' },
          { name: 'event.severity', type: 'long' },
          { name: 'code', type: 'long' },
        ]);
      });

      it('still rejects approved type changes when acknowledged', async () => {
        parsedSamples = parsedSamples.map((sample) => ({ ...sample, code: 'not a number' }));

        expect(await applyEdits({ acknowledgeBreakingChanges: true })).toEqual(
          expect.objectContaining({
            status: 'failure',
            field_errors: [expect.objectContaining({ name: 'code', approved_type: 'long' })],
          })
        );
      });

      it('warns once: fields already missing from the saved mapping are not listed again', async () => {
        (dataStreamAttributes.result as Doc).field_mapping = [
          { name: 'code', type: 'long', is_ecs: false },
        ];

        expect(await applyEdits()).toEqual(
          expect.objectContaining({ status: 'saved', removed_approved_fields: [] })
        );
      });
    });

    it('merges the current field types into the snapshot on approval', async () => {
      dataStreamAttributes.approved_field_types = [{ name: 'gone', type: 'long' }];
      (dataStreamAttributes.result as Doc).field_mapping = [
        { name: 'bytes', type: 'keyword', is_ecs: false },
        { name: '@timestamp', type: 'date', is_ecs: true },
        { name: 'parsed', type: 'group', is_ecs: false },
      ];
      savedObjectService.updateDataStreamApprovedFieldTypes = jest.fn();

      await service.approveIntegration({
        integrationId: 'int_1',
        authenticatedUser: { username: 'user' },
        version: '1.0.0',
        categories: [],
      } as unknown as Parameters<AutomaticImportService['approveIntegration']>[0]);

      expect(savedObjectService.updateDataStreamApprovedFieldTypes).toHaveBeenCalledWith(
        'ds_1',
        'int_1',
        [
          { name: 'gone', type: 'long' },
          { name: 'bytes', type: 'keyword' },
          { name: '@timestamp', type: 'date' },
        ],
        VERSION
      );
    });

    it('removes the data stream from the approved package when it is reanalyzed', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: {
          title: 'Integration',
          version: '1.0.0',
          last_approved_data_stream_ids: ['ds_1', 'ds_2'],
        },
      };
      dataStreamAttributes = { ...dataStreamAttributes, title: 'Data stream' };
      (service as unknown as { taskManagerService: unknown }).taskManagerService = {
        removeDataStreamCreationTask: jest.fn().mockResolvedValue(undefined),
        scheduleDataStreamCreationTask: jest.fn().mockResolvedValue({ taskId: 'task_1' }),
      };
      const reanalyze = (dataStreamId: string) =>
        service.reanalyzeDataStream(
          { integrationId: 'int_1', dataStreamId, connectorId: 'connector' },
          {} as KibanaRequest
        );

      await Promise.all([reanalyze('ds_1'), reanalyze('ds_2')]);

      expect(integrationAttributes).toEqual(
        expect.objectContaining({
          status: 'completed',
          metadata: expect.objectContaining({
            version: '1.1.0',
            last_approved_data_stream_ids: [],
          }),
        })
      );
    });
  });

  describe('field type edits', () => {
    it('rejects edits for ECS fields', async () => {
      parsedSamples = parsedSamples.map((sample) => ({ ...sample, '@timestamp': '2024-01-01' }));
      (fieldsMetadataClient.find as jest.Mock).mockResolvedValueOnce({
        toPlain: () => ({ '@timestamp': { type: 'date' } }),
      });

      await expect(
        applyEdits({ changes: [{ name: '@timestamp', type: 'keyword' }] })
      ).rejects.toBeInstanceOf(InvalidFieldTypeChangeError);
    });

    it('removes a generated convert once the pipeline produces its type by itself', async () => {
      // The values no longer fit the original long, so the pipeline's output is keyword already.
      parsedSamples[1].bytes = 'abc';
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'keyword', original_type: 'long' },
      ];
      dataStreamAttributes.result = {
        ingest_pipeline: { processors: [USER_PROCESSOR, generatedConvert('bytes', 'string')] },
        field_mapping: [{ name: 'bytes', type: 'keyword', is_ecs: false }],
        pipeline_docs: [],
      };

      const result = await applyEdits({
        processors: [
          USER_PROCESSOR,
          generatedConvert('bytes', 'string'),
          { set: { field: 'extra', value: 'x' } },
        ],
      });

      expect(result.status).toBe('saved');
      expect(getSaved().fieldTypeOverrides).toEqual([]);
      expect(getSaved().ingestPipeline.processors).not.toContainEqual(
        generatedConvert('bytes', 'string')
      );
      // The field's type didn't change, so this isn't reported as a type change.
      expect(getReportedEdits()).toEqual(
        expect.objectContaining({ fieldTypeChangeCount: 0, typeChanges: [] })
      );
    });

    it("does not report deleting a redundant edit's convert as a type change", async () => {
      parsedSamples[1].bytes = 'abc';
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'keyword', original_type: 'long' },
      ];
      dataStreamAttributes.result = {
        ingest_pipeline: { processors: [USER_PROCESSOR, generatedConvert('bytes', 'string')] },
        field_mapping: [{ name: 'bytes', type: 'keyword', is_ecs: false }],
        pipeline_docs: [],
      };

      const result = await applyEdits({ processors: [USER_PROCESSOR] });

      expect(result.status).toBe('saved');
      expect(getReportedEdits()).toEqual(
        expect.objectContaining({ fieldTypeChangeCount: 0, typeChanges: [] })
      );
    });

    it('still reads a retyped convert when the pipeline produces the old type by itself', async () => {
      parsedSamples[1].bytes = 'abc';
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'keyword', original_type: 'long' },
      ];
      dataStreamAttributes.result = {
        ingest_pipeline: { processors: [USER_PROCESSOR, generatedConvert('bytes', 'string')] },
        field_mapping: [{ name: 'bytes', type: 'keyword', is_ecs: false }],
        pipeline_docs: [],
      };

      const result = await applyEdits({
        processors: [USER_PROCESSOR, generatedConvert('bytes', 'boolean')],
      });

      expect(result).toEqual(
        expect.objectContaining({
          status: 'failure',
          field_errors: [expect.objectContaining({ name: 'bytes' })],
        })
      );
    });

    it('reports changes for fields the pipeline no longer produces as dropped', async () => {
      const result = await applyEdits({ changes: [{ name: 'missing', type: 'long' }] });

      expect(result).toEqual(
        expect.objectContaining({ status: 'saved', dropped_field_types: ['missing'] })
      );
      // Nothing else changed, so nothing is written.
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    });

    it('needs no processor or second simulate for date edits with parseable values', async () => {
      const result = await applyEdits({ changes: [{ name: 'when', type: 'date' }] });

      expect(result.status).toBe('saved');
      expect(esClient.ingest.simulate).toHaveBeenCalledTimes(1);
      expect(getSaved().ingestPipeline.processors).toEqual([USER_PROCESSOR]);
      expect(getSaved().fieldTypeOverrides).toEqual([
        { name: 'when', type: 'date', original_type: 'keyword' },
      ]);
    });

    it('reports certain failures from the shared rules', async () => {
      parsedSamples[1].when = 'March 5';

      expect(await applyEdits({ changes: [{ name: 'code', type: 'byte' }] })).toEqual({
        status: 'failure',
        field_errors: [
          { name: 'code', issue: 'out_of_range', failing_documents: 2, total_documents: 2 },
        ],
      });
      expect(await applyEdits({ changes: [{ name: 'when', type: 'date' }] })).toEqual({
        status: 'failure',
        field_errors: [
          { name: 'when', issue: 'not_date', failing_documents: 1, total_documents: 2 },
        ],
      });
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    });

    it('appends a convert processor and saves the converted docs, mappings, and edits', async () => {
      const result = await applyEdits({
        processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')],
        changes: [{ name: 'bytes', type: 'long' }],
      });

      expect(result.status).toBe('saved');
      const saved = getSaved();
      expect(saved.ingestPipeline.processors).toEqual([
        USER_PROCESSOR,
        generatedConvert('bytes', 'long'),
      ]);
      expect(saved.pipelineDocs[0]).toEqual(expect.objectContaining({ bytes: 10 }));
      expect(saved.fieldMapping).toEqual(
        expect.arrayContaining([{ name: 'bytes', type: 'long', is_ecs: false }])
      );
      expect(saved.fieldTypeOverrides).toEqual([
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ]);
    });

    it('converts numbers to string for keyword edits', async () => {
      await applyEdits({ changes: [{ name: 'code', type: 'keyword' }] });

      const saved = getSaved();
      expect(saved.ingestPipeline.processors).toEqual([
        USER_PROCESSOR,
        generatedConvert('code', 'string'),
      ]);
      expect(saved.pipelineDocs[0]).toEqual(expect.objectContaining({ code: '200' }));
    });

    it('removes the edit and its processor when a field goes back to its original type', async () => {
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ];

      await applyEdits({
        processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')],
        changes: [{ name: 'bytes', type: 'keyword' }],
      });

      expect(getSaved().fieldTypeOverrides).toEqual([]);
      expect(getSaved().ingestPipeline.processors).toEqual([USER_PROCESSOR]);
    });

    it('drops stored edits for fields the pipeline no longer produces', async () => {
      dataStreamAttributes.field_type_overrides = [
        { name: 'gone', type: 'long', original_type: 'keyword' },
      ];

      const result = await applyEdits({
        processors: [USER_PROCESSOR, generatedConvert('gone', 'long')],
      });

      expect(result).toEqual(expect.objectContaining({ dropped_field_types: ['gone'] }));
      expect(getSaved().fieldTypeOverrides).toEqual([]);
      expect(getSaved().ingestPipeline.processors).toEqual([USER_PROCESSOR]);
    });

    it('validates all samples but persists only 100 preview documents', async () => {
      const samples = Array.from({ length: 150 }, (_, index) => `sample-${index}`);
      samplesIndexService.getSamplesForDataStream.mockResolvedValue(samples);

      await applyEdits({ changes: [{ name: 'code', type: 'keyword' }] });

      expect(esClient.ingest.simulate.mock.calls[0][0].docs).toHaveLength(150);
      expect(getSaved().pipelineDocs).toHaveLength(100);
    });
  });

  describe('pipeline edits', () => {
    beforeEach(() => {
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ];
      (dataStreamAttributes.result as Doc).ingest_pipeline = {
        processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')],
      };
    });

    it('keeps stored edits and generated processors when user processors change', async () => {
      const renamed = { rename: { field: 'label', target_field: 'name' } };

      await applyEdits({
        processors: [USER_PROCESSOR, renamed, generatedConvert('bytes', 'long')],
      });

      expect(getSaved().fieldTypeOverrides).toEqual([
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ]);
      expect(getSaved().ingestPipeline.processors).toEqual([
        USER_PROCESSOR,
        renamed,
        generatedConvert('bytes', 'long'),
      ]);
    });

    it('reverts the field type when its generated processor is deleted', async () => {
      await applyEdits({ processors: [USER_PROCESSOR] });

      expect(getSaved().fieldTypeOverrides).toEqual([]);
      expect(getSaved().ingestPipeline.processors).toEqual([USER_PROCESSOR]);
    });

    it('changes the field type when the generated convert type is edited', async () => {
      await applyEdits({ processors: [USER_PROCESSOR, generatedConvert('bytes', 'double')] });

      expect(getSaved().fieldTypeOverrides).toEqual([
        { name: 'bytes', type: 'double', original_type: 'keyword' },
      ]);
    });

    it('lets explicit changes win over a stale generated processor', async () => {
      await applyEdits({
        processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')],
        changes: [{ name: 'bytes', type: 'double' }],
      });

      expect(getSaved().fieldTypeOverrides).toEqual([
        { name: 'bytes', type: 'double', original_type: 'keyword' },
      ]);
      expect(getSaved().ingestPipeline.processors).toEqual([
        USER_PROCESSOR,
        generatedConvert('bytes', 'double'),
      ]);
    });

    it('keeps user settings on generated processors and moves them to the end', async () => {
      const processor = generatedConvert('bytes', 'long', { if: 'ctx.bytes != null' });
      const renamed = { rename: { field: 'label', target_field: 'name' } };

      await applyEdits({ processors: [processor, USER_PROCESSOR, renamed] });

      expect(getSaved().ingestPipeline.processors).toEqual([USER_PROCESSOR, renamed, processor]);
    });

    it('rejects duplicate generated processors and unsupported convert types', async () => {
      expect(
        await applyEdits({
          processors: [
            USER_PROCESSOR,
            generatedConvert('bytes', 'long'),
            generatedConvert('bytes', 'long'),
          ],
        })
      ).toEqual({
        status: 'failure',
        field_errors: [{ name: 'bytes', issue: 'duplicate_generated_processor' }],
      });
      expect(
        await applyEdits({ processors: [USER_PROCESSOR, generatedConvert('bytes', 'auto')] })
      ).toEqual({
        status: 'failure',
        field_errors: [{ name: 'bytes', issue: 'invalid_convert_type' }],
      });
    });

    it('reports samples the generated convert fails on', async () => {
      // Passes the client rules, but the simulated convert rejects it.
      parsedSamples[1].bytes = '+7';

      expect(
        await applyEdits({ processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')] })
      ).toEqual({
        status: 'failure',
        field_errors: [
          { name: 'bytes', issue: 'convert_failed', failing_documents: 1, total_documents: 2 },
        ],
      });
    });

    it('looks up the failing processor for at most 20 samples and blames the rest by value', async () => {
      parsedSamples = parsedSamples.map((sample) => ({ ...sample, bytes: '+7' }));
      samplesIndexService.getSamplesForDataStream.mockResolvedValue(
        Array.from({ length: 25 }, (_, index) => `s${index + 1}`)
      );

      const result = await applyEdits({
        processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')],
      });

      const verboseCalls = esClient.ingest.simulate.mock.calls.filter(
        ([request]) => request.verbose
      );
      expect(verboseCalls).toHaveLength(1);
      expect(verboseCalls[0][0].docs).toHaveLength(20);
      expect(result).toEqual({
        status: 'failure',
        field_errors: [
          { name: 'bytes', issue: 'convert_failed', failing_documents: 25, total_documents: 25 },
        ],
      });
    });

    it.each(['tagless', 'marker', 'none'] as const)(
      'reports samples the generated convert fails on when on_failure is %s',
      async (mode) => {
        onFailure = mode;
        parsedSamples[1].bytes = '+7';

        expect(
          await applyEdits({ processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')] })
        ).toEqual({
          status: 'failure',
          field_errors: [
            { name: 'bytes', issue: 'convert_failed', failing_documents: 1, total_documents: 2 },
          ],
        });
        expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
      }
    );

    it('blames the edited fields a newly failing sample has unconverted when no processor is found', async () => {
      onFailure = 'tagless';
      parsedSamples[0].count = '1';
      parsedSamples[1].count = '2';
      parsedSamples[1].bytes = '+7';
      esClient.ingest.simulate.mockImplementation((request) =>
        request.verbose
          ? { docs: request.docs.map(() => ({ processor_results: [] })) }
          : fakeSimulate(request)
      );

      expect(
        await applyEdits({
          processors: [
            USER_PROCESSOR,
            generatedConvert('count', 'long'),
            generatedConvert('bytes', 'long'),
          ],
        })
      ).toEqual({
        status: 'failure',
        field_errors: [
          { name: 'bytes', issue: 'convert_failed', failing_documents: 1, total_documents: 2 },
        ],
      });
    });

    it('does not blame generated processors for samples that already fail', async () => {
      const failing = { fail: { message: 'nope', tag: 'fail_on_purpose' } };
      dataStreamAttributes.result = {
        ...(dataStreamAttributes.result as Record<string, unknown>),
        ingest_pipeline: { processors: [USER_PROCESSOR, failing] },
      };

      expect(
        await applyEdits({
          processors: [USER_PROCESSOR, failing, generatedConvert('bytes', 'long')],
        })
      ).toEqual(expect.objectContaining({ status: 'saved' }));
    });

    it('reports values a generated convert left unconverted', async () => {
      const processor = generatedConvert('bytes', 'long', { if: 'false' });

      expect(await applyEdits({ processors: [USER_PROCESSOR, processor] })).toEqual({
        status: 'failure',
        field_errors: [
          { name: 'bytes', issue: 'convert_unsupported', failing_documents: 2, total_documents: 2 },
        ],
      });
    });

    it('blocks edits that make more samples fail than the saved pipeline', async () => {
      const result = await applyEdits({
        processors: [
          USER_PROCESSOR,
          { fail: { message: 'nope', tag: 'fail_on_purpose' } },
          generatedConvert('bytes', 'long'),
        ],
      });

      expect(result).toEqual({
        status: 'failure',
        field_errors: [],
        pipeline_errors: {
          failed_samples: 2,
          baseline_failed_samples: 0,
          error_groups: [
            {
              error: 'Failed on purpose',
              count: 2,
              example_sample: 's1',
              processor_tag: 'fail_on_purpose',
            },
          ],
        },
      });
      expect(esClient.ingest.simulate).toHaveBeenCalledWith(
        expect.objectContaining({ verbose: true, docs: [{ _source: { message: 's1' } }] }),
        expect.anything()
      );
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    });

    it('leaves out the processor tag when the failing processor has none', async () => {
      const result = await applyEdits({ processors: [USER_PROCESSOR, { fail: {} }] });

      expect(result).toEqual(
        expect.objectContaining({
          pipeline_errors: expect.objectContaining({
            error_groups: [{ error: 'Failed on purpose', count: 2, example_sample: 's1' }],
          }),
        })
      );
    });

    it('leaves out processor tags for very large pipelines', async () => {
      const filler = Array.from({ length: 500 }, (_unused, index) => ({
        set: { field: `filler_${index}`, value: 'x' },
      }));
      const result = await applyEdits({
        processors: [USER_PROCESSOR, ...filler, { fail: { tag: 'fail_on_purpose' } }],
      });

      expect(result).toEqual(
        expect.objectContaining({
          pipeline_errors: expect.objectContaining({
            error_groups: [{ error: 'Failed on purpose', count: 2, example_sample: 's1' }],
          }),
        })
      );
      expect(esClient.ingest.simulate).not.toHaveBeenCalledWith(
        expect.objectContaining({ verbose: true })
      );
    });

    it('reads a hand-added generated processor as a type change', async () => {
      await applyEdits({
        processors: [
          USER_PROCESSOR,
          generatedConvert('bytes', 'long'),
          generatedConvert('code', 'string'),
        ],
      });

      expect(getSaved().fieldTypeOverrides).toEqual([
        { name: 'bytes', type: 'long', original_type: 'keyword' },
        { name: 'code', type: 'keyword', original_type: 'long' },
      ]);
    });

    it('rejects a hand-added generated processor that has no effect', async () => {
      expect(
        await applyEdits({
          processors: [
            USER_PROCESSOR,
            generatedConvert('bytes', 'long'),
            generatedConvert('code', 'long'),
          ],
        })
      ).toEqual({
        status: 'failure',
        field_errors: [{ name: 'code', issue: 'unsupported_generated_processor' }],
      });
    });

    it('rejects non-object pipelines and oversized processor arrays', async () => {
      await expect(applyEdits({ ingestPipeline: 'null' })).rejects.toThrow(
        'expected a JSON object'
      );
      await expect(
        applyEdits({
          ingestPipeline: JSON.stringify({
            processors: Array.from({ length: 10_001 }, () => ({})),
          }),
        })
      ).rejects.toThrow('must contain at most 10000 entries');
    });
  });

  describe('dry run', () => {
    it('returns the rebuilt pipeline and preview without saving', async () => {
      const result = await applyEdits({ changes: [{ name: 'bytes', type: 'long' }], dryRun: true });

      expect(result).toEqual({
        status: 'preview',
        ingest_pipeline: { processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')] },
        results: [expect.objectContaining({ bytes: 10 }), expect.objectContaining({ bytes: 20 })],
        field_mapping: expect.arrayContaining([{ name: 'bytes', type: 'long', is_ecs: false }]),
        field_type_overrides: [{ name: 'bytes', type: 'long', original_type: 'keyword' }],
        approved_field_types: [],
        data_stream_approved: false,
        dropped_field_types: [],
        removed_approved_fields: [],
        version: VERSION,
      });
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
      expect(savedObjectService.updateIntegration).not.toHaveBeenCalled();
    });
  });

  describe('telemetry', () => {
    it('reports a saved type change without field names', async () => {
      await applyEdits({ changes: [{ name: 'bytes', type: 'long' }], sessionId: 'session-1' });

      expect(getReportedEdits()).toEqual({
        sessionId: 'session-1',
        integrationId: 'int_1',
        dataStreamId: 'ds_1',
        outcome: 'saved',
        dataStreamApproved: false,
        pipelineChanged: false,
        fieldTypeChangeCount: 1,
        typeChanges: ['keyword:long'],
        fieldTypeOverrideCount: 1,
        removedApprovedFieldCount: 0,
        breakingChangesAcknowledged: false,
        approvalReset: false,
        fieldErrorIssues: [],
      });
    });

    it('reports pipeline edits that reset approval', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: { version: '1.0.0', last_approved_data_stream_ids: ['ds_1'] },
      };
      const renamed = { rename: { field: 'label', target_field: 'name' } };

      await applyEdits({ processors: [USER_PROCESSOR, renamed] });

      expect(getReportedEdits()).toEqual(
        expect.objectContaining({
          sessionId: 'unknown',
          outcome: 'saved',
          dataStreamApproved: true,
          pipelineChanged: true,
          fieldTypeChangeCount: 0,
          approvalReset: true,
        })
      );
    });

    it('does not report previews', async () => {
      await applyEdits({ changes: [{ name: 'bytes', type: 'long' }], dryRun: true });

      expect(reportEvent).not.toHaveBeenCalled();
    });

    it('reports pipeline errors', async () => {
      await applyEdits({ processors: [USER_PROCESSOR, { fail: { tag: 'fail_on_purpose' } }] });

      expect(getReportedEdits()).toEqual(
        expect.objectContaining({ outcome: 'pipeline_errors', pipelineChanged: true })
      );
    });

    it('reports field error issue codes', async () => {
      await applyEdits({ changes: [{ name: 'port', type: 'long' }] });

      const { outcome, fieldErrorIssues } = getReportedEdits();
      expect(outcome).toBe('field_errors');
      expect(fieldErrorIssues).toHaveLength(1);
      expect(fieldErrorIssues[0]).not.toContain('port');
    });

    it('reports a version conflict and rethrows it', async () => {
      const conflict = SavedObjectsErrorHelpers.createConflictError('data-stream', 'ds_1');
      savedObjectService.updateDataStreamSavedObjectAttributes.mockRejectedValue(conflict);

      await expect(applyEdits({ changes: [{ name: 'bytes', type: 'long' }] })).rejects.toBe(
        conflict
      );
      expect(getReportedEdits()).toEqual(
        expect.objectContaining({ outcome: 'conflict', fieldTypeChangeCount: 1 })
      );
    });

    it('still saves when reporting fails', async () => {
      reportEvent.mockImplementation(() => {
        throw new Error('telemetry down');
      });

      expect(await applyEdits({ changes: [{ name: 'bytes', type: 'long' }] })).toEqual(
        expect.objectContaining({ status: 'saved' })
      );
    });
  });

  it('saves nothing and keeps approval when nothing changed', async () => {
    await applyEdits({ processors: EDITED_PROCESSORS });
    const saved = getSaved();
    dataStreamAttributes.field_type_overrides = saved.fieldTypeOverrides;
    dataStreamAttributes.result = {
      ingest_pipeline: saved.ingestPipeline,
      field_mapping: saved.fieldMapping,
      pipeline_docs: saved.pipelineDocs,
    };
    integrationAttributes = {
      integration_id: 'int_1',
      status: 'approved',
      metadata: { version: '1.0.0', last_approved_data_stream_ids: ['ds_1'] },
    };
    savedObjectService.updateDataStreamSavedObjectAttributes.mockClear();
    reportEvent.mockClear();

    const result = await applyEdits({ processors: EDITED_PROCESSORS });

    expect(result).toEqual(expect.objectContaining({ status: 'saved', version: VERSION }));
    expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    expect(savedObjectService.updateIntegration).not.toHaveBeenCalled();
    expect(getReportedEdits()).toEqual(expect.objectContaining({ outcome: 'saved' }));
  });

  it('blocks invalid generated mappings', async () => {
    jest.mocked(validateFieldMappings).mockResolvedValue({
      valid: false,
      errors: ['invalid mapping'],
    });

    await expect(applyEdits({ changes: [{ name: 'code', type: 'keyword' }] })).rejects.toThrow(
      'Invalid field mappings'
    );
    expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
  });

  describe('missing Elasticsearch privileges', () => {
    const securityException = () =>
      Object.assign(new Error('security_exception'), {
        meta: { body: { error: { type: 'security_exception' } } },
      });

    it('rethrows the error from mapping validation instead of reporting invalid mappings', async () => {
      const error = securityException();
      jest.mocked(validateFieldMappings).mockResolvedValue({
        valid: false,
        errors: ['security_exception'],
        cause: error,
      });

      await expect(applyEdits({ changes: [{ name: 'code', type: 'keyword' }] })).rejects.toBe(
        error
      );
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    });

    it('rethrows the error from pipeline simulation instead of reporting an invalid pipeline', async () => {
      const error = securityException();
      esClient.ingest.simulate.mockRejectedValue(error);

      await expect(applyEdits()).rejects.toBe(error);
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
    });
  });
  describe('stale versions', () => {
    it('rejects a preview from a version that was replaced', async () => {
      const error = await applyEdits({ dryRun: true, version: 'stale' }).catch((err) => err);

      expect(SavedObjectsErrorHelpers.isConflictError(error)).toBe(true);
      expect(reportEvent).not.toHaveBeenCalled();
    });

    it('rejects a save without changes from a version that was replaced', async () => {
      const error = await applyEdits({ version: 'stale' }).catch((err) => err);

      expect(SavedObjectsErrorHelpers.isConflictError(error)).toBe(true);
      expect(getReportedEdits()).toEqual(expect.objectContaining({ outcome: 'conflict' }));
    });
  });

  describe('telemetry for rejected saves', () => {
    it('reports an approval-lock rejection as approved, with the attempted type change', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: { last_approved_data_stream_ids: ['ds_1'] },
      };
      (dataStreamAttributes.result as Doc).field_mapping = [
        { name: 'bytes', type: 'keyword', is_ecs: false },
      ];

      await expect(applyEdits({ changes: [{ name: 'bytes', type: 'long' }] })).rejects.toThrow(
        "can't be edited after it is approved"
      );
      expect(getReportedEdits()).toEqual(
        expect.objectContaining({
          outcome: 'field_errors',
          dataStreamApproved: true,
          fieldTypeChangeCount: 1,
          typeChanges: ['keyword:long'],
        })
      );
    });

    it('reports only known field types, never request text', async () => {
      (dataStreamAttributes.result as Doc).field_mapping = [
        { name: 'port', type: 'keyword', is_ecs: false },
      ];

      await expect(
        applyEdits({ changes: [{ name: 'port', type: 'secret value from the request' }] })
      ).rejects.toBeInstanceOf(InvalidFieldTypeChangeError);
      expect(getReportedEdits()).toEqual(
        expect.objectContaining({ outcome: 'field_errors', typeChanges: ['keyword:other'] })
      );
    });

    it('reports the attempted type changes of a save rejected for its values', async () => {
      (dataStreamAttributes.result as Doc).field_mapping = [
        { name: 'port', type: 'keyword', is_ecs: false },
      ];

      const result = await applyEdits({ changes: [{ name: 'port', type: 'long' }] });

      expect(result.status).toBe('failure');
      expect(getReportedEdits()).toEqual(
        expect.objectContaining({
          outcome: 'field_errors',
          fieldTypeChangeCount: 1,
          typeChanges: ['keyword:long'],
        })
      );
    });

    it('reports an invalid pipeline once, and not for a preview', async () => {
      esClient.ingest.simulate.mockRejectedValue(
        new Error('No processor type exists with name [x]')
      );

      await expect(applyEdits({ dryRun: true })).rejects.toThrow('Invalid ingest pipeline');
      expect(reportEvent).not.toHaveBeenCalled();

      await expect(applyEdits()).rejects.toThrow('Invalid ingest pipeline');
      expect(getReportedEdits()).toEqual(expect.objectContaining({ outcome: 'pipeline_errors' }));
    });

    it('reports invalid pipeline JSON', async () => {
      await expect(applyEdits({ ingestPipeline: '{"processors": [' })).rejects.toThrow(
        'Invalid ingest pipeline JSON'
      );
      expect(getReportedEdits()).toEqual(expect.objectContaining({ outcome: 'pipeline_errors' }));
    });
  });

  describe('saving while the data stream changes', () => {
    it('returns a conflict, not "not completed", for a stale save during reanalysis', async () => {
      dataStreamAttributes.job_info = { status: 'pending' };

      const error = await applyEdits({ version: 'stale' }).catch((err) => err);

      expect(SavedObjectsErrorHelpers.isConflictError(error)).toBe(true);
    });

    it('treats an unchanged pipeline as no change, even if its regenerated mapping differs', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: { last_approved_data_stream_ids: ['ds_1'] },
      };

      const result = await applyEdits();

      expect(result.status).toBe('saved');
      expect(savedObjectService.updateDataStreamSavedObjectAttributes).not.toHaveBeenCalled();
      expect(savedObjectService.updateIntegration).not.toHaveBeenCalled();
    });
  });

  describe('approved data stream ids', () => {
    it('removes deleted data streams from the approved ids without losing concurrent removals', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'completed',
        metadata: { last_approved_data_stream_ids: ['ds_1', 'ds_2'] },
      };
      Object.assign(savedObjectService, {
        deleteDataStream: jest.fn().mockResolvedValue(undefined),
        updateDataStreamStatus: jest.fn().mockResolvedValue(undefined),
      });
      const internals = service as unknown as Record<string, unknown>;
      internals.taskManagerService = {
        removeDataStreamCreationTask: jest.fn().mockResolvedValue(undefined),
      };
      internals.samplesIndexService = {
        deleteSamplesForDataStream: jest.fn().mockResolvedValue({ deleted: 0 }),
      };

      await Promise.all([
        service.deleteDataStream('int_1', 'ds_1'),
        service.deleteDataStream('int_1', 'ds_2'),
      ]);

      expect(integrationAttributes).toEqual(
        expect.objectContaining({
          metadata: expect.objectContaining({ last_approved_data_stream_ids: [] }),
        })
      );
    });

    it('stores the approved ids when an update sends a legacy approved integration back', async () => {
      integrationAttributes = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: { title: 'Integration', version: '1.0.0' },
      };
      savedObjectService.insertIntegration = jest
        .fn()
        .mockRejectedValue(new IntegrationAlreadyExistsError('exists'));

      await service.createUpdateIntegration({
        authenticatedUser: { username: 'user' },
        integrationParams: { integrationId: 'int_1', title: 'Renamed' },
      } as unknown as Parameters<AutomaticImportService['createUpdateIntegration']>[0]);

      expect(savedObjectService.updateIntegration).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'completed',
          metadata: expect.objectContaining({ last_approved_data_stream_ids: ['ds_1'] }),
        }),
        '1.1.0'
      );
    });
  });

  describe('sending an integration back for approval', () => {
    it('applies the reset to the latest integration, not a stale read', async () => {
      const stale = {
        integration_id: 'int_1',
        status: 'approved',
        metadata: { version: '1.0.0', last_approved_data_stream_ids: ['ds_1', 'ds_2'] },
      };
      // Reanalysis of ds_2 already removed its id from the stored integration.
      integrationAttributes = {
        ...stale,
        metadata: { ...stale.metadata, last_approved_data_stream_ids: ['ds_1'] },
      };
      savedObjectService.getIntegration.mockResolvedValue(stale);

      const result = await applyEdits({ processors: EDITED_PROCESSORS });

      expect(result.status).toBe('saved');
      expect(integrationAttributes).toEqual(
        expect.objectContaining({
          status: 'completed',
          metadata: expect.objectContaining({
            version: '1.1.0',
            last_approved_data_stream_ids: ['ds_1'],
          }),
        })
      );
    });
  });

  describe('cancelled previews', () => {
    it('passes the signal to Elasticsearch and stops without reporting an invalid pipeline', async () => {
      const controller = new AbortController();
      esClient.ingest.simulate.mockImplementation(async (_request, options) => {
        controller.abort();
        expect(options?.signal).toBe(controller.signal);
        throw new Error('Request aborted');
      });

      const error = await applyEdits({ dryRun: true, abortSignal: controller.signal }).then(
        () => undefined,
        (err: Error) => err
      );

      expect(error?.message).toBe('Request aborted');
      expect(esClient.ingest.simulate).toHaveBeenCalledTimes(1);
    });
  });

  describe('pipeline regressions', () => {
    it('does not count a parsed error field as a failed sample', async () => {
      const result = await applyEdits({
        processors: [
          USER_PROCESSOR,
          { set: { field: 'error', value: { message: 'NullPointerException' } } },
        ],
      });

      expect(result.status).toBe('saved');
    });

    it('counts samples the standard on_failure handler marks as pipeline errors', async () => {
      const result = await applyEdits({
        processors: [
          USER_PROCESSOR,
          { set: { field: 'event', value: { kind: 'pipeline_error' } } },
        ],
      });

      expect(result).toEqual(expect.objectContaining({ status: 'failure' }));
    });
  });

  describe('analyzed field types', () => {
    it('keeps the analyzed type of fields the edit does not change', async () => {
      dataStreamAttributes.result = {
        ingest_pipeline: { processors: [USER_PROCESSOR] },
        field_mapping: [
          { name: 'when', type: 'date', is_ecs: false },
          { name: 'bytes', type: 'keyword', is_ecs: false },
        ],
        pipeline_docs: [],
      };

      const result = await applyEdits({ changes: [{ name: 'bytes', type: 'long' }] });

      expect(result.status).toBe('saved');
      expect(getSaved().fieldMapping).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'when', type: 'date' }),
          expect.objectContaining({ name: 'bytes', type: 'long' }),
        ])
      );
    });

    it("uses an overridden field's original type, not its edited type, as the base", async () => {
      dataStreamAttributes.field_type_overrides = [
        { name: 'bytes', type: 'long', original_type: 'keyword' },
      ];
      dataStreamAttributes.result = {
        ingest_pipeline: { processors: [USER_PROCESSOR, generatedConvert('bytes', 'long')] },
        field_mapping: [{ name: 'bytes', type: 'long', is_ecs: false }],
        pipeline_docs: [],
      };

      const result = await applyEdits({ changes: [{ name: 'bytes', type: 'keyword' }] });

      expect(result.status).toBe('saved');
      expect(getSaved().fieldTypeOverrides).toEqual([]);
      expect(getSaved().fieldMapping).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'bytes', type: 'keyword' })])
      );
    });
  });
});
