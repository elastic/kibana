/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { MockedLogger } from '@kbn/logging-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { AgentBuilderTelemetry } from './telemetry_collector';
import { registerTelemetryCollector } from './telemetry_collector';
import { AGENTBUILDER_USAGE_DOMAIN } from './usage_counters';

// Mock the QueryUtils class
jest.mock('./query_utils', () => ({
  QueryUtils: jest.fn().mockImplementation(() => ({
    getCustomToolsMetrics: jest.fn(),
    getCustomAgentsMetrics: jest.fn(),
    getSkillsMetrics: jest.fn(),
    getPluginsCount: jest.fn(),
    getConversationMetrics: jest.fn(),
    getCountersByPrefix: jest.fn(),
    getAllRoundMetrics: jest.fn(),
    getThreadMetrics: jest.fn(),
  })),
  emptyThreadMetrics: jest.requireActual('./query_utils').emptyThreadMetrics,
  isIndexNotFoundError: jest.fn(),
}));

const threadMetrics = {
  total: 12,
  parents_with_threads: 5,
  threads_per_parent: [
    { bucket: '1', count: 2 },
    { bucket: '2-3', count: 2 },
    { bucket: '4-10', count: 1 },
    { bucket: '11+', count: 0 },
  ],
  total_rounds: 40,
  share_of_all_rounds: 0.08,
};

const emptyThreadMetrics = {
  total: 0,
  parents_with_threads: 0,
  threads_per_parent: [
    { bucket: '1', count: 0 },
    { bucket: '2-3', count: 0 },
    { bucket: '4-10', count: 0 },
    { bucket: '11+', count: 0 },
  ],
  total_rounds: 0,
  share_of_all_rounds: 0,
};

