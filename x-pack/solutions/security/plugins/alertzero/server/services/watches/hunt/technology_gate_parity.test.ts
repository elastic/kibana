/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ScopedModel } from '@kbn/agent-builder-server';
import type { HuntModels } from './types';
import { huntCoordinator } from './hunt_coordinator';
import { evaluateTechnologyGate } from './common/evaluate_technology_gate';

jest.mock('./common/resolve_index_scope', () => ({ resolveHuntScope: jest.fn() }));
jest.mock('./common/match_hunt_datasets', () => ({
  ...jest.requireActual('./common/match_hunt_datasets'),
  matchDatasetsWithModel: jest.fn(),
}));
jest.mock('./common/load_report_context', () => ({
  ...jest.requireActual('./common/load_report_context'),
  loadReportHuntContext: jest.fn(),
}));
jest.mock('./tier1/hunt_for_threat', () => ({
  ...jest.requireActual('./tier1/hunt_for_threat'),
  huntForThreat: jest.fn(),
}));
jest.mock('./tier2/hunt_behavior', () => ({
  huntBehavior: jest.fn().mockResolvedValue({
    status: 'no_behaviors_found',
    behaviors: [],
    indexed_behaviors: [],
    has_hit: false,
    next_step: 'Lower threshold.',
  }),
}));

const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
const { loadReportHuntContext: mockReport } = jest.requireMock('./common/load_report_context');
const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
const { matchDatasetsWithModel: mockModelMatch } = jest.requireMock('./common/match_hunt_datasets');

const INDEX_PATTERNS = ['logs-*'];
const logger = loggingSystemMock.createLogger();
const esClient = {} as ElasticsearchClient;
const model = {} as ScopedModel;
const allTiers: HuntModels = { efficient: model, balanced: model, frontier: model };

const dataset = (name: string, vendor: string) => ({
  index_pattern: `logs-${name}-*`,
  dataset: name,
  vendor,
  data_streams: [`logs-${name}-default`],
  search_patterns: [`logs-${name}-*`],
});
const visibility = (overrides: Record<string, unknown> = {}) => ({
  plain_index_count: 0,
  alias_count: 0,
  remote_entry: false,
  unparsed_data_stream_count: 0,
  ...overrides,
});
const scopeOf = (overrides: Record<string, unknown> = {}) => ({
  status: 'ok',
  resolution: 'universe',
  index_patterns: INDEX_PATTERNS,
  missing: [],
  report_matches: [],
  actionable_indices: [],
  window: { from: 'now-24h', to: 'now' },
  row_limit: 100,
  discovered: [dataset('endpoint.events.process', 'endpoint'), dataset('aws.cloudtrail', 'aws')],
  visibility: visibility(),
  ...overrides,
});
const technologies = (overrides: Record<string, unknown> = {}) => ({
  status: 'named',
  label: 'Siemens RUGGEDCOM APE1808',
  deviceOnly: true,
  hasNetworkAppliance: false,
  entries: [{ vendor: 'Siemens', product: 'RUGGEDCOM APE1808' }],
  ...overrides,
});
const reportOf = (overrides: Record<string, unknown> = {}) => ({
  iocs: [{ type: 'ip', value: '192.0.2.30' }],
  techniques: [],
  text: 'advisory text '.repeat(100),
  extraction_pending: false,
  already_searched_technique_ids: [],
  pending_technique_ids: [],
  technologies: technologies(),
  categories: ['vulnerability', 'ot-ics'],
  has_technique_behaviors: false,
  adversary_activity: 'potential',
  has_deferred_iocs: false,
  hunted_before: false,
  ...overrides,
});
const tier1Searched = (overrides: Record<string, unknown> = {}) => ({
  status: 'no_environment_hits',
  has_confirmed_hit: false,
  searched_iocs: 1,
  searched_ioc_count: 1,
  searched_techniques: 0,
  resolved_iocs: [{ type: 'ip', value: '192.0.2.30' }],
  resolved_techniques: [],
  time_range: { from: 'now-24h', to: 'now' },
  counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
  hits: [],
  affected_assets: { hosts: [], users: [], services: [] },
  per_index: [],
  ...overrides,
});
const modelAnswers = (status: 'empty' | 'failed' | 'matched', emptyAnswer?: string) =>
  mockModelMatch.mockImplementation(
    async ({ onEmptyAnswer }: { onEmptyAnswer?: (answer: string) => void }) => {
      if (emptyAnswer) onEmptyAnswer?.(emptyAnswer);
      return status === 'matched'
        ? {
            status,
            matches: [dataset('aws.cloudtrail', 'aws')],
            scored: [{ dataset: 'aws.cloudtrail', confidence: 0.9 }],
          }
        : { status };
    }
  );

