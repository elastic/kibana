/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import {
  ALL_VALUE,
  Duration,
  DurationUnit,
  type BulkPurgeRollupParams,
  type BulkPurgeRollupResponse,
  type DeleteSLOInstancesParams,
  type PurgeInstancesParams,
  type PurgeInstancesResponse,
} from '@kbn/slo-schema';
import { assertNever } from '@kbn/std';
import moment from 'moment';
import {
  SLI_DESTINATION_INDEX_PATTERN,
  SUMMARY_DESTINATION_INDEX_PATTERN,
} from '../../common/constants';
import type { SLODefinition, SLOSettings } from '../domain/models';
import { IllegalArgumentError } from '../errors';

interface PurgeOptions {
  signal?: AbortSignal;
}

const COMMON_DELETE_BY_QUERY_PARAMS = {
  wait_for_completion: false,
  conflicts: 'proceed',
  slices: 'auto',
} as const;

export class SLODataPurger {
  constructor(private readonly esClient: ElasticsearchClient) {}

  public async deleteSloData(sloIds: string[], { signal }: PurgeOptions = {}): Promise<void> {
    if (sloIds.length === 0) {
      return;
    }

    const query = { bool: { filter: [{ terms: { 'slo.id': sloIds } }] } };
    await Promise.all([
      this.deleteRollupDocs(query, signal),
      this.deleteSummaryDocs(query, signal),
    ]);
  }

  public async deleteRevisionData(
    slo: Pick<SLODefinition, 'id' | 'revision'>,
    { signal }: PurgeOptions = {}
  ): Promise<void> {
    const query = {
      bool: {
        filter: [{ term: { 'slo.id': slo.id } }, { term: { 'slo.revision': slo.revision } }],
      },
    };
    await Promise.all([
      this.deleteRollupDocs(query, signal),
      this.deleteSummaryDocs(query, signal),
    ]);
  }

  public async deleteInstances(
    list: DeleteSLOInstancesParams['list'],
    { signal }: PurgeOptions = {}
  ): Promise<void> {
    if (list.some((item) => item.instanceId === ALL_VALUE)) {
      throw new IllegalArgumentError("Cannot delete an SLO instance '*'");
    }

    // A bool query without any clause matches every document
    if (list.length === 0) {
      return;
    }

    const rollupList = list.filter((item) => item.excludeRollup !== true);
    await Promise.all([
      rollupList.length > 0
        ? this.deleteRollupDocs(toInstancesQuery(rollupList), signal)
        : undefined,
      this.deleteSummaryDocs(toInstancesQuery(list), signal),
    ]);
  }

  public async purgeRollupData(
    params: BulkPurgeRollupParams,
    slos: SLODefinition[]
  ): Promise<BulkPurgeRollupResponse> {
    if (params.force !== true) {
      validatePurgePolicy(slos, params.purgePolicy);
    }

    const taskId = await this.deleteRollupDocs({
      bool: {
        filter: [
          { terms: { 'slo.id': slos.map((slo) => slo.id) } },
          { range: { '@timestamp': { lte: getPurgeTimestamp(params.purgePolicy) } } },
        ],
      },
    });

    return { taskId };
  }

  public async purgeStaleInstances(
    params: PurgeInstancesParams,
    { spaceId, settings }: { spaceId: string; settings: SLOSettings }
  ): Promise<PurgeInstancesResponse> {
    const defaultStaleDuration = new Duration(settings.staleThresholdInHours, DurationUnit.Hour);
    const list = params.list ?? [];
    const staleDuration = params.staleDuration ?? defaultStaleDuration;

    if (params.force !== true && staleDuration.isShorterThan(defaultStaleDuration)) {
      throw new IllegalArgumentError(
        `staleDuration cannot be shorter than the overall SLO stale threshold of [${defaultStaleDuration.format()}]. Use force=true to override.`
      );
    }

    const taskId = await this.deleteSummaryDocs({
      bool: {
        filter: [
          { term: { spaceId } },
          { range: { summaryUpdatedAt: { lte: `now-${staleDuration.format()}` } } },
          ...(list.length > 0 ? [{ terms: { 'slo.id': list } }] : []),
        ],
      },
    });

    return { taskId };
  }

  private async deleteRollupDocs(
    query: QueryDslQueryContainer,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    const response = await this.esClient.deleteByQuery(
      {
        ...COMMON_DELETE_BY_QUERY_PARAMS,
        index: SLI_DESTINATION_INDEX_PATTERN,
        refresh: false,
        query,
      },
      signal ? { signal } : undefined
    );
    return response.task;
  }

  private async deleteSummaryDocs(
    query: QueryDslQueryContainer,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    const response = await this.esClient.deleteByQuery(
      {
        ...COMMON_DELETE_BY_QUERY_PARAMS,
        index: SUMMARY_DESTINATION_INDEX_PATTERN,
        refresh: true,
        query,
      },
      signal ? { signal } : undefined
    );
    return response.task;
  }
}

function toInstancesQuery(list: DeleteSLOInstancesParams['list']): QueryDslQueryContainer {
  return {
    bool: {
      should: list.map((item) => ({
        bool: {
          filter: [
            { term: { 'slo.id': item.sloId } },
            { term: { 'slo.instanceId': item.instanceId } },
          ],
        },
      })),
    },
  };
}

function validatePurgePolicy(
  slos: SLODefinition[],
  purgePolicy: BulkPurgeRollupParams['purgePolicy']
): void {
  const purgeType = purgePolicy.purgeType;
  let inputIsInvalid = false;

  switch (purgeType) {
    case 'fixed_age':
      const duration = purgePolicy.age;
      inputIsInvalid = slos.some((slo) => {
        if (slo.timeWindow.type === 'calendarAligned') {
          return moment(Date.now())
            .subtract(duration.asSeconds(), 's')
            .isAfter(moment(Date.now()).startOf(slo.timeWindow.duration.unit));
        } else {
          return duration.isShorterThan(slo.timeWindow.duration);
        }
      });
      break;
    case 'fixed_time':
      const timestampMoment = moment(purgePolicy.timestamp);
      inputIsInvalid = slos.some((slo) => {
        if (slo.timeWindow.type === 'calendarAligned') {
          return timestampMoment.isAfter(moment(Date.now()).startOf(slo.timeWindow.duration.unit));
        } else {
          return timestampMoment.isAfter(
            moment(Date.now()).subtract(slo.timeWindow.duration.asSeconds(), 's')
          );
        }
      });
      break;
    default:
      assertNever(purgeType);
  }

  if (inputIsInvalid) {
    throw new IllegalArgumentError(
      `The provided purge policy is invalid. At least one SLO has a time window that is longer than the provided purge policy.`
    );
  }
}

function getPurgeTimestamp(purgePolicy: BulkPurgeRollupParams['purgePolicy']): string {
  if (purgePolicy.purgeType === 'fixed_age') {
    return `now-${purgePolicy.age.format()}`;
  } else if (purgePolicy.purgeType === 'fixed_time') {
    return purgePolicy.timestamp.toISOString();
  }
  assertNever(purgePolicy);
}
