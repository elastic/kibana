/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('timers/promises');
import { errors as EsErrors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  COMPOSITE_SLO_RESOURCES_VERSION,
  COMPOSITE_SUMMARY_COMPONENT_TEMPLATE_MAPPINGS_NAME,
  COMPOSITE_SUMMARY_INDEX_NAME,
  COMPOSITE_SUMMARY_INDEX_TEMPLATE_NAME,
  HEALTH_DATA_STREAM_NAME,
  HEALTH_INDEX_TEMPLATE_NAME,
  SLI_COMPONENT_TEMPLATE_MAPPINGS_NAME,
  SLI_COMPONENT_TEMPLATE_SETTINGS_NAME,
  SLI_DESTINATION_INDEX_NAME,
  SLI_INDEX_TEMPLATE_NAME,
  SLI_ROUTING_PIPELINE_NAME,
  SLO_RESOURCES_VERSION,
  SUMMARY_COMPONENT_TEMPLATE_MAPPINGS_NAME,
  SUMMARY_COMPONENT_TEMPLATE_SETTINGS_NAME,
  SUMMARY_DESTINATION_INDEX_NAME,
  SUMMARY_INDEX_TEMPLATE_NAME,
  SUMMARY_TEMP_INDEX_NAME,
} from '../../common/constants';
import { getSLIRoutingPipelineTemplate } from '../assets/ingest_templates/sli_routing_pipeline_template';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { DefaultResourceInstaller } from './resource_installer';
import type {
  InternalRoundingState,
  SLOGlobalSettingsRepository,
} from './global_settings/slo_global_settings_repository';
import type { RoundingSchedule } from './sli_rounding_schedule/rounding_schedule';

type EsClientMock = ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