interface Scenario {
  label: string;
  scope?: Record<string, unknown>;
  report?: Record<string, unknown>;
  tier1?: Record<string, unknown>;
  model?: { status: 'empty' | 'failed' | 'matched'; emptyAnswer?: string };
  models?: HuntModels;
  trigger?: 'manual' | 'scheduled';
  tier2When?: 'on_hits' | 'always' | 'never';
  skips: boolean;
}

const SCENARIOS: Scenario[] = [
  { label: 'an environment with nothing for the technology', skips: true },
  { label: 'the model matched a dataset', model: { status: 'matched' }, skips: false },
  { label: 'the model call failed', model: { status: 'failed' }, skips: false },
  {
    label: 'the model answer meant nothing known',
    model: { status: 'empty', emptyAnswer: 'named_unusable' },
    skips: false,
  },
  { label: 'a manual trigger', trigger: 'manual', skips: false },
  { label: 'tier2_when never', tier2When: 'never', skips: false },
  { label: 'no model at all', models: {}, skips: false },
  { label: 'an already hunted report', report: { hunted_before: true }, skips: false },
  {
    label: 'a report with no answer on adversary activity',
    report: { adversary_activity: undefined },
    skips: false,
  },
  {
    label: 'an advisory with a behavior mapped to ATT&CK',
    report: { has_technique_behaviors: true },
    skips: false,
  },
  { label: 'a report with a short text', report: { text: 'advisory text' }, skips: false },
  {
    label: 'a report of an attack that took place',
    report: { adversary_activity: 'observed' },
    skips: false,
  },
  {
    label: 'a report whose only indicators have not been reviewed yet',
    report: { iocs: [], has_deferred_iocs: true },
    tier1: { status: 'no_searchable_terms', searched_iocs: 0, searched_ioc_count: 0 },
    skips: false,
  },
  {
    label: 'a report that is not device-only',
    report: { technologies: technologies({ deviceOnly: false }) },
    skips: false,
  },
  {
    label: 'a plain index in the data view',
    scope: { visibility: visibility({ plain_index_count: 1 }) },
    skips: false,
  },
  {
    label: 'a dataset that matches the vendor',
    scope: { discovered: [dataset('siemens.ruggedcom', 'siemens')] },
    skips: false,
  },
  {
    label: 'OT telemetry in the environment',
    scope: { discovered: [dataset('zeek.modbus', 'zeek'), dataset('aws.cloudtrail', 'aws')] },
    skips: false,
  },
  {
    label: 'a custom logs dataset',
    scope: { discovered: [dataset('my_dataset', 'my_dataset')] },
    skips: false,
  },
  {
    label: 'an indicator hit',
    tier1: {
      status: 'environment_hits_found',
      has_confirmed_hit: true,
      per_index: [{ index: 'logs-endpoint.events.process-default', count: 2 }],
    },
    skips: false,
  },
  {
    label: 'an IOC search that could not finish',
    tier1: { incomplete: [{ reason: 'search_partial', detail: 'a shard failed' }] },
    skips: false,
  },
  {
    label: 'a report with no indicator to search',
    tier1: { status: 'no_searchable_terms', searched_iocs: 0, searched_ioc_count: 0 },
    skips: true,
  },
  {
    label: 'a report whose indicators were truncated',
    report: { truncated: { iocs: { kept: 1, dropped: 3 } } },
    skips: false,
  },
];

describe('the technology gate route and the coordinator agree on whether to skip', () => {
  beforeEach(() => {
    mockScope.mockReset();
    mockReport.mockReset();
    mockT1.mockReset();
    mockModelMatch.mockReset();
  });

  it.each(SCENARIOS)('$label', async (scenario) => {
    const trigger = scenario.trigger ?? 'scheduled';
    const tier2When = scenario.tier2When ?? 'always';
    const models = scenario.models ?? allTiers;
    mockScope.mockResolvedValue(scopeOf(scenario.scope));
    mockReport.mockResolvedValue(reportOf(scenario.report));
    mockT1.mockResolvedValue(tier1Searched(scenario.tier1));
    modelAnswers(scenario.model?.status ?? 'empty', scenario.model?.emptyAnswer ?? 'named_nothing');

    const coordinator = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      models,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger,
        run_id: 'run-parity',
        report_id: 'report-1',
        tier2_when: tier2When,
      }
    );
    const gate = await evaluateTechnologyGate(
      {
        esClient,
        reportsEsClient: esClient,
        models,
        logger,
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        crossProjectSearch: false,
      },
      { reportId: 'report-1', trigger, tier2When },
      { signal: new AbortController().signal }
    );

    const coordinatorSkips = coordinator.tier2_skipped_reason === 'no_data_for_technology';
    expect({ coordinatorSkips, gateSkips: gate.outcome === 'no_data' }).toEqual({
      coordinatorSkips: scenario.skips,
      gateSkips: scenario.skips,
    });
  });
});

