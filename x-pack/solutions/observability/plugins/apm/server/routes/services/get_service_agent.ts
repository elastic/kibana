/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { rangeQuery } from '@kbn/observability-plugin/server';
import { ProcessorEvent } from '@kbn/observability-plugin/common';
import { accessKnownApmEventFields } from '@kbn/apm-data-access-plugin/server/utils';
import type { ServiceAgentResponse } from '@kbn/apm-api-shared';
import { getSdkNameAndLanguage, isOpenTelemetryAgentName } from '@kbn/elastic-agent-utils';
import { asMutableArray } from '../../../common/utils/as_mutable_array';
import {
  AGENT_NAME,
  SERVICE_NAME,
  SERVICE_RUNTIME_NAME,
  SERVICE_RUNTIME_VERSION,
  PROCESS_RUNTIME_NAME,
  PROCESS_RUNTIME_VERSION,
  CLOUD_PROVIDER,
  CLOUD_SERVICE_NAME,
  TELEMETRY_SDK_NAME,
  TELEMETRY_SDK_LANGUAGE,
  TELEMETRY_DISTRO_NAME,
} from '../../../common/es_fields/apm';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { getServerlessTypeFromCloudData } from '../../../common/serverless';
import { maybe } from '../../../common/utils/maybe';
import { environmentQuery } from '../../../common/utils/environment_query';

// Written by the OTel ingest pipeline on service summaries it builds from signals other than traces.
const UNKNOWN_AGENT_NAME = 'unknown';

interface ServiceAgentParams {
  serviceName: string;
  environment: string;
  apmEventClient: APMEventClient;
  start: number;
  end: number;
}

/**
 * Builds an OpenTelemetry agent name from the SDK resource attributes the way the OTel ingest
 * pipeline names trace documents: `<sdk>/<language>`, plus `/<distro>` when a distribution is set.
 * Returns undefined rather than the bare language, which would read as a classic APM agent name
 * (e.g. `dotnet`).
 */
const getOtelAgentName = ({
  sdkName,
  sdkLanguage,
  distroName,
}: {
  sdkName?: string;
  sdkLanguage?: string;
  distroName?: string;
}): string | undefined => {
  if (!sdkName || !sdkLanguage) {
    return undefined;
  }

  const agentName = `${sdkName}/${sdkLanguage}`;

  return distroName ? `${agentName}/${distroName}` : agentName;
};

const otelSdkFields = asMutableArray([
  TELEMETRY_SDK_NAME,
  TELEMETRY_SDK_LANGUAGE,
  TELEMETRY_DISTRO_NAME,
  PROCESS_RUNTIME_NAME,
  PROCESS_RUNTIME_VERSION,
] as const);
type OtelSdkField = (typeof otelSdkFields)[number];

/**
 * Reads missing agent identity or runtime metadata from the SDK's own metrics, which have no
 * `processor.event`, so the processor event filter is skipped.
 */
const getOtelSdkServiceAgent = async ({
  serviceName,
  environment,
  apmEventClient,
  start,
  end,
}: ServiceAgentParams): Promise<ServiceAgentResponse> => {
  const response = await apmEventClient.search(
    'get_service_agent_from_otel_sdk',
    {
      apm: { events: [ProcessorEvent.metric] },
      track_total_hits: false,
      size: 1,
      _source: false,
      query: {
        bool: {
          filter: [
            { term: { [SERVICE_NAME]: serviceName } },
            ...rangeQuery(start, end),
            ...environmentQuery(environment),
            { exists: { field: TELEMETRY_SDK_NAME } },
            { exists: { field: TELEMETRY_SDK_LANGUAGE } },
          ],
        },
      },
      fields: otelSdkFields,
      sort: { '@timestamp': { order: 'desc' as const } },
    },
    { skipProcessorEventFilter: true }
  );

  const hit = maybe(response.hits.hits[0]);
  if (!hit) {
    return {};
  }

  const firstValue = (field: OtelSdkField) => hit.fields?.[field]?.[0] as string | undefined;
  const telemetrySdkName = firstValue(TELEMETRY_SDK_NAME);
  const telemetrySdkLanguage = firstValue(TELEMETRY_SDK_LANGUAGE);

  return {
    agentName: getOtelAgentName({
      sdkName: telemetrySdkName,
      sdkLanguage: telemetrySdkLanguage,
      distroName: firstValue(TELEMETRY_DISTRO_NAME),
    }),
    telemetrySdkName,
    telemetrySdkLanguage,
    runtimeName: firstValue(PROCESS_RUNTIME_NAME),
    runtimeVersion: firstValue(PROCESS_RUNTIME_VERSION),
  };
};

