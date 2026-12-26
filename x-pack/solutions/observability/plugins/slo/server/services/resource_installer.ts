/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ClusterPutComponentTemplateRequest,
  IndicesPutIndexTemplateRequest,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  COMPOSITE_SUMMARY_INDEX_NAME,
  HEALTH_DATA_STREAM_NAME,
  SLI_DESTINATION_INDEX_NAME,
  SLI_ROUTING_PIPELINE_NAME,
  SUMMARY_DESTINATION_INDEX_NAME,
  SUMMARY_TEMP_INDEX_NAME,
} from '../../common/constants';
import { COMPOSITE_SUMMARY_MAPPINGS_TEMPLATE } from '../assets/component_templates/composite_summary_mappings_template';
import { SLI_MAPPINGS_TEMPLATE } from '../assets/component_templates/sli_mappings_template';
import { SLI_SETTINGS_TEMPLATE } from '../assets/component_templates/sli_settings_template';
import { SUMMARY_MAPPINGS_TEMPLATE } from '../assets/component_templates/summary_mappings_template';
import { SUMMARY_SETTINGS_TEMPLATE } from '../assets/component_templates/summary_settings_template';
import { COMPOSITE_SUMMARY_INDEX_TEMPLATE } from '../assets/index_templates/composite_summary_index_template';
import { HEALTH_INDEX_TEMPLATE } from '../assets/index_templates/health_index_template';
import { SLI_INDEX_TEMPLATE } from '../assets/index_templates/sli_index_template';
import { SUMMARY_INDEX_TEMPLATE } from '../assets/index_templates/summary_index_template';
import {
  getSLIRoutingPipelineTemplate,
  isSLIRoutingPipelineCurrent,
} from '../assets/ingest_templates/sli_routing_pipeline_template';
import { allSettledOrThrow } from '../utils/all_settled_or_throw';
import { isAbortError } from '../utils/with_deadline';
import type { RetryOptions } from '../utils/retry';
import { DEFAULT_RETRY_OPTIONS, retryTransientEsErrors } from '../utils/retry';
import { measureSliVolume } from './sli_rounding_schedule/measure_sli_volume';
import type { SLOGlobalSettingsRepository } from './global_settings/slo_global_settings_repository';
import type {
  EnsuredRoundingSchedule,
  RoundingScheduleWrite,
} from './sli_rounding_schedule/ensure_rounding_schedule';
import { ensureRoundingSchedule } from './sli_rounding_schedule/ensure_rounding_schedule';
import type { RoundingSchedule } from './sli_rounding_schedule/rounding_schedule';

export interface ResourceInstaller {
  install(signal?: AbortSignal): Promise<void>;
  /** Converges the SLI index rounding schedule and the routing pipeline rendered from it, and returns the schedule. */
  installRoundingSchedule(signal?: AbortSignal, now?: Date): Promise<RoundingSchedule>;
}

const COMPONENT_TEMPLATES: readonly ClusterPutComponentTemplateRequest[] = [
  SLI_MAPPINGS_TEMPLATE,
  SLI_SETTINGS_TEMPLATE,
  SUMMARY_MAPPINGS_TEMPLATE,
  SUMMARY_SETTINGS_TEMPLATE,
  COMPOSITE_SUMMARY_MAPPINGS_TEMPLATE,
];

const INDEX_TEMPLATES: readonly IndicesPutIndexTemplateRequest[] = [
  SLI_INDEX_TEMPLATE,
  SUMMARY_INDEX_TEMPLATE,
  COMPOSITE_SUMMARY_INDEX_TEMPLATE,
  HEALTH_INDEX_TEMPLATE,
];

const BASE_INDICES: readonly string[] = [
  SLI_DESTINATION_INDEX_NAME,
  SUMMARY_DESTINATION_INDEX_NAME,
  SUMMARY_TEMP_INDEX_NAME,
  COMPOSITE_SUMMARY_INDEX_NAME,
];

interface RoutingDependencies {
  settingsRepository: Pick<SLOGlobalSettingsRepository, 'getRoundingState' | 'saveInternal'>;
  now: () => Date;
}

