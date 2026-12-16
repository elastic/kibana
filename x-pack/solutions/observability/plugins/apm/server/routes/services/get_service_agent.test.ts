/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import {
  AGENT_NAME,
  SERVICE_ENVIRONMENT,
  SERVICE_NAME,
  SERVICE_RUNTIME_NAME,
  TELEMETRY_SDK_NAME,
  TELEMETRY_SDK_LANGUAGE,
  TELEMETRY_DISTRO_NAME,
  PROCESS_RUNTIME_NAME,
  PROCESS_RUNTIME_VERSION,
} from '../../../common/es_fields/apm';
import { ENVIRONMENT_ALL } from '../../../common/environment_filter_values';
import { environmentQuery } from '../../../common/utils/environment_query';
import { getServiceAgent } from './get_service_agent';

type SearchMock = jest.Mock<Promise<unknown>>;

const start = 1_700_000_000_000;
const end = 1_700_000_900_000;

const baseParams = {
  serviceName: 'my-service',
  environment: ENVIRONMENT_ALL.value,

  start,
  end,
};

function telemetrySdkAggregations({
  name,
  language,
  runtime,
}: {
  name?: string;
  language?: string;
  runtime?: { name: string | null; version: string };
}) {
  return {
    telemetrySdkName: { buckets: name ? [{ key: name, doc_count: 1 }] : [] },
    telemetrySdkLanguage: { buckets: language ? [{ key: language, doc_count: 1 }] : [] },
    otelRuntime: {
      newest: {
        top: runtime
          ? [
              {
                metrics: {
                  [PROCESS_RUNTIME_NAME]: runtime.name,
                  [PROCESS_RUNTIME_VERSION]: runtime.version,
                },
              },
            ]
          : [],
      },
    },
  };
}

function hitResponse(
  fields: Record<string, unknown[]>,
  aggregations?: ReturnType<typeof telemetrySdkAggregations>
) {
  return {
    hits: {
      total: { value: 1 },
      hits: [{ fields }],
    },
    ...(aggregations ? { aggregations } : {}),
  };
}

function emptyResponse() {
  return {
    hits: {
      total: { value: 0 },
      hits: [],
    },
  };
}

function getSearchParams(search: SearchMock, callIndex = 0) {
  return search.mock.calls[callIndex]?.[1];
}

function getSearchOptions(search: SearchMock, callIndex = 0) {
  return search.mock.calls[callIndex]?.[2];
}

// SDK metrics can carry identity and runtime metadata that the primary search cannot find.
const edotDotnetSdkMetric = {
  [TELEMETRY_SDK_NAME]: ['opentelemetry'],
  [TELEMETRY_SDK_LANGUAGE]: ['dotnet'],
  [TELEMETRY_DISTRO_NAME]: ['elastic'],
  [PROCESS_RUNTIME_NAME]: ['.NET Framework'],
  [PROCESS_RUNTIME_VERSION]: ['4.8.1'],
};