export async function getServiceAgent(params: ServiceAgentParams): Promise<ServiceAgentResponse> {
  const { serviceName, environment, apmEventClient, start, end } = params;
  const fields = asMutableArray([
    AGENT_NAME,
    TELEMETRY_SDK_NAME,
    TELEMETRY_SDK_LANGUAGE,
    SERVICE_RUNTIME_NAME,
    SERVICE_RUNTIME_VERSION,
    PROCESS_RUNTIME_VERSION,
    CLOUD_PROVIDER,
    CLOUD_SERVICE_NAME,
  ] as const);

  const searchParams = {
    apm: {
      events: [ProcessorEvent.error, ProcessorEvent.transaction, ProcessorEvent.metric],
    },
    track_total_hits: 1,
    size: 1,
    _source: [
      AGENT_NAME,
      SERVICE_RUNTIME_NAME,
      SERVICE_RUNTIME_VERSION,
      CLOUD_PROVIDER,
      CLOUD_SERVICE_NAME,
    ],
    query: {
      bool: {
        filter: [
          { term: { [SERVICE_NAME]: serviceName } },
          ...rangeQuery(start, end),
          ...environmentQuery(environment),
          {
            bool: {
              should: [
                { exists: { field: AGENT_NAME } },
                { exists: { field: TELEMETRY_SDK_NAME } },
                { exists: { field: TELEMETRY_SDK_LANGUAGE } },
              ],
              minimum_should_match: 1,
            },
          },
        ],
        // The newest document decides the agent name, so an `unknown` summary written for a quiet
        // minute must not hide the real name from earlier in the range.
        must_not: [{ term: { [AGENT_NAME]: UNKNOWN_AGENT_NAME } }],
        should: [
          {
            exists: {
              field: SERVICE_RUNTIME_NAME,
            },
          },
          {
            exists: {
              field: CLOUD_PROVIDER,
            },
          },
          {
            exists: {
              field: CLOUD_SERVICE_NAME,
            },
          },
        ],
      },
    },
    aggs: {
      // The single sampled hit above is not guaranteed to expose `telemetry.sdk.*`, which select the ingestion path.
      telemetrySdkName: { terms: { field: TELEMETRY_SDK_NAME } },
      telemetrySdkLanguage: { terms: { field: TELEMETRY_SDK_LANGUAGE } },
      // Nor the OTel runtime: service summaries and most other aggregated metrics leave it out, while
      // transaction documents and transaction metrics carry it.
      otelRuntime: {
        filter: { exists: { field: PROCESS_RUNTIME_VERSION } },
        aggs: {
          newest: {
            top_metrics: {
              metrics: asMutableArray([
                { field: PROCESS_RUNTIME_NAME },
                { field: PROCESS_RUNTIME_VERSION },
              ] as const),
              sort: { '@timestamp': 'desc' as const },
            },
          },
        },
      },
    },
    fields,
    sort: { '@timestamp': { order: 'desc' as const }, _score: { order: 'desc' as const } },
  };

  const response = await apmEventClient.search('get_service_agent_name', searchParams);
  const hit = maybe(response.hits.hits[0]);
  if (!hit) {
    return getOtelSdkServiceAgent(params);
  }

  const event = accessKnownApmEventFields(hit.fields);

  // The aggregations may surface `telemetry.sdk.*` from other documents in the range. Combining them
  // with a classic agent name would describe an ingestion path that doesn't exist (e.g. a native OTel
  // dashboard key for a classic Java agent), so only fall back to them when the sampled document is
  // not from a classic APM agent.
  const hitAgentName = event[AGENT_NAME];
  const canUseRangeAggregations = !hitAgentName || isOpenTelemetryAgentName(hitAgentName);

  const telemetrySdkName =
    event[TELEMETRY_SDK_NAME] ??
    (canUseRangeAggregations
      ? (response.aggregations?.telemetrySdkName.buckets[0]?.key as string | undefined)
      : undefined);
  const telemetrySdkLanguage =
    event[TELEMETRY_SDK_LANGUAGE] ??
    (canUseRangeAggregations
      ? (response.aggregations?.telemetrySdkLanguage.buckets[0]?.key as string | undefined)
      : undefined);

  const serverlessType = getServerlessTypeFromCloudData(
    event[CLOUD_PROVIDER],
    event[CLOUD_SERVICE_NAME]
  );

  const hitRuntimeVersion =
    event[SERVICE_RUNTIME_VERSION] ??
    (hit.fields?.[PROCESS_RUNTIME_VERSION]?.[0] as string | undefined);
  // The runtime version selects the runtime dashboard, so when the sampled document has none, take
  // it from the newest document in the range that does.
  const rangeRuntime =
    !hitRuntimeVersion && canUseRangeAggregations
      ? response.aggregations?.otelRuntime.newest.top[0]?.metrics
      : undefined;
  const rangeRuntimeName = (rangeRuntime?.[PROCESS_RUNTIME_NAME] ?? undefined) as
    | string
    | undefined;
  const rangeRuntimeVersion = (rangeRuntime?.[PROCESS_RUNTIME_VERSION] ?? undefined) as
    | string
    | undefined;
  const runtimeVersion = hitRuntimeVersion ?? rangeRuntimeVersion;

  const agentName =
    hitAgentName ??
    getOtelAgentName({ sdkName: telemetrySdkName, sdkLanguage: telemetrySdkLanguage });

  const otelSdkServiceAgent =
    !agentName || (!runtimeVersion && isOpenTelemetryAgentName(agentName))
      ? await getOtelSdkServiceAgent(params)
      : undefined;

  if (!agentName && otelSdkServiceAgent?.agentName) {
    return otelSdkServiceAgent;
  }

  const agentLanguage = agentName ? getSdkNameAndLanguage(agentName).language : undefined;
  const otelSdkRuntime =
    !agentLanguage || agentLanguage === otelSdkServiceAgent?.telemetrySdkLanguage
      ? otelSdkServiceAgent
      : undefined;

  return {
    agentName,
    telemetrySdkName,
    telemetrySdkLanguage,
    runtimeName: event[SERVICE_RUNTIME_NAME] ?? rangeRuntimeName ?? otelSdkRuntime?.runtimeName,
    runtimeVersion: runtimeVersion ?? otelSdkRuntime?.runtimeVersion,
    serverlessType,
  };
}