export class DefaultResourceInstaller implements ResourceInstaller {
  // Set per install() run; every ES call is then aborted, and stops retrying, once the signal fires.
  private signal?: AbortSignal;

  constructor(
    private esClient: ElasticsearchClient,
    private logger: Logger,
    private routing: RoutingDependencies,
    private retryOptions: RetryOptions = DEFAULT_RETRY_OPTIONS
  ) {}

  // Every Elasticsearch call retries transient errors; the install stops at the first resource that still fails.
  public async install(signal?: AbortSignal): Promise<void> {
    this.signal = signal;
    this.logger.debug('Installing SLO shared resources');

    // Wait for every component template to settle so no ES call outlives the install lock.
    await allSettledOrThrow(
      COMPONENT_TEMPLATES.map((template) =>
        this.installResource(template.name, () => this.createOrUpdateComponentTemplate(template))
      )
    );

    for (const template of INDEX_TEMPLATES) {
      await this.installResource(template.name, () => this.createOrUpdateIndexTemplate(template));
    }

    for (const index of BASE_INDICES) {
      await this.installResource(index, () => this.createIndex(index));
    }
    await this.installResource(`${COMPOSITE_SUMMARY_INDEX_NAME} mappings`, () =>
      this.updateCompositeSummaryMapping()
    );
    await this.installResource(HEALTH_DATA_STREAM_NAME, () =>
      this.createDataStream(HEALTH_DATA_STREAM_NAME)
    );

    await this.installRoundingSchedule(signal);
  }

  // Runs under the install lock like install(): the clock is read once the lock is held, so a schedule
  // segment that started while waiting for the lock is seen as in effect and never changed. A caller holding
  // the lock can pass the clock it read itself. When the routing pipeline update fails after the schedule
  // write, the previous schedule is restored, so the schedule and the pipeline keep the previous rounding.
  public async installRoundingSchedule(
    signal?: AbortSignal,
    now: Date = this.routing.now()
  ): Promise<RoundingSchedule> {
    this.signal = signal;
    const { schedule, write } = await this.installResource('SLI index rounding schedule', () =>
      this.ensureRoundingSchedule(now)
    );
    try {
      await this.installResource(SLI_ROUTING_PIPELINE_NAME, () =>
        this.ensureRoutingPipeline(schedule)
      );
    } catch (err) {
      if (write) {
        await this.restoreRoundingSchedule(write);
      }
      throw err;
    }
    return schedule;
  }

  // Never throws: the caller reports the pipeline failure, and the next reconcile run converges again.
  private async restoreRoundingSchedule({ previous, version }: RoundingScheduleWrite) {
    const restored = previous.roundingSchedule;
    // A partial update cannot remove the schedule created by the write, and a cancelled install stops writing.
    if (restored === undefined || this.signal?.aborted) {
      return;
    }

    try {
      await this.routing.settingsRepository.saveInternal(previous, version);
    } catch (err) {
      this.logger.error(
        `Failed to restore the SLI index rounding schedule after the routing pipeline update failed: ${err.message}`
      );
      return;
    }
    this.logger.warn(
      `Restored the SLI index rounding schedule ${JSON.stringify(
        restored
      )} after the routing pipeline update failed`
    );

    // The failed update may have applied before its answer was lost.
    try {
      await this.ensureRoutingPipeline(restored);
    } catch (err) {
      this.logger.error(
        `Failed to restore SLO routing pipeline [${SLI_ROUTING_PIPELINE_NAME}] from the restored rounding schedule: ${err.message}`
      );
    }
  }

  private async installResource<T>(name: string, install: () => Promise<T>): Promise<T> {
    try {
      return await install();
    } catch (err) {
      // Keep abort errors recognizable so callers can tell a cancelled install from a failed one.
      if (isAbortError(err)) {
        throw err;
      }
      throw new Error(`Failed to install SLO resource [${name}]: ${err.message}`);
    }
  }

  private ensureRoundingSchedule(measuredAt: Date): Promise<EnsuredRoundingSchedule> {
    const { settingsRepository } = this.routing;
    return ensureRoundingSchedule({
      repository: settingsRepository,
      logger: this.logger,
      now: measuredAt,
      measure: () =>
        measureSliVolume({
          esClient: this.esClient,
          logger: this.logger,
          now: measuredAt,
          signal: this.signal,
          retryOptions: this.retryOptions,
        }),
    });
  }