const NOW = new Date('2026-12-10T10:00:00.000Z');
const SCHEDULE: RoundingSchedule = [
  { from: null, rounding: 'legacy' },
  { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
];

// The stored schedule already applies the default rounding: installing does not change it.
const createSettingsRepository = (): jest.Mocked<
  Pick<SLOGlobalSettingsRepository, 'getRoundingState' | 'saveInternal'>
> => ({
  getRoundingState: jest.fn().mockResolvedValue({
    requested: undefined,
    internal: { defaultRounding: 'M', roundingSchedule: SCHEDULE },
    version: 'v1',
  }),
  saveInternal: jest.fn().mockResolvedValue(undefined),
});

const createInstaller = (esClient: EsClientMock, settingsRepository = createSettingsRepository()) =>
  new DefaultResourceInstaller(esClient, loggerMock.create(), {
    settingsRepository,
    now: () => NOW,
  });

const installedRoutingPipeline = (schedule: RoundingSchedule) => {
  const { id, ...pipeline } = getSLIRoutingPipelineTemplate(schedule);
  return { [id]: pipeline };
};

const mockTemplatesUpToDate = (esClient: EsClientMock) => {
  esClient.cluster.getComponentTemplate.mockImplementation((params) => {
    const name = params?.name ?? '';
    const version = name.includes('composite')
      ? COMPOSITE_SLO_RESOURCES_VERSION
      : SLO_RESOURCES_VERSION;
    return Promise.resolve({
      component_templates: [
        { name, component_template: { _meta: { version }, template: { settings: {} } } },
      ],
    });
  });
  esClient.indices.getIndexTemplate.mockImplementation((params) => {
    const name = params?.name ?? '';
    const version = name.includes('composite')
      ? COMPOSITE_SLO_RESOURCES_VERSION
      : SLO_RESOURCES_VERSION;
    return Promise.resolve({
      index_templates: [
        { name, index_template: { index_patterns: name, composed_of: [], _meta: { version } } },
      ],
    });
  });
};

describe('resourceInstaller', () => {
  it('installs the common resources (including composite SLO) when there is a version mismatch', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.cluster.getComponentTemplate.mockResponse({
      component_templates: [
        {
          name: SLI_INDEX_TEMPLATE_NAME,
          component_template: { _meta: { version: 2 }, template: { settings: {} } },
        },
      ],
    });
    esClient.indices.getIndexTemplate.mockResponse({
      index_templates: [
        {
          name: SLI_INDEX_TEMPLATE_NAME,
          index_template: {
            index_patterns: SLI_INDEX_TEMPLATE_NAME,
            composed_of: [SUMMARY_COMPONENT_TEMPLATE_MAPPINGS_NAME],
            _meta: { version: 2 },
          },
        },
      ],
    });

    await createInstaller(esClient).install();

    expect(esClient.cluster.putComponentTemplate.mock.calls.map(([params]) => params.name)).toEqual(
      [
        SLI_COMPONENT_TEMPLATE_MAPPINGS_NAME,
        SLI_COMPONENT_TEMPLATE_SETTINGS_NAME,
        SUMMARY_COMPONENT_TEMPLATE_MAPPINGS_NAME,
        SUMMARY_COMPONENT_TEMPLATE_SETTINGS_NAME,
        COMPOSITE_SUMMARY_COMPONENT_TEMPLATE_MAPPINGS_NAME,
      ]
    );
    expect(esClient.indices.putIndexTemplate.mock.calls.map(([params]) => params.name)).toEqual([
      SLI_INDEX_TEMPLATE_NAME,
      SUMMARY_INDEX_TEMPLATE_NAME,
      COMPOSITE_SUMMARY_INDEX_TEMPLATE_NAME,
      HEALTH_INDEX_TEMPLATE_NAME,
    ]);
    expect(esClient.indices.create.mock.calls.map(([params]) => params.index)).toEqual([
      SLI_DESTINATION_INDEX_NAME,
      SUMMARY_DESTINATION_INDEX_NAME,
      SUMMARY_TEMP_INDEX_NAME,
      COMPOSITE_SUMMARY_INDEX_NAME,
    ]);
    expect(esClient.indices.putMapping).toHaveBeenCalledWith(
      expect.objectContaining({ index: COMPOSITE_SUMMARY_INDEX_NAME }),
      { signal: undefined }
    );
    expect(esClient.indices.createDataStream).toHaveBeenCalledWith(
      { name: HEALTH_DATA_STREAM_NAME },
      { signal: undefined }
    );
  });

  it('does not install the common resources when there is a version match', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    mockTemplatesUpToDate(esClient);

    await createInstaller(esClient).install();

    expect(esClient.cluster.putComponentTemplate).not.toHaveBeenCalled();
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
  });

  it('stops at the first resource that fails, naming it', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.cluster.putComponentTemplate.mockImplementation((params) =>
      params.name === SLI_COMPONENT_TEMPLATE_MAPPINGS_NAME
        ? Promise.reject(new Error('boom'))
        : Promise.resolve({ acknowledged: true })
    );

    const result = createInstaller(esClient).install();

    await expect(result).rejects.toThrow(
      `Failed to install SLO resource [${SLI_COMPONENT_TEMPLATE_MAPPINGS_NAME}]: boom`
    );
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.indices.create).not.toHaveBeenCalled();
  });

  it('names the health data stream when it cannot be created', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.createDataStream.mockRejectedValue(new Error('blocked'));

    await expect(createInstaller(esClient).install()).rejects.toThrow(
      `Failed to install SLO resource [${HEALTH_DATA_STREAM_NAME}]: blocked`
    );
  });

  it('ignores resources that already exist', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const alreadyExists = new EsErrors.ResponseError(
      elasticsearchServiceMock.createApiResponse({
        statusCode: 400,
        body: { error: { type: 'resource_already_exists_exception' } },
      })
    );
    esClient.indices.create.mockRejectedValue(alreadyExists);
    esClient.indices.createDataStream.mockRejectedValue(alreadyExists);

    await expect(createInstaller(esClient).install()).resolves.toBeUndefined();
  });

  it('retries transient Elasticsearch errors', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.createDataStream
      .mockRejectedValueOnce(new EsErrors.ConnectionError('connection reset'))
      .mockResolvedValueOnce({ acknowledged: true });

    await expect(createInstaller(esClient).install()).resolves.toBeUndefined();
    expect(esClient.indices.createDataStream).toHaveBeenCalledTimes(2);
  });

  it('installs the routing pipeline rendered from the rounding schedule when it is missing', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.ingest.getPipeline.mockResolvedValue({});

    await createInstaller(esClient).install();

    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      getSLIRoutingPipelineTemplate(SCHEDULE),
      { signal: undefined }
    );
  });

  it('keeps an installed routing pipeline rendered from the same schedule', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.ingest.getPipeline.mockResolvedValue(installedRoutingPipeline(SCHEDULE));

    await createInstaller(esClient).install();

    expect(esClient.ingest.getPipeline).toHaveBeenCalledWith(
      { id: SLI_ROUTING_PIPELINE_NAME },
      expect.objectContaining({ ignore: [404] })
    );
    expect(esClient.ingest.putPipeline).not.toHaveBeenCalled();
  });

  it('updates the routing pipeline when the schedule changed', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.ingest.getPipeline.mockResolvedValue(
      installedRoutingPipeline([{ from: null, rounding: 'legacy' }])
    );

    await createInstaller(esClient).install();

    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      getSLIRoutingPipelineTemplate(SCHEDULE),
      { signal: undefined }
    );
  });

  it('converges the rounding schedule and the routing pipeline alone and returns the schedule', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.ingest.getPipeline.mockResolvedValue({});
    const settingsRepository = createSettingsRepository();
    settingsRepository.getRoundingState.mockResolvedValue({
      requested: 'daily',
      internal: { defaultRounding: 'M', roundingSchedule: SCHEDULE },
      version: 'v1',
    });
    const converged: RoundingSchedule = [
      ...SCHEDULE.slice(0, 1),
      { ...SCHEDULE[1], rounding: 'd' },
    ];

    await expect(
      createInstaller(esClient, settingsRepository).installRoundingSchedule()
    ).resolves.toEqual(converged);

    expect(settingsRepository.saveInternal).toHaveBeenCalledWith(
      { defaultRounding: 'M', roundingSchedule: converged },
      'v1'
    );
    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      getSLIRoutingPipelineTemplate(converged),
      { signal: undefined }
    );
    expect(esClient.cluster.putComponentTemplate).not.toHaveBeenCalled();
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.indices.create).not.toHaveBeenCalled();
  });

  it('reads the clock when the rounding schedule is converged, not when the installer is built', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.ingest.getPipeline.mockResolvedValue({});
    const now = jest.fn(() => NOW);
    const installer = new DefaultResourceInstaller(esClient, loggerMock.create(), {
      settingsRepository: createSettingsRepository(),
      now,
    });
    expect(now).not.toHaveBeenCalled();

    await installer.installRoundingSchedule();

    expect(now).toHaveBeenCalledTimes(1);
  });

  it('measures the SLI data volume when the schedule is created', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const settingsRepository = createSettingsRepository();
    settingsRepository.getRoundingState.mockResolvedValue({
      requested: undefined,
      internal: {},
      version: undefined,
    });
    const { signal } = new AbortController();

    await createInstaller(esClient, settingsRepository).install(signal);

    expect(esClient.indices.stats).toHaveBeenCalledWith(
      expect.objectContaining({ metric: 'docs' }),
      { signal }
    );
    expect(settingsRepository.saveInternal).toHaveBeenCalledWith(
      expect.objectContaining({ defaultRounding: expect.any(String) }),
      undefined
    );
  });

  it('does not install the routing pipeline when the schedule cannot be stored, naming it', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const settingsRepository = createSettingsRepository();
    settingsRepository.getRoundingState.mockRejectedValue(new Error('conflict'));

    await expect(createInstaller(esClient, settingsRepository).install()).rejects.toThrow(
      'Failed to install SLO resource [SLI index rounding schedule]: conflict'
    );
    expect(esClient.ingest.putPipeline).not.toHaveBeenCalled();
  });

  it('passes the abort signal to every Elasticsearch call', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const { signal } = new AbortController();

    await createInstaller(esClient).install(signal);

    const calls: unknown[][] = [
      ...esClient.cluster.getComponentTemplate.mock.calls,
      ...esClient.cluster.putComponentTemplate.mock.calls,
      ...esClient.indices.getIndexTemplate.mock.calls,
      ...esClient.indices.putIndexTemplate.mock.calls,
      ...esClient.indices.create.mock.calls,
      ...esClient.indices.putMapping.mock.calls,
      ...esClient.indices.createDataStream.mock.calls,
      ...esClient.ingest.getPipeline.mock.calls,
      ...esClient.ingest.putPipeline.mock.calls,
    ];
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach((call) => {
      expect(call[call.length - 1]).toEqual(expect.objectContaining({ signal }));
    });
  });

  it('names the template that failed when an earlier request was aborted', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.cluster.putComponentTemplate.mockImplementation(({ name }) =>
      name === SLI_COMPONENT_TEMPLATE_MAPPINGS_NAME
        ? Promise.reject(new EsErrors.RequestAbortedError('Request aborted'))
        : name === SLI_COMPONENT_TEMPLATE_SETTINGS_NAME
          ? Promise.reject(new Error('boom'))
          : Promise.resolve({ acknowledged: true })
    );

    await expect(createInstaller(esClient).install()).rejects.toThrow(
      `Failed to install SLO resource [${SLI_COMPONENT_TEMPLATE_SETTINGS_NAME}]: boom`
    );
  });

  describe('when the routing pipeline update fails after the schedule write', () => {
    const PREVIOUS: InternalRoundingState = { defaultRounding: 'M', roundingSchedule: SCHEDULE };
    const CONVERGED: RoundingSchedule = [SCHEDULE[0], { ...SCHEDULE[1], rounding: 'd' }];

    // The stored installer state with a version check on every write, like the saved objects client.
    const createStoredState = () => {
      const stored = { internal: PREVIOUS, version: 1 };
      const settingsRepository = createSettingsRepository();
      settingsRepository.getRoundingState.mockImplementation(async () => ({
        requested: 'daily',
        internal: stored.internal,
        version: `v${stored.version}`,
      }));
      settingsRepository.saveInternal.mockImplementation(async (internal, version) => {
        if (version !== `v${stored.version}`) {
          throw SavedObjectsErrorHelpers.createConflictError('slo-global-settings', 'singleton');
        }
        stored.internal = internal;
        stored.version++;
        return `v${stored.version}`;
      });
      return { stored, settingsRepository };
    };

    // The installed routing pipeline; `failPut` decides whether a put fails, before or after it applies.
    const createPipelineStore = (failPut: (attempt: number) => 'before' | 'after' | undefined) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      const pipeline = { schedule: SCHEDULE };
      let attempt = 0;
      esClient.ingest.getPipeline.mockImplementation(async () =>
        installedRoutingPipeline(pipeline.schedule)
      );
      esClient.ingest.putPipeline.mockImplementation(async (template) => {
        const failure = failPut(++attempt);
        if (failure === 'before') {
          throw new Error('pipeline rejected');
        }
        const isConverged =
          JSON.stringify(template) === JSON.stringify(getSLIRoutingPipelineTemplate(CONVERGED));
        pipeline.schedule = isConverged ? CONVERGED : SCHEDULE;
        if (failure === 'after') {
          throw new Error('answer lost');
        }
        return { acknowledged: true };
      });
      return { esClient, pipeline };
    };

    it('restores the previous schedule, so the schedule and the pipeline keep the old rounding', async () => {
      const { stored, settingsRepository } = createStoredState();
      const { esClient, pipeline } = createPipelineStore(() => 'before');

      await expect(
        createInstaller(esClient, settingsRepository).installRoundingSchedule()
      ).rejects.toThrow(
        `Failed to install SLO resource [${SLI_ROUTING_PIPELINE_NAME}]: pipeline rejected`
      );

      expect(stored.internal).toEqual(PREVIOUS);
      expect(pipeline.schedule).toEqual(SCHEDULE);
      // The restore is checked against the version of the write it undoes.
      expect(settingsRepository.saveInternal).toHaveBeenLastCalledWith(PREVIOUS, 'v2');
    });

    it('renders the pipeline from the restored schedule when the failed update applied', async () => {
      const { stored, settingsRepository } = createStoredState();
      const { esClient, pipeline } = createPipelineStore((attempt) =>
        attempt === 1 ? 'after' : undefined
      );

      await expect(
        createInstaller(esClient, settingsRepository).installRoundingSchedule()
      ).rejects.toThrow('answer lost');

      expect(stored.internal).toEqual(PREVIOUS);
      expect(pipeline.schedule).toEqual(SCHEDULE);
    });

    it('logs an error and still fails with the pipeline error when the restore fails', async () => {
      const { settingsRepository } = createStoredState();
      const { esClient } = createPipelineStore(() => 'before');
      const logger = loggerMock.create();
      settingsRepository.saveInternal
        .mockResolvedValueOnce('v2')
        .mockRejectedValueOnce(new Error('restore failed'));
      const installer = new DefaultResourceInstaller(esClient, logger, {
        settingsRepository,
        now: () => NOW,
      });

      await expect(installer.installRoundingSchedule()).rejects.toThrow('pipeline rejected');

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('restore failed'));
    });

    it('writes nothing when the schedule was not changed', async () => {
      const settingsRepository = createSettingsRepository();
      const { esClient } = createPipelineStore(() => 'before');
      esClient.ingest.getPipeline.mockResolvedValue({});

      await expect(
        createInstaller(esClient, settingsRepository).installRoundingSchedule()
      ).rejects.toThrow('pipeline rejected');

      expect(settingsRepository.saveInternal).not.toHaveBeenCalled();
    });

    it('does not restore the schedule once the install is cancelled', async () => {
      const { stored, settingsRepository } = createStoredState();
      const controller = new AbortController();
      const { esClient } = createPipelineStore(() => {
        controller.abort();
        return 'before';
      });

      await expect(
        createInstaller(esClient, settingsRepository).installRoundingSchedule(controller.signal)
      ).rejects.toThrow();

      expect(stored.internal.roundingSchedule).toEqual(CONVERGED);
      expect(settingsRepository.saveInternal).toHaveBeenCalledTimes(1);
    });
  });

  it('converges with the clock given by the caller', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.ingest.getPipeline.mockResolvedValue({});
    const now = jest.fn(() => NOW);
    const settingsRepository = createSettingsRepository();
    settingsRepository.getRoundingState.mockResolvedValue({
      requested: 'daily',
      internal: { defaultRounding: 'M', roundingSchedule: [{ from: null, rounding: 'M' }] },
      version: 'v1',
    });
    const installer = new DefaultResourceInstaller(esClient, loggerMock.create(), {
      settingsRepository,
      now,
    });

    await expect(
      installer.installRoundingSchedule(undefined, new Date('2026-12-10T23:56:00.000Z'))
    ).resolves.toEqual([
      { from: null, rounding: 'M' },
      { from: '2026-12-12T00:00:00.000Z', rounding: 'd' },
    ]);
    expect(now).not.toHaveBeenCalled();
  });
});