describe('the coordinator with the technology check turned off', () => {
  it('hunts a report it would otherwise skip', async () => {
    mockScope.mockResolvedValue(scopeOf());
    mockReport.mockResolvedValue(reportOf());
    mockT1.mockResolvedValue(tier1Searched());
    modelAnswers('empty', 'named_nothing');
    const run = (technologyGateEnabled?: boolean) =>
      huntCoordinator({ esClient, reportsEsClient: esClient }, allTiers, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-switch',
        report_id: 'report-1',
        technologyGateEnabled,
      });

    expect((await run(true)).tier2_skipped_reason).toBe('no_data_for_technology');
    expect((await run(false)).tier2_skipped_reason).not.toBe('no_data_for_technology');
  });
});

describe('evaluateTechnologyGate', () => {
  const deps = {
    esClient,
    reportsEsClient: esClient,
    models: allTiers,
    logger,
    spaceId: 'default',
    indexPatterns: INDEX_PATTERNS,
    crossProjectSearch: false,
  };
  const params = { reportId: 'report-1', trigger: 'scheduled', tier2When: 'always' } as const;
  const evaluate = (signal = new AbortController().signal) =>
    evaluateTechnologyGate(deps, params, { signal });

  beforeEach(() => {
    mockScope.mockReset().mockResolvedValue(scopeOf());
    mockReport.mockReset().mockResolvedValue(reportOf());
    mockT1.mockReset().mockResolvedValue(tier1Searched());
    mockModelMatch.mockReset();
    modelAnswers('empty', 'named_nothing');
  });

  it('adds the searched window, patterns and indicator count to what it checked', async () => {
    const decision = await evaluate();

    expect(decision).toEqual(
      expect.objectContaining({
        outcome: 'no_data',
        checked: expect.arrayContaining([
          '1 index pattern(s) over now-24h to now, 1 searchable indicator(s)',
        ]),
      })
    );
  });

  it.each([
    ['a manual trigger', { ...params, trigger: 'manual' as const }, {}, {}],
    ['a report that names no technology', params, { technologies: { status: 'none_named' } }, {}],
    ['a report not enriched yet', params, { extraction_pending: true }, {}],
    ['a report with indicators no model reviewed yet', params, { has_deferred_iocs: true }, {}],
    ['a blocked scope', params, {}, { status: 'blocked' }],
    [
      'a data view pattern the identity could not read as a gap',
      params,
      {},
      { index_patterns: [], missing: ['logs-*'] },
    ],
    [
      'an environment that is not fully visible',
      params,
      {},
      { visibility: visibility({ remote_entry: true }) },
    ],
  ])(
    'settles %s as unknown without a search or a model call',
    async (_l, runParams, report, scope) => {
      mockReport.mockResolvedValue(reportOf(report));
      mockScope.mockResolvedValue(scopeOf(scope));

      const decision = await evaluateTechnologyGate(deps, runParams, {
        signal: new AbortController().signal,
      });

      expect(decision.outcome).toBe('unknown');
      expect(mockT1).not.toHaveBeenCalled();
      expect(mockModelMatch).not.toHaveBeenCalled();
    }
  );

  it('is unknown when the deadline passed before the search could be used', async () => {
    const controller = new AbortController();
    mockScope.mockImplementation(async () => {
      controller.abort();
      return scopeOf();
    });

    expect((await evaluate(controller.signal)).outcome).toBe('unknown');
    expect(mockT1).not.toHaveBeenCalled();
  });

  it('is unknown, and asks no model, when the deadline passes during the search', async () => {
    const controller = new AbortController();
    mockT1.mockImplementation(async () => {
      controller.abort();
      return tier1Searched();
    });

    expect((await evaluate(controller.signal)).outcome).toBe('unknown');
    expect(mockModelMatch).not.toHaveBeenCalled();
  });

  it('hands the deadline to the search and the model call', async () => {
    const controller = new AbortController();

    await evaluate(controller.signal);

    expect(mockT1.mock.calls[0][1].signal).toBe(controller.signal);
    expect(mockModelMatch.mock.calls[0][0].signal).toBe(controller.signal);
  });

  it.each([
    ['the report read', () => mockReport.mockRejectedValue(new Error('es down'))],
    ['the scope', () => mockScope.mockRejectedValue(new Error('es down'))],
    ['the search', () => mockT1.mockRejectedValue(new Error('es down'))],
    ['the model call', () => mockModelMatch.mockRejectedValue(new Error('inference down'))],
  ])('is unknown when %s throws', async (_label, fail) => {
    fail();

    expect((await evaluate()).outcome).toBe('unknown');
  });
});