  // The routing pipeline is rendered from the schedule only: recreating it routes every document to the
  // same index as before.
  private async ensureRoutingPipeline(schedule: RoundingSchedule) {
    const response = await this.execute((options) =>
      this.esClient.ingest.getPipeline(
        { id: SLI_ROUTING_PIPELINE_NAME },
        { ...options, ignore: [404] }
      )
    );
    const installed = response?.[SLI_ROUTING_PIPELINE_NAME];
    if (installed && isSLIRoutingPipelineCurrent(installed, schedule)) {
      this.logger.debug(`SLO routing pipeline [${SLI_ROUTING_PIPELINE_NAME}] is up to date`);
      return;
    }

    this.logger.info(`Installing SLO routing pipeline [${SLI_ROUTING_PIPELINE_NAME}]`);
    await this.execute((options) =>
      this.esClient.ingest.putPipeline(getSLIRoutingPipelineTemplate(schedule), options)
    );
  }

  private async createOrUpdateComponentTemplate(template: ClusterPutComponentTemplateRequest) {
    const currentVersion = await this.fetchComponentTemplateVersion(template.name);
    if (template._meta?.version && currentVersion === template._meta.version) {
      this.logger.debug(`SLO component template found with version [${template._meta.version}]`);
    } else {
      this.logger.debug(`Installing SLO component template [${template.name}]`);
      return this.execute((options) =>
        this.esClient.cluster.putComponentTemplate(template, options)
      );
    }
  }

  private async createOrUpdateIndexTemplate(template: IndicesPutIndexTemplateRequest) {
    const currentVersion = await this.fetchIndexTemplateVersion(template.name);

    if (template._meta?.version && currentVersion === template._meta.version) {
      this.logger.debug(`SLO index template found with version [${template._meta.version}]`);
    } else {
      this.logger.debug(`Installing SLO index template [${template.name}]`);
      return this.execute((options) => this.esClient.indices.putIndexTemplate(template, options));
    }
  }

  private async createIndex(indexName: string) {
    try {
      await this.execute((options) => this.esClient.indices.create({ index: indexName }, options));
    } catch (err) {
      if (err?.meta?.body?.error?.type !== 'resource_already_exists_exception') {
        throw err;
      }
    }
  }

  private async updateCompositeSummaryMapping() {
    const mappings = COMPOSITE_SUMMARY_MAPPINGS_TEMPLATE.template?.mappings;
    if (!mappings) {
      return;
    }
    await this.execute((options) =>
      this.esClient.indices.putMapping(
        { index: COMPOSITE_SUMMARY_INDEX_NAME, ...mappings },
        options
      )
    );
  }

  private async createDataStream(dataStreamName: string) {
    try {
      this.logger.debug(`Installing data stream [${dataStreamName}]`);
      await this.execute((options) =>
        this.esClient.indices.createDataStream({ name: dataStreamName }, options)
      );
    } catch (err) {
      if (err?.meta?.body?.error?.type !== 'resource_already_exists_exception') {
        throw err;
      }
    }
  }

  private async execute<T>(esCall: (options: { signal?: AbortSignal }) => Promise<T>): Promise<T> {
    return await retryTransientEsErrors(() => esCall({ signal: this.signal }), {
      logger: this.logger,
      retryOptions: this.retryOptions,
      signal: this.signal,
    });
  }

  private async fetchComponentTemplateVersion(name: string) {
    const response = await this.execute((options) =>
      this.esClient.cluster.getComponentTemplate({ name }, { ...options, ignore: [404] })
    );

    return response?.component_templates?.[0]?.component_template?._meta?.version ?? null;
  }

  private async fetchIndexTemplateVersion(name: string) {
    const response = await this.execute((options) =>
      this.esClient.indices.getIndexTemplate({ name }, { ...options, ignore: [404] })
    );

    return response?.index_templates?.[0]?.index_template?._meta?.version ?? null;
  }
}