describe('getServiceAgent', () => {
  it('synthesizes the agent name from telemetry SDK fields for native OTel services', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(
        hitResponse({
          [TELEMETRY_SDK_NAME]: ['opentelemetry'],
          [TELEMETRY_SDK_LANGUAGE]: ['java'],
        })
      )
      .mockResolvedValueOnce(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBe('opentelemetry/java');
    expect(result.telemetrySdkName).toBe('opentelemetry');
    expect(result.telemetrySdkLanguage).toBe('java');
  });

  it('returns the classic APM agent name verbatim when agent.name exists', async () => {
    const search: SearchMock = jest.fn().mockResolvedValueOnce(
      hitResponse({
        [AGENT_NAME]: ['java'],
      })
    );
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBe('java');
  });

  it('resolves the telemetry SDK fields from the range when the sampled document omits them', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(
        hitResponse(
          { [AGENT_NAME]: ['opentelemetry/python/elastic'] },
          telemetrySdkAggregations({ name: 'opentelemetry', language: 'python' })
        )
      )
      .mockResolvedValueOnce(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBe('opentelemetry/python/elastic');
    expect(result.telemetrySdkName).toBe('opentelemetry');
    expect(result.telemetrySdkLanguage).toBe('python');
  });

  it('requests terms aggregations on the telemetry SDK fields', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    await getServiceAgent({ ...baseParams, apmEventClient });

    expect(getSearchParams(search)?.aggs).toMatchObject({
      telemetrySdkName: { terms: { field: TELEMETRY_SDK_NAME } },
      telemetrySdkLanguage: { terms: { field: TELEMETRY_SDK_LANGUAGE } },
    });
  });

  it('requests the runtime of the newest document in the range that has a runtime version', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    await getServiceAgent({ ...baseParams, apmEventClient });

    expect(getSearchParams(search)?.aggs?.otelRuntime).toEqual({
      filter: { exists: { field: PROCESS_RUNTIME_VERSION } },
      aggs: {
        newest: {
          top_metrics: {
            metrics: [{ field: PROCESS_RUNTIME_NAME }, { field: PROCESS_RUNTIME_VERSION }],
            sort: { '@timestamp': 'desc' },
          },
        },
      },
    });
  });

  it('ignores the range aggregations when the sampled document is from a classic APM agent', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(
        hitResponse(
          { [AGENT_NAME]: ['java'] },
          telemetrySdkAggregations({ name: 'opentelemetry', language: 'java' })
        )
      );
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBe('java');
    expect(result.telemetrySdkName).toBeUndefined();
    expect(result.telemetrySdkLanguage).toBeUndefined();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('leaves the telemetry SDK fields unset when no document in the range has them', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(hitResponse({ [AGENT_NAME]: ['java'] }, telemetrySdkAggregations({})));
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.telemetrySdkName).toBeUndefined();
    expect(result.telemetrySdkLanguage).toBeUndefined();
  });

  it('matches documents that have agent.name or telemetry SDK fields', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    await getServiceAgent({ ...baseParams, apmEventClient });

    const filters = getSearchParams(search)?.query?.bool?.filter ?? [];
    const agentIdentityFilter = filters.find(
      (f: Record<string, unknown>) =>
        typeof f.bool === 'object' &&
        f.bool !== null &&
        'minimum_should_match' in (f.bool as object)
    );

    expect(agentIdentityFilter).toEqual({
      bool: {
        should: [
          { exists: { field: AGENT_NAME } },
          { exists: { field: TELEMETRY_SDK_NAME } },
          { exists: { field: TELEMETRY_SDK_LANGUAGE } },
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('returns an empty object when neither search finds a document', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result).toEqual({});
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('never samples a document whose agent.name is "unknown"', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    await getServiceAgent({ ...baseParams, apmEventClient });

    expect(getSearchParams(search)?.query?.bool?.must_not).toEqual([
      { term: { [AGENT_NAME]: 'unknown' } },
    ]);
  });

  it('does not run the fallback search when the sampled document has an agent and runtime version', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(
        hitResponse({
          [AGENT_NAME]: ['opentelemetry/dotnet/elastic'],
          [PROCESS_RUNTIME_VERSION]: ['4.8.1'],
        })
      );
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBe('opentelemetry/dotnet/elastic');
    expect(search).toHaveBeenCalledTimes(1);
  });

  describe('runtime version', () => {
    it('takes the runtime of an OTel service from the newest document in the range that has one', async () => {
      const search: SearchMock = jest.fn().mockResolvedValueOnce(
        hitResponse(
          { [AGENT_NAME]: ['opentelemetry/dotnet/elastic'] },
          telemetrySdkAggregations({
            name: 'opentelemetry',
            language: 'dotnet',
            runtime: { name: '.NET Framework', version: '4.8.1' },
          })
        )
      );
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.agentName).toBe('opentelemetry/dotnet/elastic');
      expect(result.runtimeName).toBe('.NET Framework');
      expect(result.runtimeVersion).toBe('4.8.1');
      expect(search).toHaveBeenCalledTimes(1);
    });

    it('prefers the runtime version of the sampled document over the range', async () => {
      const search: SearchMock = jest.fn().mockResolvedValueOnce(
        hitResponse(
          {
            [AGENT_NAME]: ['opentelemetry/dotnet/elastic'],
            [PROCESS_RUNTIME_VERSION]: ['10.0.1'],
          },
          telemetrySdkAggregations({ runtime: { name: '.NET Framework', version: '4.8.1' } })
        )
      );
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.runtimeVersion).toBe('10.0.1');
      expect(result.runtimeName).toBeUndefined();
      expect(search).toHaveBeenCalledTimes(1);
    });

    it('ignores the range runtime when the sampled document is from a classic APM agent', async () => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(
          hitResponse(
            { [AGENT_NAME]: ['dotnet'] },
            telemetrySdkAggregations({ runtime: { name: '.NET', version: '10.0.1' } })
          )
        );
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.runtimeVersion).toBeUndefined();
      expect(search).toHaveBeenCalledTimes(1);
    });

    it.each(['opentelemetry/dotnet/elastic', 'otlp/dotnet'])(
      'reads missing runtime metadata from SDK metrics without replacing the resolved agent %s',
      async (agentName) => {
        const search: SearchMock = jest
          .fn()
          .mockResolvedValueOnce(
            hitResponse(
              { [AGENT_NAME]: [agentName] },
              telemetrySdkAggregations({ language: 'dotnet' })
            )
          )
          .mockResolvedValueOnce(hitResponse(edotDotnetSdkMetric));
        const apmEventClient = { search } as unknown as APMEventClient;

        const result = await getServiceAgent({ ...baseParams, apmEventClient });

        expect(result).toEqual({
          agentName,
          telemetrySdkLanguage: 'dotnet',
          runtimeName: '.NET Framework',
          runtimeVersion: '4.8.1',
        });
        expect(result.telemetrySdkName).toBeUndefined();
        expect(search).toHaveBeenCalledTimes(2);
        expect(getSearchOptions(search, 1)).toEqual({ skipProcessorEventFilter: true });
      }
    );

    it('preserves the sampled runtime name when SDK metrics supply the missing version', async () => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(
          hitResponse({
            [AGENT_NAME]: ['opentelemetry/dotnet/elastic'],
            [SERVICE_RUNTIME_NAME]: ['CLR'],
          })
        )
        .mockResolvedValueOnce(hitResponse(edotDotnetSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.runtimeName).toBe('CLR');
      expect(result.runtimeVersion).toBe('4.8.1');
    });

    it('does not use SDK runtime metadata from a different language', async () => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(hitResponse({ [AGENT_NAME]: ['opentelemetry/java/elastic'] }))
        .mockResolvedValueOnce(hitResponse(edotDotnetSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.agentName).toBe('opentelemetry/java/elastic');
      expect(result.runtimeName).toBeUndefined();
      expect(result.runtimeVersion).toBeUndefined();
    });

    it.each([
      emptyResponse(),
      hitResponse({
        [TELEMETRY_SDK_NAME]: ['opentelemetry'],
        [TELEMETRY_SDK_LANGUAGE]: ['dotnet'],
      }),
    ])('leaves the runtime unset when neither search finds a version: %j', async (sdkResponse) => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(
          hitResponse(
            { [AGENT_NAME]: ['opentelemetry/dotnet/elastic'] },
            telemetrySdkAggregations({ name: 'opentelemetry', language: 'dotnet' })
          )
        )
        .mockResolvedValueOnce(sdkResponse);
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.agentName).toBe('opentelemetry/dotnet/elastic');
      expect(result.telemetrySdkName).toBe('opentelemetry');
      expect(result.telemetrySdkLanguage).toBe('dotnet');
      expect(result.runtimeName).toBeUndefined();
      expect(result.runtimeVersion).toBeUndefined();
      expect(search).toHaveBeenCalledTimes(2);
    });
  });

  it.each([TELEMETRY_SDK_LANGUAGE, TELEMETRY_SDK_NAME] as const)(
    'resolves a partial SDK identity from the SDK metrics when only %s is present',
    async (field) => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(
          hitResponse({ [field]: edotDotnetSdkMetric[field] }, telemetrySdkAggregations({}))
        )
        .mockResolvedValueOnce(hitResponse(edotDotnetSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result).toEqual({
        agentName: 'opentelemetry/dotnet/elastic',
        telemetrySdkName: 'opentelemetry',
        telemetrySdkLanguage: 'dotnet',
        runtimeName: '.NET Framework',
        runtimeVersion: '4.8.1',
      });
      expect(search).toHaveBeenCalledTimes(2);
    }
  );

  it('does not run the fallback when range aggregations complete the SDK identity and runtime', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(
        hitResponse(
          { [TELEMETRY_SDK_LANGUAGE]: ['dotnet'] },
          telemetrySdkAggregations({
            name: 'opentelemetry',
            runtime: { name: '.NET Framework', version: '4.8.1' },
          })
        )
      );
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBe('opentelemetry/dotnet');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('preserves the SDK language without inventing an agent name when the fallback finds no metrics', async () => {
    const search: SearchMock = jest
      .fn()
      .mockResolvedValueOnce(
        hitResponse({ [TELEMETRY_SDK_LANGUAGE]: ['dotnet'] }, telemetrySdkAggregations({}))
      )
      .mockResolvedValueOnce(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    const result = await getServiceAgent({ ...baseParams, apmEventClient });

    expect(result.agentName).toBeUndefined();
    expect(result.telemetrySdkLanguage).toBe('dotnet');
    expect(search).toHaveBeenCalledTimes(2);
  });

  describe('when the range has no attributable document (idle OTel service)', () => {
    it('reads the SDK metrics without the processor event filter', async () => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(emptyResponse())
        .mockResolvedValueOnce(hitResponse(edotDotnetSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      await getServiceAgent({ ...baseParams, environment: 'production', apmEventClient });

      expect(getSearchOptions(search, 1)).toEqual({ skipProcessorEventFilter: true });
      const fallbackParams = getSearchParams(search, 1);
      expect(fallbackParams?.apm).toEqual({ events: ['metric'] });
      expect(fallbackParams?.query?.bool?.filter).toEqual(
        expect.arrayContaining([
          { term: { [SERVICE_NAME]: 'my-service' } },
          { exists: { field: TELEMETRY_SDK_NAME } },
          ...environmentQuery('production'),
        ])
      );
    });

    it('resolves the EDOT agent name and runtime from the SDK metrics', async () => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(emptyResponse())
        .mockResolvedValueOnce(hitResponse(edotDotnetSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result).toEqual({
        agentName: 'opentelemetry/dotnet/elastic',
        telemetrySdkName: 'opentelemetry',
        telemetrySdkLanguage: 'dotnet',
        runtimeName: '.NET Framework',
        runtimeVersion: '4.8.1',
      });
    });

    it('resolves the vanilla OTel agent name when there is no distro', async () => {
      const vanillaSdkMetric = { ...edotDotnetSdkMetric, [TELEMETRY_DISTRO_NAME]: [] };
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(emptyResponse())
        .mockResolvedValueOnce(hitResponse(vanillaSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.agentName).toBe('opentelemetry/dotnet');
    });

    // Matches the agent.name the ingest pipeline writes on the service's trace documents.
    it('appends distros other than elastic', async () => {
      const autoInstrumentationSdkMetric = {
        ...edotDotnetSdkMetric,
        [TELEMETRY_DISTRO_NAME]: ['opentelemetry-dotnet-instrumentation'],
      };
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(emptyResponse())
        .mockResolvedValueOnce(hitResponse(autoInstrumentationSdkMetric));
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.agentName).toBe('opentelemetry/dotnet/opentelemetry-dotnet-instrumentation');
    });

    it('appends the distro for a language that is not in the EDOT agent list', async () => {
      const search: SearchMock = jest
        .fn()
        .mockResolvedValueOnce(emptyResponse())
        .mockResolvedValueOnce(
          hitResponse({
            [TELEMETRY_SDK_NAME]: ['opentelemetry'],
            [TELEMETRY_SDK_LANGUAGE]: ['go'],
            [TELEMETRY_DISTRO_NAME]: ['elastic'],
          })
        );
      const apmEventClient = { search } as unknown as APMEventClient;

      const result = await getServiceAgent({ ...baseParams, apmEventClient });

      expect(result.agentName).toBe('opentelemetry/go/elastic');
    });
  });

  it('scopes the query to the selected environment', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    await getServiceAgent({ ...baseParams, environment: 'production', apmEventClient });

    const filters = getSearchParams(search)?.query?.bool?.filter ?? [];
    expect(filters).toEqual(expect.arrayContaining(environmentQuery('production')));
  });

  it('does not add an environment filter for ENVIRONMENT_ALL', async () => {
    const search: SearchMock = jest.fn().mockResolvedValue(emptyResponse());
    const apmEventClient = { search } as unknown as APMEventClient;

    await getServiceAgent({ ...baseParams, apmEventClient });

    const filters = getSearchParams(search)?.query?.bool?.filter ?? [];
    expect(JSON.stringify(filters)).not.toContain(SERVICE_ENVIRONMENT);
  });
});