describe('telemetry_collector', () => {
  let mockUsageCollection: jest.Mocked<UsageCollectionSetup>;
  let logger: MockedLogger;
  let registeredCollector: any;
  const getThreadsSetting = jest.fn();
  const getUiSettingsClient = jest.fn();

  beforeEach(() => {
    registeredCollector = null;
    getThreadsSetting.mockResolvedValue(true);
    getUiSettingsClient.mockResolvedValue({ get: getThreadsSetting });

    mockUsageCollection = {
      makeUsageCollector: jest.fn().mockImplementation((config) => {
        registeredCollector = config;
        return config;
      }),
      registerCollector: jest.fn(),
    } as unknown as jest.Mocked<UsageCollectionSetup>;

    logger = loggerMock.create();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('registerTelemetryCollector', () => {
    it('does not register collector when usageCollection is undefined', () => {
      registerTelemetryCollector(undefined, logger, getUiSettingsClient);

      expect(logger.debug).toHaveBeenCalledWith(
        'Usage collection not available, skipping telemetry collector registration'
      );
    });

    it('registers collector with correct type', () => {
      registerTelemetryCollector(mockUsageCollection, logger, getUiSettingsClient);

      expect(mockUsageCollection.makeUsageCollector).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'agent_builder',
        })
      );
    });

    it('collector isReady returns true', () => {
      registerTelemetryCollector(mockUsageCollection, logger, getUiSettingsClient);

      expect(registeredCollector.isReady()).toBe(true);
    });

    it('logs info message on successful registration', () => {
      registerTelemetryCollector(mockUsageCollection, logger, getUiSettingsClient);

      expect(logger.info).toHaveBeenCalledWith('Registered telemetry collector for agent_builder');
    });

    it('registers collector with usageCollection', () => {
      registerTelemetryCollector(mockUsageCollection, logger, getUiSettingsClient);

      expect(mockUsageCollection.registerCollector).toHaveBeenCalledWith(registeredCollector);
    });
  });

  describe('schema definition', () => {
    beforeEach(() => {
      registerTelemetryCollector(mockUsageCollection, logger, getUiSettingsClient);
    });

    it('defines custom_tools schema', () => {
      expect(registeredCollector.schema.custom_tools).toBeDefined();
      expect(registeredCollector.schema.custom_tools.total.type).toBe('long');
      expect(registeredCollector.schema.custom_tools.by_type.type).toBe('array');
    });

    it('defines custom_agents schema', () => {
      expect(registeredCollector.schema.custom_agents).toBeDefined();
      expect(registeredCollector.schema.custom_agents.total.type).toBe('long');
    });

    it('defines skills schema', () => {
      expect(registeredCollector.schema.skills).toBeDefined();
      expect(registeredCollector.schema.skills.total.type).toBe('long');
      expect(registeredCollector.schema.skills.custom.type).toBe('long');
      expect(registeredCollector.schema.skills.plugin.type).toBe('long');
    });

    it('defines plugins schema', () => {
      expect(registeredCollector.schema.plugins).toBeDefined();
      expect(registeredCollector.schema.plugins.total.type).toBe('long');
    });

    it('defines skill_invocations schema', () => {
      expect(registeredCollector.schema.skill_invocations).toBeDefined();
      expect(registeredCollector.schema.skill_invocations.total.type).toBe('long');
      expect(registeredCollector.schema.skill_invocations.by_origin.builtin.type).toBe('long');
      expect(registeredCollector.schema.skill_invocations.by_origin.custom.type).toBe('long');
      expect(registeredCollector.schema.skill_invocations.by_origin.plugin.type).toBe('long');
    });

    it('defines plugin_imports schema', () => {
      expect(registeredCollector.schema.plugin_imports).toBeDefined();
      expect(registeredCollector.schema.plugin_imports.total.type).toBe('long');
      expect(registeredCollector.schema.plugin_imports.by_source.url.type).toBe('long');
      expect(registeredCollector.schema.plugin_imports.by_source.upload.type).toBe('long');
    });

    it('defines conversations schema with token breakdown', () => {
      expect(registeredCollector.schema.conversations).toBeDefined();
      expect(registeredCollector.schema.conversations.total.type).toBe('long');
      expect(registeredCollector.schema.conversations.total_rounds.type).toBe('long');
      expect(registeredCollector.schema.conversations.avg_rounds_per_conversation.type).toBe(
        'float'
      );
      expect(registeredCollector.schema.conversations.rounds_distribution.type).toBe('array');
      expect(registeredCollector.schema.conversations.tokens_used.type).toBe('long');
      expect(registeredCollector.schema.conversations.tokens_input.type).toBe('long');
      expect(registeredCollector.schema.conversations.tokens_output.type).toBe('long');
      expect(registeredCollector.schema.conversations.average_tokens_per_conversation.type).toBe(
        'float'
      );
    });

    it('defines daily schema matching conversations schema', () => {
      expect(registeredCollector.schema.daily).toBeDefined();
      expect(registeredCollector.schema.daily.total.type).toBe('long');
      expect(registeredCollector.schema.daily.total_rounds.type).toBe('long');
      expect(registeredCollector.schema.daily.tokens_input.type).toBe('long');
      expect(registeredCollector.schema.daily.tokens_output.type).toBe('long');
    });

    it('defines threads schema with the same block all time and daily', () => {
      const { threads } = registeredCollector.schema;

      expect(threads.enabled.type).toBe('boolean');
      for (const block of [threads.all_time, threads.daily]) {
        expect(block.total.type).toBe('long');
        expect(block.parents_with_threads.type).toBe('long');
        expect(block.threads_per_parent.type).toBe('array');
        expect(block.threads_per_parent.items.bucket.type).toBe('keyword');
        expect(block.threads_per_parent.items.count.type).toBe('long');
        expect(block.total_rounds.type).toBe('long');
        expect(block.share_of_all_rounds.type).toBe('float');
      }
    });

    it('defines query_to_result_time schema', () => {
      expect(registeredCollector.schema.query_to_result_time).toBeDefined();
      expect(registeredCollector.schema.query_to_result_time.p50.type).toBe('long');
      expect(registeredCollector.schema.query_to_result_time.p75.type).toBe('long');
      expect(registeredCollector.schema.query_to_result_time.p90.type).toBe('long');
      expect(registeredCollector.schema.query_to_result_time.p95.type).toBe('long');
      expect(registeredCollector.schema.query_to_result_time.p99.type).toBe('long');
      expect(registeredCollector.schema.query_to_result_time.mean.type).toBe('long');
    });

    it('defines tool_calls schema', () => {
      expect(registeredCollector.schema.tool_calls).toBeDefined();
      expect(registeredCollector.schema.tool_calls.total.type).toBe('long');
      expect(registeredCollector.schema.tool_calls.by_source.default_agent.type).toBe('long');
      expect(registeredCollector.schema.tool_calls.by_source.custom_agent.type).toBe('long');
      expect(registeredCollector.schema.tool_calls.by_source.mcp.type).toBe('long');
      expect(registeredCollector.schema.tool_calls.by_source.api.type).toBe('long');
      expect(registeredCollector.schema.tool_calls.by_source.a2a.type).toBe('long');
    });

    it('defines llm_usage schema', () => {
      expect(registeredCollector.schema.llm_usage).toBeDefined();
      expect(registeredCollector.schema.llm_usage.by_provider.type).toBe('array');
      expect(registeredCollector.schema.llm_usage.by_model.type).toBe('array');
    });

    it('defines errors schema', () => {
      expect(registeredCollector.schema.errors).toBeDefined();
      expect(registeredCollector.schema.errors.total.type).toBe('long');
      expect(registeredCollector.schema.errors.avg_errors_per_conversation.type).toBe('float');
      expect(registeredCollector.schema.errors.total_conversations_with_errors.type).toBe('long');
      expect(registeredCollector.schema.errors.by_type.type).toBe('array');
    });
  });

  describe('fetch function', () => {
    let mockContext: any;
    let mockQueryUtils: any;

    beforeEach(() => {
      // Reset the mock for QueryUtils - using require since jest.mock hoists
      const { QueryUtils } = jest.requireMock('./query_utils');
      mockQueryUtils = {
        getCustomToolsMetrics: jest.fn().mockResolvedValue({
          total: 10,
          by_type: [
            { type: 'esql', count: 5 },
            { type: 'workflow', count: 5 },
          ],
        }),
        getCustomAgentsMetrics: jest.fn().mockResolvedValue(3),
        getSkillsMetrics: jest.fn().mockResolvedValue({
          total: 12,
          custom: 3,
          plugin: 4,
        }),
        getPluginsCount: jest.fn().mockResolvedValue(7),
        getConversationMetrics: jest.fn().mockResolvedValue({
          total: 100,
          total_rounds: 500,
          avg_rounds_per_conversation: 5,
          rounds_distribution: [{ bucket: '1-5', count: 100 }],
          tokens_used: 50000,
          tokens_input: 30000,
          tokens_output: 20000,
          average_tokens_per_conversation: 500,
        }),
        getThreadMetrics: jest.fn().mockResolvedValue(threadMetrics),
        getAllRoundMetrics: jest.fn().mockResolvedValue({
          ttft: {
            p50: 100,
            p75: 200,
            p90: 400,
            p95: 600,
            p99: 800,
            mean: 150,
            total_samples: 1000,
          },
          ttlt: {
            p50: 1000,
            p75: 2000,
            p90: 4000,
            p95: 6000,
            p99: 8000,
            mean: 1500,
            total_samples: 1000,
          },
          byModel: [
            {
              model: 'gpt-4',
              ttlt_p50: 900,
              ttlt_p75: 1200,
              ttlt_p90: 1500,
              ttlt_p95: 2000,
              ttlt_p99: 2500,
              ttlt_mean: 1100,
              ttlt_samples: 100,
              input_tokens: 10000,
              output_tokens: 10000,
              total_tokens: 20000,
              rounds: 100,
              avg_tokens_per_round: 200,
              tool_calls: 15,
            },
          ],
          byAgent: [
            {
              agent_id: 'default',
              p50: 1000,
              p75: 2000,
              p90: 4000,
              p95: 6000,
              p99: 8000,
              mean: 1500,
              total_samples: 300,
            },
          ],
        }),
        getCountersByPrefix: jest.fn().mockImplementation((domain, prefix) => {
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_query_to_result_time_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_query_to_result_time_<1s`, 50],
                [`${AGENTBUILDER_USAGE_DOMAIN}_query_to_result_time_1-5s`, 30],
              ])
            );
          }
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_tool_call_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_tool_call_default_agent`, 100],
                [`${AGENTBUILDER_USAGE_DOMAIN}_tool_call_custom_agent`, 50],
                [`${AGENTBUILDER_USAGE_DOMAIN}_tool_call_mcp`, 25],
                [`${AGENTBUILDER_USAGE_DOMAIN}_tool_call_api`, 10],
                [`${AGENTBUILDER_USAGE_DOMAIN}_tool_call_a2a`, 5],
              ])
            );
          }
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_builtin`, 10],
                [`${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_custom`, 20],
                [`${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_plugin`, 5],
              ])
            );
          }
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_url`, 3],
                [`${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_upload`, 7],
              ])
            );
          }
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_openai`, 80],
                [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_bedrock`, 20],
              ])
            );
          }
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_llm_model_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_llm_model_gpt-4`, 60],
                [`${AGENTBUILDER_USAGE_DOMAIN}_llm_model_claude-3`, 40],
              ])
            );
          }
          if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_error_`) {
            return Promise.resolve(
              new Map([
                [`${AGENTBUILDER_USAGE_DOMAIN}_error_total`, 15],
                [`${AGENTBUILDER_USAGE_DOMAIN}_error_conversations_with_errors`, 10],
                [`${AGENTBUILDER_USAGE_DOMAIN}_error_by_type_badRequest`, 8],
                [`${AGENTBUILDER_USAGE_DOMAIN}_error_by_type_internalError`, 7],
              ])
            );
          }
          return Promise.resolve(new Map());
        }),
      };
      QueryUtils.mockImplementation(() => mockQueryUtils);

      mockContext = {
        esClient: {},
        soClient: {},
      };

      registerTelemetryCollector(mockUsageCollection, logger, getUiSettingsClient);
    });

    it('fetches and returns telemetry data', async () => {
      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.custom_tools).toEqual({
        total: 10,
        by_type: [
          { type: 'esql', count: 5 },
          { type: 'workflow', count: 5 },
        ],
      });

      expect(result.custom_agents).toEqual({ total: 3 });

      expect(result.skills).toEqual({
        total: 12,
        custom: 3,
        plugin: 4,
      });
      expect(result.plugins).toEqual({ total: 7 });
      expect(result.skill_invocations).toEqual({
        total: 35,
        by_origin: {
          builtin: 10,
          custom: 20,
          plugin: 5,
        },
      });
      expect(result.plugin_imports).toEqual({
        total: 10,
        by_source: {
          url: 3,
          upload: 7,
        },
      });

      expect(result.conversations).toEqual({
        total: 100,
        total_rounds: 500,
        avg_rounds_per_conversation: 5,
        rounds_distribution: [{ bucket: '1-5', count: 100 }],
        tokens_used: 50000,
        tokens_input: 30000,
        tokens_output: 20000,
        average_tokens_per_conversation: 500,
      });

      expect(result.daily).toEqual({
        total: 100,
        total_rounds: 500,
        avg_rounds_per_conversation: 5,
        rounds_distribution: [{ bucket: '1-5', count: 100 }],
        tokens_used: 50000,
        tokens_input: 30000,
        tokens_output: 20000,
        average_tokens_per_conversation: 500,
      });

      expect(result.query_to_result_time).toEqual({
        p50: 1000,
        p75: 2000,
        p90: 4000,
        p95: 6000,
        p99: 8000,
        mean: 1500,
      });

      expect(result.tokens_by_model).toEqual([
        {
          model: 'gpt-4',
          total_tokens: 20000,
          avg_tokens_per_round: 200,
          sample_count: 100,
        },
      ]);

      expect(result.query_to_result_time_by_model).toEqual([
        {
          model: 'gpt-4',
          p50: 900,
          p75: 1200,
          p90: 1500,
          p95: 2000,
          p99: 2500,
          mean: 1100,
          total_samples: 100,
          sample_count: 100,
        },
      ]);

      expect(result.query_to_result_time_by_agent_type).toEqual([
        {
          agent_id: 'default',
          p50: 1000,
          p75: 2000,
          p90: 4000,
          p95: 6000,
          p99: 8000,
          mean: 1500,
          total_samples: 300,
          sample_count: 300,
        },
      ]);

      expect(result.tool_calls_by_model).toEqual([
        {
          model: 'gpt-4',
          count: 15,
        },
      ]);

      expect(result.tool_calls).toEqual({
        total: 190, // 100 + 50 + 25 + 10 + 5
        by_source: {
          default_agent: 100,
          custom_agent: 50,
          mcp: 25,
          api: 10,
          a2a: 5,
        },
      });

      expect(result.llm_usage.by_provider).toEqual([
        { provider: 'openai', count: 80 },
        { provider: 'bedrock', count: 20 },
      ]);

      expect(result.llm_usage.by_model).toEqual([
        { model: 'gpt-4', count: 60 },
        { model: 'claude-3', count: 40 },
      ]);

      expect(result.errors).toEqual({
        total: 15,
        avg_errors_per_conversation: 1.5,
        total_conversations_with_errors: 10,
        by_type: [
          { type: 'badRequest', count: 8 },
          { type: 'internalError', count: 7 },
        ],
      });

      expect(mockQueryUtils.getSkillsMetrics).toHaveBeenCalledTimes(1);
      expect(mockQueryUtils.getPluginsCount).toHaveBeenCalledTimes(1);
      expect(mockQueryUtils.getCountersByPrefix).toHaveBeenCalledWith(
        AGENTBUILDER_USAGE_DOMAIN,
        `${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_`
      );
      expect(mockQueryUtils.getCountersByPrefix).toHaveBeenCalledWith(
        AGENTBUILDER_USAGE_DOMAIN,
        `${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_`
      );
    });

    it('reports threads all time and for the last 24h, with the setting of the default space', async () => {
      const daily = { ...threadMetrics, total: 3 };
      mockQueryUtils.getThreadMetrics.mockImplementation(async (dateFilter?: { gte: string }) =>
        dateFilter ? daily : threadMetrics
      );

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.threads).toEqual({ enabled: true, all_time: threadMetrics, daily });
      expect(getUiSettingsClient).toHaveBeenCalledWith(mockContext.soClient);
      expect(getThreadsSetting).toHaveBeenCalledWith('agentBuilder:threads');
      expect(mockQueryUtils.getThreadMetrics).toHaveBeenCalledWith();
      expect(mockQueryUtils.getThreadMetrics).toHaveBeenCalledWith({
        gte: expect.any(String),
      });
    });

    it('reports threads as off when the setting is off', async () => {
      getThreadsSetting.mockResolvedValue(false);

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.threads.enabled).toBe(false);
    });

    it('maps skill_invocation and plugin_import usage counters into telemetry', async () => {
      mockQueryUtils.getSkillsMetrics.mockResolvedValue({
        total: 4,
        custom: 1,
        plugin: 1,
      });
      mockQueryUtils.getPluginsCount.mockResolvedValue(2);
      mockQueryUtils.getCountersByPrefix.mockImplementation((_domain: string, prefix: string) => {
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_builtin`, 1],
              [`${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_custom`, 2],
              [`${AGENTBUILDER_USAGE_DOMAIN}_skill_invocation_plugin`, 3],
            ])
          );
        }
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_url`, 4],
              [`${AGENTBUILDER_USAGE_DOMAIN}_plugin_import_upload`, 1],
            ])
          );
        }
        return Promise.resolve(new Map());
      });

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.skills).toEqual({
        total: 4,
        custom: 1,
        plugin: 1,
      });
      expect(result.plugins).toEqual({ total: 2 });
      expect(result.skill_invocations).toEqual({
        total: 6,
        by_origin: { builtin: 1, custom: 2, plugin: 3 },
      });
      expect(result.plugin_imports).toEqual({
        total: 5,
        by_source: { url: 4, upload: 1 },
      });
    });

    it('returns default values when fetch throws error', async () => {
      mockQueryUtils.getCustomToolsMetrics.mockRejectedValue(new Error('Fetch error'));

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(logger.error).toHaveBeenCalledWith('Failed to collect telemetry: Fetch error');

      const emptyConversationMetrics = {
        total: 0,
        total_rounds: 0,
        avg_rounds_per_conversation: 0,
        rounds_distribution: [],
        tokens_used: 0,
        tokens_input: 0,
        tokens_output: 0,
        average_tokens_per_conversation: 0,
      };
      expect(result).toEqual({
        custom_tools: { total: 0, by_type: [] },
        custom_agents: { total: 0 },
        skills: { total: 0, custom: 0, plugin: 0 },
        plugins: { total: 0 },
        skill_invocations: {
          total: 0,
          by_origin: {
            builtin: 0,
            custom: 0,
            plugin: 0,
          },
        },
        plugin_imports: {
          total: 0,
          by_source: {
            url: 0,
            upload: 0,
          },
        },
        conversations: emptyConversationMetrics,
        daily: emptyConversationMetrics,
        threads: { enabled: false, all_time: emptyThreadMetrics, daily: emptyThreadMetrics },
        query_to_result_time: {
          p50: 0,
          p75: 0,
          p90: 0,
          p95: 0,
          p99: 0,
          mean: 0,
        },
        time_to_first_token: {
          p50: 0,
          p75: 0,
          p90: 0,
          p95: 0,
          p99: 0,
          mean: 0,
          total_samples: 0,
        },
        tokens_by_model: [],
        query_to_result_time_by_model: [],
        query_to_result_time_by_agent_type: [],
        tool_calls_by_model: [],
        tool_calls: {
          total: 0,
          by_source: {
            default_agent: 0,
            custom_agent: 0,
            mcp: 0,
            api: 0,
            a2a: 0,
          },
        },
        llm_usage: {
          by_provider: [],
          by_model: [],
        },
        errors: {
          total: 0,
          avg_errors_per_conversation: 0,
          total_conversations_with_errors: 0,
          by_type: [],
        },
      });
    });

    it('filters out zero-count LLM providers', async () => {
      mockQueryUtils.getCountersByPrefix.mockImplementation((domain: string, prefix: string) => {
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_openai`, 80],
              [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_unused`, 0],
            ])
          );
        }
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_llm_model_`) {
          return Promise.resolve(new Map());
        }
        return Promise.resolve(new Map());
      });

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.llm_usage.by_provider).toEqual([{ provider: 'openai', count: 80 }]);
    });

    it('sorts LLM providers by count descending', async () => {
      mockQueryUtils.getCountersByPrefix.mockImplementation((domain: string, prefix: string) => {
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_least`, 10],
              [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_most`, 100],
              [`${AGENTBUILDER_USAGE_DOMAIN}_llm_provider_middle`, 50],
            ])
          );
        }
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_llm_model_`) {
          return Promise.resolve(new Map());
        }
        return Promise.resolve(new Map());
      });

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.llm_usage.by_provider).toEqual([
        { provider: 'most', count: 100 },
        { provider: 'middle', count: 50 },
        { provider: 'least', count: 10 },
      ]);
    });

    it('sorts error types by count descending', async () => {
      mockQueryUtils.getCountersByPrefix.mockImplementation((domain: string, prefix: string) => {
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_error_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_total`, 30],
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_conversations_with_errors`, 20],
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_by_type_least`, 5],
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_by_type_most`, 20],
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_by_type_middle`, 10],
            ])
          );
        }
        return Promise.resolve(new Map());
      });

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.errors.by_type).toEqual([
        { type: 'most', count: 20 },
        { type: 'middle', count: 10 },
        { type: 'least', count: 5 },
      ]);
    });

    it('calculates avg_errors_per_conversation correctly', async () => {
      mockQueryUtils.getCountersByPrefix.mockImplementation((domain: string, prefix: string) => {
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_error_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_total`, 30],
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_conversations_with_errors`, 10],
            ])
          );
        }
        return Promise.resolve(new Map());
      });

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.errors.avg_errors_per_conversation).toBe(3); // 30 / 10
    });

    it('returns 0 for avg_errors_per_conversation when no conversations have errors', async () => {
      mockQueryUtils.getCountersByPrefix.mockImplementation((domain: string, prefix: string) => {
        if (prefix === `${AGENTBUILDER_USAGE_DOMAIN}_error_`) {
          return Promise.resolve(
            new Map([
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_total`, 0],
              [`${AGENTBUILDER_USAGE_DOMAIN}_error_conversations_with_errors`, 0],
            ])
          );
        }
        return Promise.resolve(new Map());
      });

      const result: AgentBuilderTelemetry = await registeredCollector.fetch(mockContext);

      expect(result.errors.avg_errors_per_conversation).toBe(0);
    });
  });
});
