/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ScopedModel } from '@kbn/agent-builder-server';
import { HuntBehaviorArticleContext } from '@kbn/alertzero-common';
import type { HuntModels } from './types';
import type { HuntForThreatServiceResult } from './tier1/types';
import { buildTier1Result } from './tier1/tier1_result_fixtures';
import { huntCoordinator } from './hunt_coordinator';
import { buildHuntHeadline, buildHuntNarrative } from './common/build_hunt_narrative';
import type { HuntCoordinatorParams } from './hunt_coordinator';
import { SUMMARIZE_HIT_SOURCE_FIELDS } from './common/summarize_hit';
import { MAX_SKIP_DETAIL_LENGTH } from './common/write_hunt_evidence';

/** The universe the routes hand the coordinator: the space's default data view. */
const INDEX_PATTERNS = ['logs-*', 'filebeat-*', '-*elastic-cloud-logs-*'];

/** Stage 1's answer: one universe, the CloudTrail dataset matched by the report, nothing actionable. */
const okScope = {
  status: 'ok',
  resolution: 'universe',
  index_patterns: INDEX_PATTERNS,
  missing: [],
  discovered: [],
  report_matches: ['logs-aws.cloudtrail-*'],
  actionable_indices: [],
  window: { from: 'now-24h', to: 'now' },
  row_limit: 100,
};

const allTiers = (model: ScopedModel): HuntModels => ({
  efficient: model,
  balanced: model,
  frontier: model,
});

jest.mock('./common/resolve_index_scope', () => ({
  resolveHuntScope: jest.fn(),
}));

jest.mock('./common/match_hunt_datasets', () => ({
  ...jest.requireActual('./common/match_hunt_datasets'),
  matchDatasetsWithModel: jest.fn().mockResolvedValue({ status: 'empty' }),
}));

jest.mock('./common/load_report_context', () => ({
  loadReportHuntContext: jest.fn().mockResolvedValue({
    iocs: [{ type: 'ip', value: '192.0.2.30' }],
    techniques: ['T1078.004'],
    text: 'report body text',
    extraction_pending: false,
  }),
}));

jest.mock('./tier1/hunt_for_threat', () => ({
  ...jest.requireActual('./tier1/hunt_for_threat'),
  huntForThreat: jest.fn().mockResolvedValue(
    jest.requireActual('./tier1/tier1_result_fixtures').buildTier1Result({
      iocs: [{ type: 'ip', value: '192.0.2.30' }],
      searchedIocCount: 1,
    })
  ),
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

/** Stage 1's answer when nothing in the universe is visible to this hunt. */
const blockedScope = (resolution: string): Record<string, unknown> => ({
  status: 'blocked',
  resolution,
  index_patterns: [],
  missing: INDEX_PATTERNS.filter((pattern) => !pattern.startsWith('-')),
  discovered: [],
  report_matches: [],
  actionable_indices: [],
  window: { from: 'now-24h', to: 'now' },
  row_limit: 100,
});

const logger = loggingSystemMock.createLogger();

const esClient = {} as ElasticsearchClient;

describe('huntCoordinator', () => {
  beforeEach(() => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    mockScope.mockReset();
    mockScope.mockResolvedValue(okScope);
  });

  it('returns tier1_only with skip reason when no hits and tier2_when=on_hits', async () => {
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-1',
      tier2_when: 'on_hits',
    });
    expect(result.status).toBe('tier1_only');
    expect(result.tier2_skipped_reason).toBe('no_environment_hits');
    expect(result.has_confirmed_hit).toBe(false);
    expect(result.completed_successfully).toBe(true);
  });

  it('defaults tier2_when to always so a no-hit run still attempts Behavior Hunt', async () => {
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-default-always',
      text: 'report text',
    });
    expect(result.tier2_skipped_reason).toBe('no_inference');
    expect(result.has_confirmed_hit).toBe(false);
  });

  it('returns tier1_only with no_inference when model absent but hits present', async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    mockT1.mockResolvedValueOnce({
      status: 'environment_hits_found',
      has_confirmed_hit: true,
      searched_iocs: 1,
      searched_ioc_count: 1,
      searched_techniques: 0,
      resolved_iocs: [{ type: 'ip', value: '1.2.3.4' }],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: { total_hits: 5, returned_hits: 5, affected_hosts: 1, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [{ name: 'host-1', hit_count: 5 }], users: [], services: [] },
      per_index: [],
    });

    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-2',
      text: 'some report text',
    });
    expect(result.status).toBe('tier1_only');
    expect(result.tier2_skipped_reason).toBe('no_inference');
    // Tier 1 searched, so a caller could be forgiven for reading this as a complete
    // run — and that is the trap. Tier 2 was requested and never ran, so the report's
    // behavioral techniques were not hunted at all. Configuring a connector is all it
    // takes for the next run to cover them, so the report has to stay eligible.
    expect(result.completeness).toBe('incomplete_retryable');
    expect(result.completed_successfully).toBe(false);
  });

  describe('model tiers', () => {
    const tier1Hit = () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      mockT1.mockResolvedValueOnce({
        status: 'environment_hits_found',
        has_confirmed_hit: true,
        searched_iocs: 1,
        searched_ioc_count: 1,
        searched_techniques: 0,
        resolved_iocs: [{ type: 'ip', value: '1.2.3.4' }],
        resolved_techniques: [],
        time_range: { from: 'now-24h', to: 'now' },
        counts: { total_hits: 5, returned_hits: 5, affected_hosts: 1, affected_users: 0 },
        hits: [],
        affected_assets: { hosts: [{ name: 'host-1', hit_count: 5 }], users: [], services: [] },
        per_index: [],
      });
    };
    const model = {} as ScopedModel;
    const run = (models: HuntModels, runId: string) =>
      huntCoordinator({ esClient, reportsEsClient: esClient }, models, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: runId,
        text: 'some report text',
      });

    it.each([
      ['frontier', { efficient: model }, ['frontier'], 'the Frontier tier'],
      ['frontier', { efficient: model, balanced: model }, ['frontier'], 'the Frontier tier'],
    ] as Array<[string, HuntModels, string[], string]>)(
      'skips Behavior Hunt as no_inference and names the tier when %s is unavailable',
      async (_label, models, missing, phrase) => {
        tier1Hit();

        const result = await run(models, 'run-tier-missing');

        expect(result.tier2_skipped_reason).toBe('no_inference');
        expect(result.unavailable_model_tiers).toEqual(missing);
        expect(result.message).toContain(phrase);
        expect(result.next_step).toContain(phrase);
        expect(result.narrative).toContain(phrase.replace('the ', ''));
        // Still retryable: configuring the tier is all the next run needs.
        expect(result.completeness).toBe('incomplete_retryable');
      }
    );

    it('still runs Behavior Hunt when only the efficient tier is unavailable, and reports it', async () => {
      tier1Hit();

      const result = await run({ frontier: model }, 'run-no-efficient');

      expect(result.tier2_skipped_reason).not.toBe('no_inference');
      expect(result.unavailable_model_tiers).toEqual(['efficient']);
    });

    it('reports no unavailable tiers when every tier resolved', async () => {
      tier1Hit();

      const result = await run(allTiers(model), 'run-all-tiers');

      expect(result).not.toHaveProperty('unavailable_model_tiers');
    });
  });

  describe('which tier each consumer runs on', () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const { matchDatasetsWithModel: mockModelMatch } = jest.requireMock(
      './common/match_hunt_datasets'
    );

    // A different object per tier, so a consumer wired to the wrong tier fails here. Every other
    // test hands all three tiers the same object and could not tell.
    const recommendationsInvoke = jest.fn().mockResolvedValue({ recommendations: [] });
    const withStructuredOutput = jest.fn(() => ({ invoke: recommendationsInvoke }));
    const efficient = { chatModel: { withStructuredOutput } } as unknown as ScopedModel;
    const balanced = { tier: 'balanced' } as unknown as ScopedModel;
    const frontier = { tier: 'frontier' } as unknown as ScopedModel;
    const models: HuntModels = { efficient, balanced, frontier };

    const oktaDataset = {
      index_pattern: 'logs-okta.system-*',
      dataset: 'okta.system',
      vendor: 'okta',
      data_streams: ['logs-okta.system-default'],
      search_patterns: ['logs-okta.system-*'],
    };
    const tier1 = (hit: boolean) => ({
      status: hit ? 'environment_hits_found' : 'no_environment_hits',
      has_confirmed_hit: hit,
      searched_iocs: 1,
      searched_ioc_count: 1,
      searched_techniques: 0,
      resolved_iocs: [{ type: 'ip', value: '192.0.2.30' }],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: { total_hits: hit ? 2 : 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: hit ? [{ index: 'logs-okta.system-default', hit_count: 2, required: true }] : [],
    });
    const run = (runId: string) =>
      huntCoordinator({ esClient, reportsEsClient: esClient }, models, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: runId,
        tier2_when: 'always',
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        text: 'report text',
      });

    beforeEach(() => {
      mockT2.mockClear();
      mockModelMatch.mockClear();
      withStructuredOutput.mockClear();
    });

    it('runs dataset matching on the efficient model', async () => {
      mockScope.mockResolvedValueOnce({
        ...okScope,
        report_matches: [],
        discovered: [oktaDataset],
      });
      mockT1.mockResolvedValueOnce(tier1(false));

      await run('run-tier-dataset-match');

      expect(mockModelMatch).toHaveBeenCalledTimes(1);
      expect(mockModelMatch.mock.calls[0][0].model).toBe(efficient);
    });

    it('runs both Behavior Hunt jobs, extraction and ES|QL generation, on the frontier model', async () => {
      mockT1.mockResolvedValueOnce(tier1(false));

      await run('run-tier-tier2');

      expect(mockT2).toHaveBeenCalledTimes(1);
      expect(mockT2.mock.calls[0][0].extraction).toBe(frontier);
      expect(mockT2.mock.calls[0][0].esql).toBe(frontier);
      expect(mockT2.mock.calls[0][0].esql).not.toBe(balanced);
    });

    it('still runs Behavior Hunt when only the balanced tier is unavailable, since no job runs on it', async () => {
      mockT1.mockResolvedValueOnce(tier1(false));

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        { efficient, frontier },
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-tier-no-balanced',
          tier2_when: 'always',
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          text: 'report text',
        }
      );

      expect(mockT2).toHaveBeenCalledTimes(1);
      expect(result.tier2_skipped_reason).not.toBe('no_inference');
      expect(result).not.toHaveProperty('unavailable_model_tiers');
    });

    it('writes recommendations on the efficient model', async () => {
      mockT1.mockResolvedValueOnce(tier1(true));

      await run('run-tier-recommendations');

      expect(withStructuredOutput).toHaveBeenCalledTimes(1);
      expect(recommendationsInvoke).toHaveBeenCalled();
    });

    describe('when the efficient tier is missing and Behavior Hunt is otherwise reachable', () => {
      const withoutEfficient: HuntModels = { frontier };
      const runWithoutEfficient = (runId: string) =>
        huntCoordinator({ esClient, reportsEsClient: esClient }, withoutEfficient, logger, {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: runId,
          tier2_when: 'always',
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          text: 'report text',
        });
      const nothingElsePointsAnywhere = () => {
        mockScope.mockResolvedValueOnce({
          ...okScope,
          report_matches: [],
          actionable_indices: [],
          discovered: [oktaDataset],
        });
        mockT1.mockResolvedValueOnce(tier1(false));
      };

      it('stays retryable as no_inference, naming the Efficient tier, instead of retiring the report', async () => {
        nothingElsePointsAnywhere();

        const result = await runWithoutEfficient('run-no-efficient-no-targets');

        // Choosing a dataset by model is the last signal, and it never ran, so "no targets" says
        // nothing about this report. It must not read as the deterministic no_tier2_targets.
        expect(mockModelMatch).not.toHaveBeenCalled();
        expect(mockT2).not.toHaveBeenCalled();
        expect(result.tier2_skipped_reason).toBe('no_inference');
        expect(result.unavailable_model_tiers).toEqual(['efficient']);
        expect(result.message).toContain('Efficient tier');
        expect(result.next_step).toContain('Efficient tier');
        expect(result.next_step).not.toContain('matched no dataset');
        expect(result.narrative).toContain('Efficient tier had no model to choose where to hunt');
        expect(result.completeness).toBe('incomplete_retryable');
        expect(result.completed_successfully).toBe(false);
      });

      it('retires as no_tier2_targets when the cyber model chose where to hunt and found nothing', async () => {
        nothingElsePointsAnywhere();
        const cyber = {
          chatModel: { withStructuredOutput },
          connector: { connectorId: 'daybreak', metadata: {} },
        } as unknown as ScopedModel;

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          { frontier, cyber },
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'scheduled',
            run_id: 'run-cyber-no-targets',
            tier2_when: 'always',
            iocs: [{ type: 'ip', value: '192.0.2.30' }],
            text: 'report text',
          }
        );

        expect(mockModelMatch.mock.calls[0][0].model).toBe(cyber);
        expect(result.tier2_skipped_reason).toBe('no_tier2_targets');
        expect(result.completeness).toBe('complete');
      });

      it('does not report Efficient as unavailable when the cyber model covers it', async () => {
        mockT1.mockResolvedValueOnce(tier1(false));
        const cyber = {
          chatModel: { withStructuredOutput },
          connector: { connectorId: 'daybreak', metadata: {} },
        } as unknown as ScopedModel;

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          { frontier, cyber },
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'scheduled',
            run_id: 'run-cyber-tier2',
            tier2_when: 'always',
            iocs: [{ type: 'ip', value: '192.0.2.30' }],
            text: 'report text',
          }
        );

        expect(mockT2.mock.calls[0][0].extraction).toBe(cyber);
        expect(result.unavailable_model_tiers).toBeUndefined();
      });

      it('still skips as no_tier2_targets, and completes, when the efficient model ran and found nothing', async () => {
        nothingElsePointsAnywhere();

        const result = await run('run-efficient-found-nothing');

        expect(mockModelMatch).toHaveBeenCalledTimes(1);
        expect(result.tier2_skipped_reason).toBe('no_tier2_targets');
        expect(result.completeness).toBe('complete');
        expect(result.completed_successfully).toBe(true);
      });

      it('stays retryable as no_inference when the efficient model was asked and the call failed', async () => {
        nothingElsePointsAnywhere();
        mockModelMatch.mockResolvedValueOnce({ status: 'failed', message: 'connector down' });

        const result = await run('run-efficient-match-failed');

        expect(mockModelMatch).toHaveBeenCalledTimes(1);
        expect(result.tier2_skipped_reason).toBe('no_inference');
        expect(result.tier2_skip_detail).toBe('connector down');
        expect(result.completeness).toBe('incomplete_retryable');
        expect(result.completed_successfully).toBe(false);
        expect(result.message).toContain('dataset-match model call failed');
        expect(result.narrative).toContain('the model call that chooses where to hunt failed');
        expect(result.narrative).not.toContain('Efficient tier had no model');
      });

      it('stays retryable as no_inference when the cyber model was asked and the call failed', async () => {
        nothingElsePointsAnywhere();
        mockModelMatch.mockResolvedValueOnce({ status: 'failed', message: 'template rejected' });
        const cyber = {
          chatModel: { withStructuredOutput },
          connector: { connectorId: 'daybreak', metadata: {} },
        } as unknown as ScopedModel;

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          { frontier, cyber },
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'scheduled',
            run_id: 'run-cyber-match-failed',
            tier2_when: 'always',
            iocs: [{ type: 'ip', value: '192.0.2.30' }],
            text: 'report text',
          }
        );

        expect(mockModelMatch.mock.calls[0][0].model).toBe(cyber);
        expect(result.tier2_skipped_reason).toBe('no_inference');
        expect(result.tier2_skip_detail).toBe('template rejected');
        expect(result.completeness).toBe('incomplete_retryable');
        expect(result.completed_successfully).toBe(false);
      });

      it('still hunts other targets and completes when the match call failed but process telemetry is in scope', async () => {
        mockScope.mockResolvedValueOnce({
          ...okScope,
          report_matches: [],
          actionable_indices: ['logs-endpoint.events.process-default*'],
          discovered: [oktaDataset],
        });
        mockT1.mockResolvedValueOnce(tier1(false));
        mockModelMatch.mockResolvedValueOnce({ status: 'failed', message: 'connector down' });

        const result = await run('run-match-failed-has-actionable');

        expect(mockModelMatch).toHaveBeenCalledTimes(1);
        expect(mockT2).toHaveBeenCalledTimes(1);
        expect(result.tier2_skipped_reason).toBeUndefined();
        expect(result.tier2_skip_detail).toBeUndefined();
        expect(result.completeness).toBe('complete');
        expect(result.completed_successfully).toBe(true);
      });

      it.each([
        [
          'the report matched a dataset',
          () => {
            mockT1.mockResolvedValueOnce(tier1(false));
          },
        ],
        [
          'IOC Hunt hit an index',
          () => {
            mockScope.mockResolvedValueOnce({ ...okScope, report_matches: [] });
            mockT1.mockResolvedValueOnce(tier1(true));
          },
        ],
        [
          'the universe carries process telemetry',
          () => {
            mockScope.mockResolvedValueOnce({
              ...okScope,
              report_matches: [],
              actionable_indices: ['logs-endpoint.events.process-default*'],
            });
            mockT1.mockResolvedValueOnce(tier1(false));
          },
        ],
      ])(
        'does not block Behavior Hunt when %s, since the model was not needed',
        async (_label, arrange) => {
          arrange();

          const result = await runWithoutEfficient('run-no-efficient-has-targets');

          expect(mockT2).toHaveBeenCalledTimes(1);
          expect(result.tier2_skipped_reason).not.toBe('no_inference');
          // The run is narrower than it could be, and says so.
          expect(result.unavailable_model_tiers).toEqual(['efficient']);
        }
      );
    });

    it('still writes recommendations from the template when only the efficient tier is missing', async () => {
      mockT1.mockResolvedValueOnce(tier1(true));

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        { frontier },
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-tier-template',
          tier2_when: 'always',
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          text: 'report text',
        }
      );

      expect(withStructuredOutput).not.toHaveBeenCalled();
      expect(result.completed_successfully).toBe(true);
    });
  });

  it('returns tier1_only when text is absent', async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    mockT1.mockResolvedValueOnce({
      status: 'environment_hits_found',
      has_confirmed_hit: true,
      searched_iocs: 1,
      searched_ioc_count: 1,
      searched_techniques: 0,
      resolved_iocs: [],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: { total_hits: 1, returned_hits: 1, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [],
    });

    const mockModels = allTiers({} as ScopedModel);
    const result = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-3',
        // no text
      }
    );
    expect(result.tier2_skipped_reason).toBe('no_report_text');
  });

  it("hands scope resolution the caller's universe, and no technology or model", async () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-5',
    });
    expect(mockScope).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: 'default', indexPatterns: INDEX_PATTERNS })
    );
    expect(mockScope.mock.calls[0][0]).not.toHaveProperty('technology');
    expect(mockScope.mock.calls[0][0]).not.toHaveProperty('model');
  });

  it('reports the actionable indices the scope named, and never a technologies list', async () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    mockScope.mockResolvedValueOnce({
      ...okScope,
      actionable_indices: ['logs-endpoint.events.process-default*'],
    });
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-6',
    });
    expect(result.actionable_indices).toEqual(['logs-endpoint.events.process-default*']);
    expect(result).not.toHaveProperty('technologies');
  });

  it('derives the Investigation headline and narrative from the outcome, naming the report', async () => {
    const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
    mockLoad.mockResolvedValueOnce({
      iocs: [{ type: 'ip', value: '192.0.2.30' }],
      techniques: ['T1078.004'],
      text: 'report body text',
      title: 'CloudTrail retrospective',
    });

    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-narrative',
      report_id: 'rpt-1',
      tier2_when: 'on_hits',
    });

    expect(result.headline).toBe(
      'no confirmed hits: IOC Hunt found no matches; Behavior Hunt skipped'
    );
    expect(result.narrative).toContain(
      '### Hunt Watch found no confirmed hits\n\nHunt Watch found no confirmed hits for threat report **"CloudTrail retrospective"** (`rpt-1`).'
    );
    expect(result.narrative).toContain(
      '- **Indices:** `logs-*`, `filebeat-*` and `-*elastic-cloud-logs-*`'
    );
    expect(result.narrative).toContain(
      "- **Behavior Hunt targets:** `logs-aws.cloudtrail-*` (from the report's vendor or product)"
    );
    expect(result.narrative).not.toMatch(/technolog/i);
    expect(result.narrative).toContain('only escalates to Behavior Hunt on a hit');
    expect(result.narrative).toContain('_Hunt run `run-narrative`._');
  });

  it('reports the index patterns the scope resolved to', async () => {
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-6-patterns',
    });
    expect(result.index_patterns).toEqual(INDEX_PATTERNS);
  });

  it('reports the stage 2 union with its sources, and hands it to huntBehavior as allowed_indices', async () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockScope.mockResolvedValueOnce({
      ...okScope,
      actionable_indices: ['logs-endpoint.events.process-default*'],
    });
    const mockModels = allTiers({} as ScopedModel);

    const result = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-tier2-targets',
        text: 'report text',
      }
    );

    expect(result.index_patterns).toEqual(INDEX_PATTERNS);
    expect(result.tier2_targets).toEqual([
      'logs-aws.cloudtrail-*',
      'logs-endpoint.events.process-default*',
    ]);
    expect(result.tier2_target_sources).toEqual(['report_match', 'actionable']);
    expect(mockT2).toHaveBeenCalledWith(
      { extraction: mockModels.frontier, esql: mockModels.frontier },
      logger,
      expect.objectContaining({
        allowed_indices: ['logs-aws.cloudtrail-*', 'logs-endpoint.events.process-default*'],
      }),
      esClient,
      undefined
    );
  });

  it('widens what Tier 2 may read to linked projects when cross-project search is on', async () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockScope.mockClear();
    mockScope.mockResolvedValueOnce({
      ...okScope,
      actionable_indices: ['logs-endpoint.events.process-default*'],
    });
    const mockModels = allTiers({} as ScopedModel);

    await huntCoordinator({ esClient, reportsEsClient: esClient }, mockModels, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      crossProjectSearch: true,
      trigger: 'scheduled',
      run_id: 'run-tier2-cps',
      text: 'report text',
    });

    expect(mockScope).toHaveBeenCalledWith(expect.objectContaining({ crossProjectSearch: true }));
    expect(mockT2).toHaveBeenLastCalledWith(
      expect.anything(),
      logger,
      expect.objectContaining({
        allowed_indices: [
          'logs-aws.cloudtrail-*',
          '*:logs-aws.cloudtrail-*',
          'logs-endpoint.events.process-default*',
          '*:logs-endpoint.events.process-default*',
        ],
        cross_project_search: true,
        excluded_indices: ['*elastic-cloud-logs-*'],
      }),
      esClient,
      undefined
    );
  });

  describe('the techniques an earlier run already searched', () => {
    const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const loaded = {
      iocs: [{ type: 'ip', value: '192.0.2.30' }],
      techniques: ['T1078.004'],
      text: 'report body text',
      already_searched_technique_ids: ['T1078.004', 'T1566'],
      pending_technique_ids: ['T1059'],
    };

    it("hands the report's ledger to huntBehavior on a report-driven run", async () => {
      mockLoad.mockResolvedValueOnce(loaded);

      await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-ledger',
          report_id: 'rpt-1',
        }
      );

      expect(mockT2).toHaveBeenCalledWith(
        expect.anything(),
        logger,
        expect.objectContaining({
          already_searched_technique_ids: ['T1078.004', 'T1566'],
          pending_technique_ids: ['T1059'],
        }),
        esClient,
        undefined
      );
    });

    it('does not apply the ledger to a manual run, which replays the whole report', async () => {
      mockLoad.mockResolvedValueOnce(loaded);

      await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'manual',
          run_id: 'run-ledger-manual',
          report_id: 'rpt-1',
        }
      );

      expect(mockT2.mock.calls.at(-1)?.[2]).not.toHaveProperty('already_searched_technique_ids');
      expect(mockT2.mock.calls.at(-1)?.[2]).not.toHaveProperty('pending_technique_ids');
    });

    it('does not apply the ledger to text the caller supplied, which is a different search', async () => {
      mockLoad.mockResolvedValueOnce(loaded);

      await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-ledger-caller-text',
          report_id: 'rpt-1',
          text: 'a different report text',
        }
      );

      expect(mockT2.mock.calls.at(-1)?.[2]).not.toHaveProperty('already_searched_technique_ids');
    });
  });

  describe('what scope resolution is handed', () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');

    beforeEach(() => {
      mockScope.mockClear();
    });

    it('passes the report context so the report can be matched against the datasets in the universe', async () => {
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        vendor: 'Fortinet',
        product: 'FortiOS',
      });
      const mockModels = allTiers({} as ScopedModel);

      await huntCoordinator({ esClient, reportsEsClient: esClient }, mockModels, logger, {
        report_id: 'rpt-1',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-scope-report',
      });

      expect(mockScope).toHaveBeenCalledWith({
        esClient,
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        crossProjectSearch: false,
        report: {
          vendor: 'Fortinet',
          product: 'FortiOS',
          text: 'report body text',
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          techniques: ['T1078.004'],
        },
        logger,
      });
    });

    it('hands scope resolution only the IOCs IOC Hunt can query, so an IOC no search would use carries no weight in matching', async () => {
      mockLoad.mockResolvedValueOnce({
        // Six hex characters is no md5, sha1, or sha256; Tier 1 builds no clause for it.
        iocs: [
          { type: 'hash', value: 'abcdef' },
          { type: 'ip', value: '192.0.2.30' },
        ],
        techniques: [],
        text: 'report body text',
      });

      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-hash',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-scope-hash',
      });

      expect(mockScope).toHaveBeenCalledWith(
        expect.objectContaining({
          report: expect.objectContaining({ iocs: [{ type: 'ip', value: '192.0.2.30' }] }),
        })
      );
    });

    it('hands over what the caller supplied when the caller overrode the report', async () => {
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        vendor: 'Fortinet',
      });

      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-1',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'manual',
        run_id: 'run-scope-caller-wins',
        iocs: [{ type: 'domain', value: 'evil.example' }],
        text: 'caller text',
      });

      expect(mockScope).toHaveBeenCalledWith(
        expect.objectContaining({
          report: {
            vendor: 'Fortinet',
            product: undefined,
            text: 'caller text',
            iocs: [{ type: 'domain', value: 'evil.example' }],
            techniques: ['T1078.004'],
          },
        })
      );
    });

    it('passes no report on a bare call with neither a report id nor caller inputs', async () => {
      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-scope-bare',
      });

      expect(mockScope).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'default', report: undefined })
      );
    });

    it('still passes the caller inputs as the report context without a report id', async () => {
      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'manual',
        run_id: 'run-scope-adhoc',
        techniques: ['T1566'],
      });

      expect(mockScope).toHaveBeenCalledWith(
        expect.objectContaining({
          report: {
            vendor: undefined,
            product: undefined,
            text: undefined,
            iocs: [],
            techniques: ['T1566'],
          },
        })
      );
    });
  });

  it('echoes the caller-supplied run_id', async () => {
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-from-worker',
    });
    expect(result.run_id).toBe('run-from-worker');
  });

  describe('when the scope is blocked', () => {
    let result: Awaited<ReturnType<typeof huntCoordinator>>;

    beforeEach(async () => {
      const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      mockT1.mockClear();
      mockScope.mockResolvedValueOnce(blockedScope('blocked:empty_universe'));
      result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-7',
      });
    });

    it('returns a blocked status instead of a clean one', () => {
      expect(result.status).toBe('blocked');
    });

    it('reports no index patterns, since nothing was hunted', () => {
      expect(result.index_patterns).toEqual([]);
    });

    it('reports no Behavior Hunt targets, sources, or actionable indices', () => {
      expect(result.tier2_targets).toEqual([]);
      expect(result.tier2_target_sources).toEqual([]);
      expect(result.actionable_indices).toEqual([]);
    });

    it('does not report the run as completed, so no hunt evidence is written', () => {
      expect(result.completed_successfully).toBe(false);
    });

    it('names the skip reason', () => {
      expect(result.tier2_skipped_reason).toBe('scope_blocked');
    });

    it('marks IOC Hunt as scope_blocked rather than no hits', () => {
      expect(result.tier1.status).toBe('scope_blocked');
    });

    it('never runs IOC Hunt', () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      expect(mockT1).not.toHaveBeenCalled();
    });
  });

  describe('what a blocked scope tells the caller', () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');

    const runBlocked = async (resolution: string, params: Record<string, unknown> = {}) => {
      mockScope.mockResolvedValueOnce(blockedScope(resolution));
      return huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: `run-${resolution}`,
        iocs: [{ type: 'ip', value: '203.0.113.10' }],
        ...params,
      });
    };

    it('reports no index patterns on the wire even when the blocked scope carried some', async () => {
      mockScope.mockResolvedValueOnce({
        ...blockedScope('blocked:empty_universe'),
        index_patterns: INDEX_PATTERNS,
      });
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-blocked-carried',
      });

      expect(result.status).toBe('blocked');
      expect(result.index_patterns).toEqual([]);
    });

    it('says nothing in the default data view is visible to this hunt', async () => {
      const result = await runBlocked('blocked:empty_universe');

      expect(result.message).toBe(
        "No index in the space's default data view is visible to this hunt (checked: logs-*, filebeat-*, -*elastic-cloud-logs-*)."
      );
      expect(result.next_step).toBe(
        "Ingest data into an index the space's Security Solution default data view covers, or adjust the `securitySolution:defaultIndex` setting."
      );
    });

    it.each([
      ['only skipped entries', ['.siem-signals-x'], [], true],
      ['skipped and missing', ['.siem-signals-x'], ['custom-1'], false],
      ['nothing skipped', [], ['custom-1'], false],
    ])('words a blocked scope with %s', async (_label, policySkipped, missing, policyCopy) => {
      mockScope.mockResolvedValueOnce({
        ...blockedScope('blocked:empty_universe'),
        policy_skipped: policySkipped,
        missing,
      });
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-policy-copy',
      });

      if (policyCopy) {
        expect(result.message).toContain('no pattern this hunt may search');
        expect(result.next_step).toBe(
          'Add a pattern for the data to hunt to the `securitySolution:defaultIndex` setting.'
        );
        expect(result.headline).toBe(
          "hunt blocked, the space's default data view names only hidden or alerts indices"
        );
        expect(result.narrative).toContain('names only hidden or alerts indices');
        expect(result.narrative).not.toContain('is visible to this hunt');
      } else {
        expect(result.message).toContain('is visible to this hunt');
        expect(result.headline).toBe(
          "hunt blocked, no index in the space's default data view is visible to this hunt"
        );
        expect(result.narrative).toContain('is visible to this hunt');
      }
    });

    it('forwards the skipped list to scope resolution', async () => {
      mockScope.mockClear();
      mockScope.mockResolvedValueOnce(blockedScope('blocked:empty_universe'));
      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        policySkippedPatterns: ['.alerts-x'],
        trigger: 'scheduled',
        run_id: 'run-forward-skipped',
      });

      expect(mockScope).toHaveBeenCalledWith(
        expect.objectContaining({ policySkippedPatterns: ['.alerts-x'] })
      );
    });

    it('says resolution itself failed', async () => {
      const result = await runBlocked('blocked:discovery_failed');

      expect(result.message).toBe(
        'Hunt scope resolution failed, so no index was searched (checked: logs-*, filebeat-*, -*elastic-cloud-logs-*).'
      );
      expect(result.next_step).toBe(
        "Check Elasticsearch connectivity and the calling user's index privileges, then retry."
      );
    });

    it('never names a technology, and never says "in space" since index resolution is cluster-wide', async () => {
      for (const resolution of ['blocked:empty_universe', 'blocked:discovery_failed']) {
        const result = await runBlocked(resolution);
        expect(`${result.message} ${result.next_step} ${result.narrative}`).not.toMatch(
          /technolog|in space/i
        );
      }
    });

    it('returns a blocked scope with no index patterns, targets, or technologies', async () => {
      const result = await runBlocked('blocked:empty_universe', {
        spaceId: 'hunt-a',
        report_id: 'rpt-1',
        iocs: undefined,
      });

      expect(result).toEqual(
        expect.objectContaining({
          status: 'blocked',
          index_patterns: [],
          tier2_targets: [],
          tier2_skipped_reason: 'scope_blocked',
          completed_successfully: false,
        })
      );
      expect(result).not.toHaveProperty('technologies');
    });
  });

  it('skips Behavior Hunt with configured_never and still completes', async () => {
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-8',
      tier2_when: 'never',
    });
    expect(result).toEqual(
      expect.objectContaining({
        tier2_skipped_reason: 'configured_never',
        completed_successfully: true,
      })
    );
  });

  it("gates on_hits on IOC Hunt's confirmed-hit verdict, not merely on IOC Hunt having matched documents", async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockT2.mockClear();
    mockT1.mockResolvedValueOnce({
      status: 'environment_hits_found',
      has_confirmed_hit: false,
      searched_iocs: 1,
      searched_ioc_count: 1,
      searched_techniques: 0,
      resolved_iocs: [],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: { total_hits: 3, returned_hits: 3, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [{ index: 'logs-aws.cloudtrail-default', hit_count: 3, required: true }],
    });
    const mockModels = allTiers({} as ScopedModel);

    const result = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-unconfirmed-matches',
        text: 'report text',
        tier2_when: 'on_hits',
      }
    );

    expect(result.tier2_skipped_reason).toBe('no_environment_hits');
    expect(mockT2).not.toHaveBeenCalled();
  });

  it('fails the run when Behavior Hunt throws', async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockT1.mockResolvedValueOnce({
      status: 'environment_hits_found',
      has_confirmed_hit: true,
      searched_iocs: 1,
      searched_ioc_count: 1,
      searched_techniques: 0,
      resolved_iocs: [],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: { total_hits: 1, returned_hits: 1, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [],
    });
    mockT2.mockRejectedValueOnce(new Error('connector down'));
    const mockModels = allTiers({} as ScopedModel);

    const result = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-9',
        text: 'report text',
      }
    );
    expect(result).toEqual(
      expect.objectContaining({
        tier2_skipped_reason: 'tier2_failed',
        completed_successfully: false,
      })
    );
  });

  describe('a report-driven run', () => {
    beforeEach(() => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockT1.mockClear();
      mockLoad.mockClear();
    });

    it("hunts the report's own IOCs and techniques when the caller passes only report_id", async () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-1',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-10',
      });
      expect(mockT1).toHaveBeenCalledWith(
        esClient,
        expect.objectContaining({
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          techniques: ['T1078.004'],
        })
      );
    });

    it('loads the report from the acting space through the reports client, not the hunting client', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      const reportsEsClient = { tag: 'internal' } as unknown as ElasticsearchClient;
      await huntCoordinator({ esClient, reportsEsClient }, {}, logger, {
        report_id: 'rpt-1',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-11',
      });
      expect(mockLoad).toHaveBeenCalledWith({
        esClient: reportsEsClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(mockT1).toHaveBeenCalledWith(esClient, expect.anything());
    });

    it('lets caller-supplied IOCs win over the report', async () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-1',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'manual',
        run_id: 'run-12',
        iocs: [{ type: 'domain', value: 'evil.example' }],
      });
      expect(mockT1).toHaveBeenCalledWith(
        esClient,
        expect.objectContaining({ iocs: [{ type: 'domain', value: 'evil.example' }] })
      );
    });

    it('does not read the report when no report_id is given', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-13',
      });
      expect(mockLoad).not.toHaveBeenCalled();
    });

    it('skips the entire hunt and stays retryable when the report is not enriched yet', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
      const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
      mockScope.mockClear();
      mockT2.mockClear();
      mockLoad.mockResolvedValueOnce({
        iocs: [],
        techniques: [],
        text: 'raw ingest text',
        extraction_pending: true,
      });
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-pending',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-pending',
      });
      expect(mockScope).not.toHaveBeenCalled();
      expect(mockT1).not.toHaveBeenCalled();
      expect(mockT2).not.toHaveBeenCalled();
      expect(result).toEqual(
        expect.objectContaining({
          status: 'tier1_only',
          tier2_skipped_reason: 'extraction_pending',
          completeness: 'incomplete_retryable',
          completed_successfully: false,
          has_confirmed_hit: false,
          incomplete: [{ reason: 'extraction_pending', detail: expect.any(String) }],
        })
      );
    });

    it('still skips the entire hunt for an unenriched report when the caller supplied every input', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      mockLoad.mockResolvedValueOnce({
        iocs: [],
        techniques: [],
        extraction_pending: true,
      });
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-pending',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'manual',
        run_id: 'run-pending-inputs',
        iocs: [{ type: 'domain', value: 'evil.example' }],
        techniques: ['T1078.004'],
        text: 'caller text',
      });
      expect(mockT1).not.toHaveBeenCalled();
      expect(result.tier2_skipped_reason).toBe('extraction_pending');
      expect(result.completed_successfully).toBe(false);
    });

    it('still retires an enriched report that has nothing to search, as before', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      mockLoad.mockResolvedValueOnce({ iocs: [], techniques: [], extraction_pending: false });
      mockT1.mockResolvedValueOnce({
        status: 'no_searchable_terms',
        has_confirmed_hit: false,
        searched_iocs: 0,
        searched_ioc_count: 0,
        searched_techniques: 0,
        resolved_iocs: [],
        resolved_techniques: [],
        time_range: { from: 'now-24h', to: 'now' },
        counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
        hits: [],
        affected_assets: { hosts: [], users: [], services: [] },
        per_index: [],
      });
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-rejected',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-rejected',
        tier2_when: 'never',
      });
      expect(result.completeness).toBe('incomplete_final');
      expect(result.completed_successfully).toBe(true);
    });

    it('fails the run, never clean, when the report is not in the space', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce(null);
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-elsewhere',
        spaceId: 'hunt-a',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-14',
      });
      expect(result).toEqual(
        expect.objectContaining({
          tier2_skipped_reason: 'report_not_found',
          completed_successfully: false,
        })
      );
    });

    it('still fails the run when the report is not in the space although the caller supplied every input', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      mockLoad.mockResolvedValueOnce(null);
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-elsewhere',
        spaceId: 'hunt-b',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'manual',
        run_id: 'run-15',
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'caller text',
      });
      expect(mockLoad).toHaveBeenCalledWith({
        esClient,
        spaceId: 'hunt-b',
        reportId: 'rpt-elsewhere',
      });
      expect(mockT1).not.toHaveBeenCalled();
      expect(result).toEqual(
        expect.objectContaining({
          index_patterns: [],
          tier2_skipped_reason: 'report_not_found',
          has_confirmed_hit: false,
          completed_successfully: false,
        })
      );
    });
  });

  it('returns has_confirmed_hit true when Behavior Hunt alone hits', async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockT1.mockResolvedValueOnce({
      status: 'no_environment_hits',
      has_confirmed_hit: false,
      searched_iocs: 0,
      searched_ioc_count: 0,
      searched_techniques: 1,
      resolved_iocs: [],
      resolved_techniques: ['T1078.004'],
      time_range: { from: 'now-30d', to: 'now' },
      counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [],
    });
    mockT2.mockResolvedValueOnce({
      status: 'behaviors_proposed',
      behaviors: [
        {
          technique_id: 'T1078.004',
          execution: { executed: true, row_count: 2, hit: true },
        },
      ],
      indexed_behaviors: [],
      has_hit: true,
      next_step: 'hit',
    });
    const mockModels = allTiers({} as ScopedModel);

    const result = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-t2-only-hit',
        text: 'report text',
      }
    );

    expect(result.has_confirmed_hit).toBe(true);
  });

  describe('searched technique ids', () => {
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const run = (run_id: string) =>
      huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id,
          text: 'report text',
        }
      );

    it('reports the techniques Behavior Hunt executed or collapsed, and not those it failed or never reached', async () => {
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [
          { technique_id: 'T1001', execution: { executed: true, row_count: 0, hit: false } },
          { technique_id: 'T1002', execution: { executed: false, row_count: 0, hit: false } },
        ],
        indexed_behaviors: [],
        incomplete: [
          { reason: 'collapsed', detail: 'shared artifacts', technique_id: 'T1003' },
          { reason: 'generation_budget', detail: 'over budget', technique_id: 'T1004' },
        ],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-searched-ids');

      expect(result.searched_technique_ids).toEqual(['T1001', 'T1003']);
    });

    it('reports an empty list when Behavior Hunt searched nothing', async () => {
      const result = await run('run-searched-none');

      expect(result.searched_technique_ids).toEqual([]);
    });

    it('reports the techniques a retryable gap names as pending, and not final or budget gaps', async () => {
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [],
        indexed_behaviors: [],
        incomplete: [
          { reason: 'execute_failed', detail: 'failed', technique_id: 'T1001' },
          { reason: 'collapsed', detail: 'shared artifacts', technique_id: 'T1003' },
        ],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-pending-ids');

      expect(result.pending_technique_ids).toEqual(['T1001']);
    });

    it('reports no pending techniques when Behavior Hunt left none', async () => {
      const result = await run('run-pending-none');

      expect(result.pending_technique_ids).toEqual([]);
    });

    it("says a manual run of the report's own text replayed the whole report", async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
      });

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'manual',
          run_id: 'run-replay',
          report_id: 'rpt-1',
        }
      );

      expect(result.replayed_whole_report).toBe(true);
    });

    it('does not call a scheduled run, or one over caller-supplied text, a replay', async () => {
      const scheduled = await run('run-not-replay');
      const callerText = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'manual',
          run_id: 'run-caller-text',
          text: 'report text',
        }
      );

      expect(scheduled.replayed_whole_report).toBe(false);
      expect(callerText.replayed_whole_report).toBe(false);
    });

    it.each<[string, Pick<HuntCoordinatorParams, 'iocs' | 'techniques'>]>([
      ['iocs', { iocs: [{ type: 'ip', value: '192.0.2.99' }] }],
      ['techniques', { techniques: ['T1059'] }],
    ])(
      'does not call a manual run over caller-supplied %s a replay of the whole report',
      async (_, callerInput) => {
        const { loadReportHuntContext: mockLoad } = jest.requireMock(
          './common/load_report_context'
        );
        mockLoad.mockResolvedValueOnce({
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          techniques: ['T1078.004'],
          text: 'report body text',
        });

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          allTiers({} as ScopedModel),
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'manual',
            run_id: 'run-caller-inputs',
            report_id: 'rpt-1',
            ...callerInput,
          }
        );

        expect(result.replayed_whole_report).toBe(false);
      }
    );

    it('omits the list when Behavior Hunt did not run', async () => {
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-no-tier2',
        text: 'report text',
        tier2_when: 'never',
      });

      expect(result.searched_technique_ids).toBeUndefined();
      expect(result.pending_technique_ids).toBeUndefined();
      expect(result.replayed_whole_report).toBeUndefined();
    });
  });

  describe('a pending technique the run did not get back', () => {
    const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const loaded = {
      iocs: [{ type: 'ip', value: '192.0.2.30' }],
      techniques: ['T1078.004'],
      text: 'report body text',
      already_searched_technique_ids: ['T1078.004'],
      pending_technique_ids: ['T1059', 'T1003'],
    };
    const budgetGap = (technique_id: string) => ({
      reason: 'generation_budget' as const,
      technique_id,
      detail: `${technique_id} is still to be searched`,
    });
    const run = (run_id: string, trigger: 'scheduled' | 'manual' = 'scheduled') =>
      huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        { spaceId: 'default', indexPatterns: INDEX_PATTERNS, trigger, run_id, report_id: 'rpt-1' }
      );

    it('settles the report when extraction returns none of the pending techniques', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'no_behaviors_found',
        behaviors: [],
        indexed_behaviors: [],
        incomplete: [budgetGap('T1059'), budgetGap('T1003')],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-dropped');

      expect(result.completeness).toBe('incomplete_final');
      expect(result.pending_technique_ids).toEqual([]);
      expect(result.retryable_reasons).toEqual([]);
      // The gaps are still reported, so the narrative names what was not searched.
      expect(result.tier2?.incomplete).toEqual([budgetGap('T1059'), budgetGap('T1003')]);
    });

    it('reports only the gaps still retryable, not the budget gap of a technique it gave up on', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [{ technique_id: 'T1059', execution: { executed: false } }],
        indexed_behaviors: [],
        incomplete: [
          { reason: 'search_partial', technique_id: 'T1059', detail: 'shards failed' },
          budgetGap('T1003'),
        ],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-partial-and-dropped');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.retryable_reasons).toEqual(['search_partial']);
    });

    it('keeps a pending technique the run extracted again but left over budget', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [{ technique_id: 'T1059' }],
        indexed_behaviors: [],
        incomplete: [budgetGap('T1059'), budgetGap('T1003')],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-extracted-again');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.pending_technique_ids).toEqual(['T1059']);
    });

    it('stays retryable for a technique that still has a retryable gap, and drops only the missing one', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [{ technique_id: 'T1059', execution: { executed: false } }],
        indexed_behaviors: [],
        incomplete: [
          { reason: 'execute_failed', technique_id: 'T1059', detail: 'failed' },
          budgetGap('T1003'),
        ],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-mixed');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.pending_technique_ids).toEqual(['T1059']);
      expect(result.retryable_reasons).toEqual(['execute_failed']);
    });

    it('keeps a pending technique the model returned but whose quote did not ground', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'no_behaviors_validated',
        behaviors: [],
        indexed_behaviors: [],
        incomplete: [
          { reason: 'quote_ungrounded', technique_id: 'T1059', detail: 'quote not in the report' },
          budgetGap('T1003'),
        ],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-quote-ungrounded');

      // T1059 was named, so it keeps its retry; T1003 was not named at all and is given up on.
      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.pending_technique_ids).toEqual(['T1059']);
    });

    it('drops nothing on a manual run, which does not carry the earlier pending list', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'no_behaviors_found',
        behaviors: [],
        indexed_behaviors: [],
        incomplete: [budgetGap('T1059')],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-manual-keeps', 'manual');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.pending_technique_ids).toEqual(['T1059']);
    });

    it('drops nothing when extraction could not run at all', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'no_behaviors_validated',
        behaviors: [],
        indexed_behaviors: [],
        incomplete: [{ reason: 'catalog_unavailable', detail: 'no MITRE data' }],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-no-catalog');

      expect(result.completeness).toBe('incomplete_retryable');
      // Extraction never ran, so the recorded pending list must be left alone, not replaced by [].
      expect(result.pending_technique_ids).toBeUndefined();
    });

    it('counts per-technique catalog_unavailable gaps as extraction having run', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [{ technique_id: 'T1059' }],
        indexed_behaviors: [],
        incomplete: [
          { reason: 'catalog_unavailable', technique_id: 'T1059', detail: 'catalog degraded' },
          budgetGap('T1003'),
        ],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-per-technique-catalog');

      // Extraction ran: T1003 was not named and is given up on, T1059 keeps its retry.
      expect(result.pending_technique_ids).toEqual(['T1059']);
    });

    it('treats a report-level catalog_disabled gap as extraction not having run', async () => {
      mockLoad.mockResolvedValueOnce(loaded);
      mockT2.mockResolvedValueOnce({
        status: 'no_behaviors_validated',
        behaviors: [],
        indexed_behaviors: [],
        incomplete: [{ reason: 'catalog_disabled', detail: 'MITRE plugin is off' }],
        has_hit: false,
        next_step: 'none',
      });

      const result = await run('run-catalog-disabled');

      expect(result.pending_technique_ids).toBeUndefined();
    });
  });

  describe('merging caller inputs with the report', () => {
    const { loadReportHuntContext: mockLoadReport } = jest.requireMock(
      './common/load_report_context'
    );

    beforeEach(() => {
      mockLoadReport.mockResolvedValue({
        iocs: [{ type: 'ip', value: '203.0.113.7' }],
        techniques: ['T1078.004'],
        text: 'report body',
      });
    });

    it('falls back to the report when an array is omitted', async () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');

      await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-omitted',
        report_id: 'rpt-1',
      });

      expect(mockT1).toHaveBeenCalledWith(
        esClient,
        expect.objectContaining({
          iocs: [{ type: 'ip', value: '203.0.113.7' }],
          techniques: ['T1078.004'],
        })
      );
    });

    it.each([
      ['iocs', { iocs: [] }, { iocs: [], techniques: ['T1078.004'] }],
      [
        'techniques',
        { techniques: [] },
        { iocs: [{ type: 'ip', value: '203.0.113.7' }], techniques: [] },
      ],
    ])(
      'lets an explicitly empty %s override the report rather than silently restoring it',
      async (_label, override, expected) => {
        const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');

        await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'manual',
          run_id: 'run-empty',
          report_id: 'rpt-1',
          ...override,
        });

        expect(mockT1).toHaveBeenCalledWith(esClient, expect.objectContaining(expected));
      }
    );
  });

  it('surfaces a budget-truncated Behavior Hunt as retryable, without failing the run', async () => {
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockT2.mockResolvedValueOnce({
      status: 'behaviors_proposed',
      behaviors: [{ technique_id: 'T1078.004' }],
      indexed_behaviors: [],
      has_hit: false,
      incomplete: [
        {
          reason: 'generation_budget',
          technique_id: 'T1059',
          detail: 'budget reached before T1059',
        },
        {
          reason: 'generation_budget',
          technique_id: 'T1105',
          detail: 'budget reached before T1105',
        },
      ],
      next_step: 'partial',
    });
    const mockModels = allTiers({} as ScopedModel);

    const result = await huntCoordinator(
      { esClient, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-partial',
        text: 'report text',
      }
    );

    expect(result.tier2?.incomplete).toHaveLength(2);
    expect(result.next_step).toContain('budget reached before T1059');
    expect(result.message).toContain('2 coverage gap(s)');
    // A budget cut leaves techniques unsearched, and the next run skips the ones this run
    // recorded as searched, so the report stays eligible to be resumed rather than retiring
    // with part of it never hunted.
    expect(result.completed_successfully).toBe(false);
    expect(result.completeness).toBe('incomplete_retryable');
  });

  it('forwards the IOC Hunt window into huntBehavior for execute', async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockT2.mockClear();
    mockT1.mockResolvedValueOnce({
      status: 'no_environment_hits',
      has_confirmed_hit: false,
      searched_iocs: 0,
      searched_ioc_count: 0,
      searched_techniques: 0,
      resolved_iocs: [],
      resolved_techniques: [],
      time_range: { from: 'now-7d', to: 'now' },
      counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [],
    });
    const mockModels = allTiers({} as ScopedModel);
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _index: 'logs-aws.cloudtrail-default',
            _id: 'evt-1',
            _source: {
              event: {
                action: 'AssumeRole',
                provider: 'sts.amazonaws.com',
                dataset: 'aws.cloudtrail',
              },
              host: { name: 'WIN-ANALYST01' },
              user: { name: 'dev-user' },
            },
          },
        ],
      },
    });
    const esWithSearch = { search } as unknown as ElasticsearchClient;

    await huntCoordinator(
      { esClient: esWithSearch, reportsEsClient: esClient },
      mockModels,
      logger,
      {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-window-forward',
        text: 'report text',
        size: 40,
      }
    );

    expect(search).toHaveBeenCalled();
    // These documents only ever become one-line digests, so a full `_source` would
    // move whole log events across the wire to be thrown away.
    expect(search.mock.calls[0][0]._source).toEqual([...SUMMARIZE_HIT_SOURCE_FIELDS]);
    expect(mockT2).toHaveBeenCalledWith(
      { extraction: mockModels.frontier, esql: mockModels.frontier },
      logger,
      expect.objectContaining({
        window: { from: 'now-7d', to: 'now' },
        size: 40,
        row_limit: 100,
        allowed_indices: ['logs-aws.cloudtrail-*'],
        article_context: expect.objectContaining({
          matched_indices: ['logs-aws.cloudtrail-*'],
          sample_events: [expect.stringContaining('provider=sts.amazonaws.com')],
          time_range: { from: 'now-7d', to: 'now' },
        }),
      }),
      esWithSearch,
      undefined
    );
  });

  describe('what IOC Hunt hands Behavior Hunt as its link to the report', () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const named = (prefix: string, count: number, over: Record<string, unknown> = {}) =>
      Array.from({ length: count }, (_, i) => ({
        name: `${prefix}-${i}`,
        hit_count: 100 - i,
        ...over,
      }));
    interface Asset {
      name: string;
      hit_count: number;
      indicator_hit_count?: number;
      local?: boolean;
      remote_clusters?: string[];
    }
    const articleContextFor = async (affectedAssets: Record<string, Asset[]>) => {
      mockT2.mockClear();
      mockT1.mockResolvedValueOnce({
        status: 'environment_hits_found',
        has_confirmed_hit: true,
        searched_iocs: 1,
        searched_ioc_count: 1,
        searched_techniques: 1,
        resolved_iocs: [{ type: 'ip', value: '192.0.2.30' }],
        resolved_techniques: ['T1543.002'],
        time_range: { from: 'now-7d', to: 'now' },
        counts: {
          total_hits: 9,
          returned_hits: 0,
          affected_hosts: affectedAssets.hosts.length,
          affected_users: affectedAssets.users.length,
        },
        hits: [],
        affected_assets: affectedAssets,
        per_index: [],
      });
      await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        allTiers({} as ScopedModel),
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-indicator-link',
          text: 'report text',
        }
      );
      const [, , { article_context: articleContext }] = mockT2.mock.calls[0];
      return articleContext;
    };

    it('hands over only the hosts, users and roles IOC Hunt matched on an indicator', async () => {
      const articleContext = await articleContextFor({
        hosts: [
          { name: 'web-host', hit_count: 5, indicator_hit_count: 2 },
          { name: 'build-host', hit_count: 4 },
        ],
        users: [
          { name: 'alice', hit_count: 3, indicator_hit_count: 3 },
          { name: 'bob', hit_count: 1 },
        ],
        services: [
          { name: 'escalated-role', hit_count: 6, indicator_hit_count: 3 },
          { name: 'ci-role', hit_count: 1 },
        ],
      });

      expect(articleContext).toEqual(
        expect.objectContaining({
          affected_hosts: ['web-host', 'build-host'],
          affected_users: ['alice', 'bob'],
          indicator_hosts: ['web-host'],
          indicator_users: ['alice', 'escalated-role'],
        })
      );
    });

    it('does not tie a match to an indicator host seen only on a remote cluster', async () => {
      const articleContext = await articleContextFor({
        hosts: [
          {
            name: 'ubuntu',
            hit_count: 2,
            indicator_hit_count: 2,
            local: false,
            remote_clusters: ['cluster_b'],
          },
          {
            name: 'web-host',
            hit_count: 2,
            indicator_hit_count: 2,
            local: true,
            remote_clusters: ['cluster_b'],
          },
          { name: 'db-host', hit_count: 1, indicator_hit_count: 1 },
        ],
        users: [],
        services: [],
      });

      expect(articleContext.indicator_hosts).toEqual(['web-host', 'db-host']);
    });

    it('keeps every indicator host and user in a context the route accepts when IOC Hunt lists more assets than its top 50', async () => {
      const onIndicator = (prefix: string) =>
        named(`${prefix}-indicator`, 50, { hit_count: 1, indicator_hit_count: 1 });
      const articleContext = await articleContextFor({
        hosts: [...named('host-busy', 50), ...onIndicator('host')],
        users: [...named('user-busy', 50), ...onIndicator('user')],
        services: onIndicator('role'),
      });

      expect(HuntBehaviorArticleContext.safeParse(articleContext).error).toBeUndefined();
      expect(articleContext.indicator_hosts).toEqual(onIndicator('host').map(({ name }) => name));
      expect(articleContext.indicator_users).toEqual(
        [...onIndicator('user'), ...onIndicator('role')].map(({ name }) => name)
      );
    });
  });

  it('forwards IOC Hunt sample_event_summaries into Behavior Hunt article_context', async () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    mockT2.mockClear();
    mockT1.mockResolvedValueOnce({
      status: 'environment_hits_found',
      has_confirmed_hit: true,
      searched_iocs: 1,
      searched_ioc_count: 1,
      searched_techniques: 0,
      resolved_iocs: [{ type: 'ip', value: '192.0.2.30' }],
      resolved_techniques: [],
      time_range: { from: 'now-7d', to: 'now' },
      counts: { total_hits: 1, returned_hits: 1, affected_hosts: 1, affected_users: 1 },
      hits: [
        {
          index: '.ds-logs-aws.cloudtrail-default-2026.09.01-000001',
          id: 'evt-1',
          timestamp: '2026-09-01T00:00:00.000Z',
          matched: {
            ioc: { type: 'ip', value: '192.0.2.30' },
            field: 'source.ip',
          },
        },
      ],
      sample_event_summaries: [
        'dataset=aws.cloudtrail action=AssumeRole provider=sts.amazonaws.com host=WIN-ANALYST01 user=dev-user src=192.0.2.30',
      ],
      affected_assets: {
        hosts: [{ name: 'WIN-ANALYST01', hit_count: 1 }],
        users: [{ name: 'dev-user', hit_count: 1 }],
        services: [],
      },
      per_index: [
        {
          index: '.ds-logs-aws.cloudtrail-default-2026.09.01-000001',
          hit_count: 1,
          required: true,
        },
      ],
    });
    const mockModels = allTiers({} as ScopedModel);

    await huntCoordinator({ esClient, reportsEsClient: esClient }, mockModels, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-nested-hits',
      text: 'report text',
    });

    expect(mockT2).toHaveBeenCalledWith(
      { extraction: mockModels.frontier, esql: mockModels.frontier },
      logger,
      expect.objectContaining({
        article_context: expect.objectContaining({
          sample_events: [
            'dataset=aws.cloudtrail action=AssumeRole provider=sts.amazonaws.com host=WIN-ANALYST01 user=dev-user src=192.0.2.30',
          ],
        }),
      }),
      esClient,
      undefined
    );
  });

  describe('stage 2: what Behavior Hunt may read', () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const { matchDatasetsWithModel: mockModelMatch } = jest.requireMock(
      './common/match_hunt_datasets'
    );
    const mockModels = allTiers({} as ScopedModel);

    const oktaDataset = {
      index_pattern: 'logs-okta.system-*',
      dataset: 'okta.system',
      vendor: 'okta',
      data_streams: ['logs-okta.system-default'],
      search_patterns: ['logs-okta.system-*'],
    };

    const tier1Clean = () => ({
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
    });

    const tier1HitIn = (...indices: string[]) => ({
      ...tier1Clean(),
      status: 'environment_hits_found',
      has_confirmed_hit: true,
      counts: { total_hits: 2, returned_hits: 2, affected_hosts: 0, affected_users: 0 },
      per_index: indices.map((index) => ({ index, hit_count: 2, required: true })),
    });

    const run = (runId: string, tier2When: 'on_hits' | 'always' | 'never' = 'always') =>
      huntCoordinator({ esClient, reportsEsClient: esClient }, mockModels, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: runId,
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        text: 'report text',
        tier2_when: tier2When,
      });

    beforeEach(() => {
      mockT2.mockClear();
      mockModelMatch.mockClear();
      mockModelMatch.mockResolvedValue({ status: 'empty' });
    });

    it('unions the report match, the indices IOC Hunt hit, and the actionable indices, and records each source', async () => {
      mockScope.mockResolvedValueOnce({
        ...okScope,
        report_matches: ['logs-okta.system-*'],
        actionable_indices: ['logs-endpoint.events.process-default*'],
      });
      mockT1.mockResolvedValueOnce(tier1HitIn('.ds-logs-okta.system-default-2026.09.01-000001'));

      const result = await run('run-stage2-union', 'on_hits');

      expect(result.status).toBe('tier1_and_tier2');
      expect(result.tier2_targets).toEqual([
        'logs-okta.system-*',
        'logs-okta.system-default*',
        'logs-endpoint.events.process-default*',
      ]);
      expect(result.tier2_target_sources).toEqual(['report_match', 'tier1_hits', 'actionable']);
      expect(mockT2).toHaveBeenCalledWith(
        { extraction: mockModels.frontier, esql: mockModels.frontier },
        logger,
        expect.objectContaining({
          allowed_indices: result.tier2_targets,
          article_context: expect.objectContaining({
            matched_indices: ['.ds-logs-okta.system-default-2026.09.01-000001'],
          }),
        }),
        esClient,
        undefined
      );
    });

    it('carries an IOC Hunt hit in a beats index into the targets with a wildcard suffix', async () => {
      mockScope.mockResolvedValueOnce({ ...okScope, report_matches: [] });
      mockT1.mockResolvedValueOnce(tier1HitIn('winlogbeat-8.15.0-2026.09.30'));

      const result = await run('run-stage2-beats', 'on_hits');

      expect(result.tier2_targets).toEqual(['winlogbeat-8.15.0-2026.09.30*']);
      expect(result.tier2_target_sources).toEqual(['tier1_hits']);
    });

    it('keeps a hit in host telemetry from hiding the dataset the report itself matched', async () => {
      mockScope.mockResolvedValueOnce({
        ...okScope,
        report_matches: ['logs-okta.system-*'],
      });
      mockT1.mockResolvedValueOnce(tier1HitIn('.ds-logs-endpoint.events.process-default-000001'));

      const result = await run('run-stage2-host-hit', 'on_hits');

      expect(result.tier2_targets).toEqual([
        'logs-okta.system-*',
        'logs-endpoint.events.process-default*',
      ]);
    });

    it('does not call the model when the report matched a dataset', async () => {
      mockT1.mockResolvedValueOnce(tier1Clean());

      await run('run-stage2-no-model-report');

      expect(mockModelMatch).not.toHaveBeenCalled();
    });

    it('does not call the model when IOC Hunt hit', async () => {
      mockScope.mockResolvedValueOnce({
        ...okScope,
        report_matches: [],
        discovered: [oktaDataset],
      });
      mockT1.mockResolvedValueOnce(tier1HitIn('logs-okta.system-default'));

      await run('run-stage2-no-model-hit');

      expect(mockModelMatch).not.toHaveBeenCalled();
    });

    it('falls back to the model when the report matched nothing and IOC Hunt hit nothing', async () => {
      mockScope.mockResolvedValueOnce({
        ...okScope,
        report_matches: [],
        actionable_indices: ['logs-endpoint.events.process-default*'],
        discovered: [oktaDataset],
      });
      mockT1.mockResolvedValueOnce(tier1Clean());
      mockModelMatch.mockResolvedValueOnce({
        status: 'matched',
        matches: [oktaDataset],
        confidence: 0.9,
        scored: [{ dataset: 'okta.system', confidence: 0.9 }],
      });

      const result = await run('run-stage2-model');

      expect(mockModelMatch).toHaveBeenCalledWith(
        expect.objectContaining({
          model: mockModels.efficient,
          datasets: [oktaDataset],
          report: expect.objectContaining({ text: 'report text' }),
        })
      );
      expect(result.tier2_targets).toEqual([
        'logs-okta.system-*',
        'logs-endpoint.events.process-default*',
      ]);
      expect(result.tier2_target_sources).toEqual(['model', 'actionable']);
    });

    it('never calls the model for a run Behavior Hunt will not reach', async () => {
      mockScope.mockResolvedValueOnce({
        ...okScope,
        report_matches: [],
        discovered: [oktaDataset],
      });
      mockT1.mockResolvedValueOnce(tier1Clean());

      const result = await run('run-stage2-never', 'never');

      expect(mockModelMatch).not.toHaveBeenCalled();
      expect(result.tier2_skipped_reason).toBe('configured_never');
    });

    it('skips Behavior Hunt with no_tier2_targets when every signal is empty, even under always', async () => {
      mockScope.mockResolvedValueOnce({ ...okScope, report_matches: [] });
      mockT1.mockResolvedValueOnce(tier1Clean());

      const result = await run('run-stage2-empty', 'always');

      expect(mockT2).not.toHaveBeenCalled();
      expect(result.status).toBe('tier1_only');
      expect(result.tier2_skipped_reason).toBe('no_tier2_targets');
      expect(result.tier2_targets).toEqual([]);
      expect(result.tier2_target_sources).toEqual([]);
      expect(result.next_step).toContain('Behavior Hunt had no safe target');
      // Tier 1 searched the whole universe and found nothing, with no gaps of its own; the
      // absence of a target is deterministic, so it is not lost coverage.
      expect(result.completeness).toBe('complete');
      expect(result.completed_successfully).toBe(true);
    });

    it('lets always run Behavior Hunt against a matched dataset even when IOC Hunt hit nothing', async () => {
      mockT1.mockResolvedValueOnce(tier1Clean());

      const result = await run('run-stage2-always');

      expect(result.status).toBe('tier1_and_tier2');
      expect(mockT2).toHaveBeenCalledWith(
        { extraction: mockModels.frontier, esql: mockModels.frontier },
        logger,
        expect.objectContaining({ allowed_indices: ['logs-aws.cloudtrail-*'] }),
        esClient,
        undefined
      );
    });

    it('skips a run whose IOC Hunt hit nothing under on_hits before any target is chosen', async () => {
      mockT1.mockResolvedValueOnce(tier1Clean());

      const result = await run('run-stage2-on-hits-clean', 'on_hits');

      expect(mockT2).not.toHaveBeenCalled();
      expect(result.tier2_skipped_reason).toBe('no_environment_hits');
      // The deterministic targets still describe the run.
      expect(result.tier2_targets).toEqual(['logs-aws.cloudtrail-*']);
    });
  });

  it('returns no index patterns when scope resolution throws', async () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    mockScope.mockRejectedValueOnce(new Error('resolve failed'));

    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-scope-threw',
    });

    expect(result).toEqual(
      expect.objectContaining({
        status: 'tier1_only',
        index_patterns: [],
        tier2_targets: [],
        tier2_target_sources: [],
        actionable_indices: [],
        completed_successfully: false,
      })
    );
  });

  it('never writes feedback — completed_successfully is the caller signal', async () => {
    const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-4',
    });
    expect(result).toHaveProperty('completed_successfully');
  });
  describe('completeness', () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const mockModels = allTiers({} as ScopedModel);

    const tier1Result = (overrides: Partial<HuntForThreatServiceResult> = {}) => {
      const iocs = overrides.resolved_iocs ?? [{ type: 'ip', value: '192.0.2.30' }];
      // Default IP is searchable. An explicit `resolved_iocs` list is not assumed searched
      // unless the caller sets `searched_ioc_count` (same rule as production).
      const searchedIocCount =
        typeof overrides.searched_ioc_count === 'number'
          ? overrides.searched_ioc_count
          : overrides.resolved_iocs === undefined
            ? iocs.length
            : 0;
      return buildTier1Result({
        iocs,
        searchedIocCount,
        techniques: overrides.resolved_techniques ?? ['T1078.004'],
        overrides,
      });
    };

    const tier2Result = (overrides: Record<string, unknown> = {}) => ({
      status: 'behaviors_proposed',
      behaviors: [],
      indexed_behaviors: [],
      has_hit: false,
      next_step: 'none',
      ...overrides,
    });

    const run = (runId: string) =>
      huntCoordinator({ esClient, reportsEsClient: esClient }, mockModels, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: runId,
        text: 'report text',
      });

    it('reports a run where both tiers searched and found nothing as complete', async () => {
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await run('run-complete');

      expect(result.completeness).toBe('complete');
      expect(result.completed_successfully).toBe(true);
    });

    it('carries a transient IOC Hunt gap through as incomplete_retryable, so the report is swept again', async () => {
      mockT1.mockResolvedValueOnce(
        tier1Result({
          incomplete: [{ reason: 'search_partial', detail: 'shards failed' }],
        })
      );
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await run('run-t1-partial');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it('carries a deterministic Behavior Hunt gap through as incomplete_final, so the report is not re-swept forever', async () => {
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [
            {
              reason: 'unknown_technique_id',
              technique_id: 'T9999',
              detail: 'not in the ATT&CK catalog',
            },
          ],
        })
      );

      const result = await run('run-t2-final');

      expect(result.completeness).toBe('incomplete_final');
      // Retrying reproduces the same gap, so the run counts as done — but not as clean.
      expect(result.completed_successfully).toBe(true);
    });

    it('retires a report whose Behavior Hunt queries were ungrounded when IOC Hunt had nothing to search', async () => {
      // A KEV-shaped report: no IOCs or techniques for Tier 1, prose with no literal values
      // for Tier 2 to ground a query in. The same text fails grounding identically every
      // sweep, so leaving it retryable re-spends a Tier 2 call per sweep and never retires.
      mockT1.mockResolvedValueOnce(
        tier1Result({
          status: 'no_searchable_terms',
          searched_iocs: 0,
          searched_ioc_count: 0,
          searched_techniques: 0,
          resolved_iocs: [],
          resolved_techniques: [],
        })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [
            { reason: 'query_ungrounded', technique_id: 'T1190', detail: 'no literal matched' },
          ],
        })
      );

      const result = await run('run-kev-ungrounded');

      expect(result.tier2_skipped_reason).toBeUndefined();
      expect(result.completeness).toBe('incomplete_final');
      expect(result.completed_successfully).toBe(true);
    });

    it('keeps query_ungrounded retryable when Tier 1 could not search but the report still has indicators', async () => {
      // An unsearchable hash still reaches assertEsqlGroundedInReport as a grounding literal.
      // Retiring on the first ungrounded generation would drop a report that a later sweep
      // could still hunt once the model quotes that hash.
      mockT1.mockResolvedValueOnce(
        tier1Result({
          status: 'no_searchable_terms',
          searched_iocs: 0,
          searched_ioc_count: 0,
          searched_techniques: 0,
          resolved_iocs: [{ type: 'hash', value: 'a'.repeat(128) }],
          resolved_techniques: [],
        })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [
            { reason: 'query_ungrounded', technique_id: 'T1190', detail: 'no literal matched' },
          ],
        })
      );

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-unsearchable-hash-ungrounded',
          text: 'report text',
          iocs: [{ type: 'hash', value: 'a'.repeat(128) }],
        }
      );

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
      expect(result.pending_technique_ids).toEqual(['T1190']);
    });

    it('reports no pending techniques for a report retired because nothing on it could be grounded', async () => {
      mockT1.mockResolvedValueOnce(
        tier1Result({
          status: 'no_searchable_terms',
          searched_iocs: 0,
          searched_ioc_count: 0,
          searched_techniques: 0,
          resolved_iocs: [],
          resolved_techniques: [],
        })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [
            { reason: 'query_ungrounded', technique_id: 'T1190', detail: 'no literal matched' },
          ],
        })
      );

      const result = await run('run-kev-ungrounded-pending');

      expect(result.completeness).toBe('incomplete_final');
      expect(result.pending_technique_ids).toEqual([]);
    });

    it('keeps an ungrounded query retryable when another behavior on the same text did ground and run', async () => {
      // One executed behavior proves the text holds literals a query can anchor to, so the
      // model may well ground the failed one next time.
      mockT1.mockResolvedValueOnce(
        tier1Result({
          status: 'no_searchable_terms',
          searched_iocs: 0,
          searched_ioc_count: 0,
          searched_techniques: 0,
          resolved_iocs: [],
          resolved_techniques: [],
        })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          behaviors: [
            {
              technique_id: 'T1078',
              technique_name: 'Valid Accounts',
              title: 'grounded',
              esql: 'FROM logs-* | LIMIT 1',
              evidence_quote: 'q',
              confidence: 0.6,
              severity: 'medium',
              execution: { executed: true, row_count: 0, hit: false },
            },
          ],
          incomplete: [
            { reason: 'query_ungrounded', technique_id: 'T1190', detail: 'no literal matched' },
          ],
        })
      );

      const result = await run('run-partially-grounded');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it('keeps an ungrounded Behavior Hunt query retryable when IOC Hunt did have terms to search', async () => {
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [
            { reason: 'query_ungrounded', technique_id: 'T1190', detail: 'no literal matched' },
          ],
        })
      );

      const result = await run('run-ungrounded-with-terms');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it('lets one transient gap keep the report eligible even alongside a deterministic one', async () => {
      mockT1.mockResolvedValueOnce(
        tier1Result({ incomplete: [{ reason: 'index_unavailable', detail: 'no shards' }] })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [{ reason: 'collapsed', technique_id: 'T1566', detail: 'cut' }],
        })
      );

      const result = await run('run-mixed');

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it('carries a collapsed Behavior Hunt gap through as incomplete_final, so the report is not re-swept forever', async () => {
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(
        tier2Result({
          incomplete: [{ reason: 'collapsed', technique_id: 'T1566', detail: 'cut' }],
        })
      );

      const result = await run('run-t2-collapsed');

      expect(result.completeness).toBe('incomplete_final');
      // Retrying reproduces the same gap, so the run counts as done — but not as clean.
      expect(result.completed_successfully).toBe(true);
    });

    it('reports nothing_searched when IOC Hunt mapped no term and Behavior Hunt was configured off', async () => {
      mockT1.mockResolvedValueOnce(
        tier1Result({ status: 'no_searchable_terms', resolved_iocs: [], resolved_techniques: [] })
      );

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-nothing-searched',
          text: 'report text',
          tier2_when: 'never',
        }
      );

      // Zero hits from zero queries must not read as a clean environment.
      expect(result.completeness).toBe('incomplete_final');
      expect(result.completed_successfully).toBe(true);
    });

    it('treats a missing connector as transient when IOC Hunt also searched nothing', async () => {
      mockT1.mockResolvedValueOnce(
        tier1Result({ status: 'no_searchable_terms', resolved_iocs: [], resolved_techniques: [] })
      );

      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-no-inference',
        text: 'report text',
      });

      // A connector can be configured, and the next run then covers the report.
      expect(result.tier2_skipped_reason).toBe('no_inference');
      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it('leaves an IOC Hunt hit with no mapped terms alone — the tiers did search', async () => {
      mockT1.mockResolvedValueOnce(tier1Result({ status: 'environment_hits_found' }));
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await run('run-t1-hits');

      expect(result.completeness).toBe('complete');
    });

    it('reports a requested Behavior Hunt that could not run, even though IOC Hunt searched', async () => {
      // The hole Libra found in the first version of this: keying the gap on Tier 1
      // having mapped nothing meant a report whose IOCs *were* searched, on a run with
      // no connector, reported `complete` and was retired before its behavioral
      // techniques were ever looked at.
      mockT1.mockResolvedValueOnce(tier1Result({ status: 'no_environment_hits' }));

      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-requested-unavailable',
        text: 'report text',
      });

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it.each([
      ['never', 'configured_never'],
      ['on_hits', 'no_environment_hits'],
    ] as const)(
      'treats Behavior Hunt not being asked for (%s) as a complete run, not lost coverage',
      async (tier2When, expectedReason) => {
        // The other half of the same decision: reporting the caller's own gating as a
        // gap would make every deliberate Tier-1-only run look incomplete.
        mockT1.mockResolvedValueOnce(tier1Result({ status: 'no_environment_hits' }));

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          mockModels,
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'scheduled',
            run_id: `run-not-asked-${tier2When}`,
            text: 'report text',
            tier2_when: tier2When,
          }
        );

        expect(result.tier2_skipped_reason).toBe(expectedReason);
        expect(result.completeness).toBe('complete');
        expect(result.completed_successfully).toBe(true);
      }
    );

    it('reports nothing_searched when Behavior Hunt ran but extracted nothing and IOC Hunt mapped nothing', async () => {
      // Tier 2 running is not Tier 2 searching. Extraction returning no candidate means
      // no query reached Elasticsearch, and zero hits from zero queries is not clean.
      mockT1.mockResolvedValueOnce(
        tier1Result({ status: 'no_searchable_terms', resolved_iocs: [], resolved_techniques: [] })
      );
      mockT2.mockResolvedValueOnce(tier2Result({ status: 'no_behaviors_found', behaviors: [] }));

      const result = await run('run-t2-extracted-nothing');

      expect(result.completeness).toBe('incomplete_final');
      expect(result.completed_successfully).toBe(true);
    });

    it('reports nothing_searched when behaviors were proposed but none executed', async () => {
      mockT1.mockResolvedValueOnce(
        tier1Result({ status: 'no_searchable_terms', resolved_iocs: [], resolved_techniques: [] })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          behaviors: [
            { technique_id: 'T1078.004', execution: { executed: false, row_count: 0, hit: false } },
          ],
        })
      );

      const result = await run('run-t2-proposed-not-executed');

      expect(result.completeness).toBe('incomplete_final');
    });

    it('stays complete when Behavior Hunt executed something, even though IOC Hunt mapped nothing', async () => {
      // Tier 1 mapping no IOC is not itself a gap — decision #4 maps it to clean — so
      // long as something did query the environment.
      mockT1.mockResolvedValueOnce(
        tier1Result({ status: 'no_searchable_terms', resolved_iocs: [], resolved_techniques: [] })
      );
      mockT2.mockResolvedValueOnce(
        tier2Result({
          behaviors: [
            { technique_id: 'T1078.004', execution: { executed: true, row_count: 3, hit: true } },
          ],
        })
      );

      const result = await run('run-t2-did-search');

      expect(result.completeness).toBe('complete');
    });

    describe('a report with techniques and no searchable indicator', () => {
      const techniquesOnly = (overrides: Partial<HuntForThreatServiceResult> = {}) =>
        tier1Result({ resolved_iocs: [], resolved_techniques: ['T1078.004'], ...overrides });
      const reasons = (result: { incomplete?: Array<{ reason: string }> }) =>
        (result.incomplete ?? []).map(({ reason }) => reason);

      it('is nothing_searched, not clean, when Behavior Hunt ran and returned no behaviors and no gaps', async () => {
        mockT1.mockResolvedValueOnce(techniquesOnly());
        mockT2.mockResolvedValueOnce(tier2Result({ status: 'no_behaviors_found', behaviors: [] }));

        const result = await run('run-tech-only-silent');

        expect(reasons(result)).toContain('nothing_searched');
        expect(result.completeness).toBe('incomplete_final');
        expect(buildHuntHeadline(result)).not.toContain('found no matches');
      });

      it('is nothing_searched and final when Behavior Hunt returned only a deterministic gap', async () => {
        mockT1.mockResolvedValueOnce(techniquesOnly());
        mockT2.mockResolvedValueOnce(
          tier2Result({
            incomplete: [
              { reason: 'unknown_technique_id', technique_id: 'T9999', detail: 'not in catalog' },
            ],
          })
        );

        const result = await run('run-tech-only-deterministic');

        expect(reasons(result)).toContain('nothing_searched');
        expect(result.completeness).toBe('incomplete_final');
      });

      it('keeps query_ungrounded retryable: techniques-only prose can still ground a later run', async () => {
        // Unlike a no_searchable_terms KEV body, a techniques-only report can hold literals
        // (AssumeRole, paths) that assertEsqlGroundedInReport accepts with no IOCs. Retiring
        // on the first ungrounded generation would clear pending techniques that a later
        // sweep could still hunt.
        mockT1.mockResolvedValueOnce(techniquesOnly());
        mockT2.mockResolvedValueOnce(
          tier2Result({
            incomplete: [
              { reason: 'query_ungrounded', technique_id: 'T1190', detail: 'no literal matched' },
            ],
          })
        );

        const result = await run('run-tech-only-ungrounded');

        expect(result.completeness).toBe('incomplete_retryable');
        expect(result.completed_successfully).toBe(false);
        expect(result.pending_technique_ids).toEqual(['T1190']);
      });

      it('is retryable with both gaps when Behavior Hunt had no model', async () => {
        mockT1.mockResolvedValueOnce(techniquesOnly());

        const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-tech-only-no-inference',
          text: 'report text',
        });

        expect(result.tier2_skipped_reason).toBe('no_inference');
        expect(result.completeness).toBe('incomplete_retryable');
        expect(reasons(result)).toEqual(
          expect.arrayContaining(['generation_failed', 'nothing_searched'])
        );
      });

      it('stays complete when Behavior Hunt executed a query that found nothing', async () => {
        mockT1.mockResolvedValueOnce(techniquesOnly());
        mockT2.mockResolvedValueOnce(
          tier2Result({
            behaviors: [
              {
                technique_id: 'T1078.004',
                execution: { executed: true, row_count: 0, hit: false },
              },
            ],
          })
        );

        const result = await run('run-tech-only-executed');

        expect(reasons(result)).not.toContain('nothing_searched');
        expect(result.completeness).toBe('complete');
        expect(buildHuntNarrative(result)).not.toContain('matching those indicators or techniques');
      });

      it('does not skip Behavior Hunt as no_environment_hits under on_hits', async () => {
        mockT1.mockResolvedValueOnce(techniquesOnly());
        mockT2.mockResolvedValueOnce(tier2Result({ status: 'no_behaviors_found', behaviors: [] }));

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          mockModels,
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'scheduled',
            run_id: 'run-tech-only-on-hits',
            text: 'report text',
            tier2_when: 'on_hits',
          }
        );

        expect(result.tier2_skipped_reason).not.toBe('no_environment_hits');
        expect(reasons(result)).toContain('nothing_searched');
      });

      it('treats indicators that Tier 1 could not search as nothing searched', async () => {
        mockT1.mockResolvedValueOnce(
          techniquesOnly({
            resolved_iocs: [{ type: 'hash', value: 'odd-length-hash' }],
            searched_ioc_count: 0,
          })
        );
        mockT2.mockResolvedValueOnce(tier2Result({ status: 'no_behaviors_found', behaviors: [] }));

        const result = await run('run-tech-only-odd-hash');

        expect(reasons(result)).toContain('nothing_searched');
        expect(result.completeness).toBe('incomplete_final');
      });

      it('treats a caller-supplied empty iocs list with techniques as nothing searched', async () => {
        mockT1.mockResolvedValueOnce(techniquesOnly());
        mockT2.mockResolvedValueOnce(tier2Result({ status: 'no_behaviors_found', behaviors: [] }));

        const result = await huntCoordinator(
          { esClient, reportsEsClient: esClient },
          mockModels,
          logger,
          {
            spaceId: 'default',
            indexPatterns: INDEX_PATTERNS,
            trigger: 'manual',
            run_id: 'run-tech-only-empty-iocs',
            text: 'report text',
            iocs: [],
            techniques: ['T1078.004'],
          }
        );

        expect(reasons(result)).toContain('nothing_searched');
      });
    });

    it('leaves a report with a searched indicator and no hit complete', async () => {
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(tier2Result({ status: 'no_behaviors_found', behaviors: [] }));

      const result = await run('run-ioc-only');

      expect(result.completeness).toBe('complete');
      expect((result.incomplete ?? []).map(({ reason }) => reason)).not.toContain(
        'nothing_searched'
      );
    });

    it('reports a report that was hunted only as a prefix, and says what it missed', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        truncated: { iocs: { kept: 100, dropped: 50 } },
      });
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-truncated',
          report_id: 'rpt-1',
        }
      );

      // Deterministic: the same report truncates the same way every sweep, so re-hunting
      // the same prefix gains nothing. It retires, but not as clean.
      expect(result.completeness).toBe('incomplete_final');
      expect(result.next_step).toContain('50 IOC(s)');
    });

    it('says an IOC value was too long to search for, not that it was beyond a count', async () => {
      // Two different limits lose coverage; the detail has to name the one that applied, or
      // it reads as though the report simply carried more IOCs than a hunt takes.
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        truncated: { iocs: { kept: 1, dropped: 0, oversized: 1 } },
      });
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-oversized',
          report_id: 'rpt-1',
        }
      );

      expect(result.completeness).toBe('incomplete_final');
      expect(result.next_step).toContain('1 IOC value(s) too long');
      expect(result.next_step).not.toContain('beyond the first');
    });

    it('ignores what the report lost when the caller supplied its own IOCs', async () => {
      // The caller's array replaces the report's, so what the loader dropped from the
      // report is not coverage this run lost.
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        truncated: { iocs: { kept: 100, dropped: 50 } },
      });
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-truncated-overridden',
          report_id: 'rpt-1',
          iocs: [{ type: 'ip', value: '203.0.113.7' }],
        }
      );

      expect(result.completeness).toBe('complete');
    });

    it('counts dropped report text against a run that read the text', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        truncated: { text: { kept: 20000, dropped: 5000 } },
      });
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockResolvedValueOnce(tier2Result());

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-text-truncated',
          report_id: 'rpt-1',
        }
      );

      expect(result.completeness).toBe('incomplete_final');
      expect(result.next_step).toContain('5000 character(s) of report text');
    });

    it('does not count dropped report text against a run that never read the text', async () => {
      // Tier 2 is the only reader of the text, so on a run where it never ran the dropped
      // suffix cost this run nothing: reporting it makes a skipped Tier 2 look like a hunt
      // that fell short of its input.
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        truncated: { text: { kept: 20000, dropped: 5000 } },
      });
      mockT1.mockResolvedValueOnce(tier1Result());

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-text-truncated-no-tier2',
          report_id: 'rpt-1',
          tier2_when: 'never',
        }
      );

      expect(result.tier2_skipped_reason).toBe('configured_never');
      expect(result.completeness).toBe('complete');
    });

    describe('a match Behavior Hunt could not tie to the report', () => {
      const unlinkedBehavior = (techniqueId: string) => ({
        technique_id: techniqueId,
        execution: {
          executed: true,
          row_count: 2,
          hit: false,
          inconclusive_reason: 'unlinked_to_report',
        },
      });
      const unlinkedGap = (techniqueId: string) => ({
        reason: 'unlinked_to_report',
        technique_id: techniqueId,
        detail: `${techniqueId} matched 2 rows`,
      });
      /** IOC Hunt confirmed a hit in a required index and attributed it to `techniqueId`. */
      const tier1HitFor = (techniqueId: string) =>
        tier1Result({
          has_confirmed_hit: true,
          status: 'environment_hits_found',
          counts: { total_hits: 1, returned_hits: 1, affected_hosts: 0, affected_users: 0 },
          hits: [
            {
              index: 'logs-aws.cloudtrail-default',
              id: 'evt-1',
              timestamp: '2026-09-01T00:00:00.000Z',
              matched: { technique_id: techniqueId, field: 'host.name' },
            },
          ],
          per_index: [{ index: 'logs-aws.cloudtrail-default', hit_count: 1, required: true }],
        });

      it.each([
        {
          name: 'keeps its gap when nothing else corroborated the technique',
          corroborated: undefined,
          techniques: ['T1543.002'],
          kept: ['T1543.002'],
          completeness: 'incomplete_final',
        },
        {
          name: 'drops its gap when IOC Hunt corroborated the technique, so the run does not retire on it',
          corroborated: 'T1543.002',
          techniques: ['T1543.002'],
          kept: [],
          completeness: 'complete',
        },
        {
          name: 'keeps the gap of a technique IOC Hunt did not corroborate beside a corroborated one',
          corroborated: 'T1543.002',
          techniques: ['T1543.002', 'T1059'],
          kept: ['T1059'],
          completeness: 'incomplete_final',
        },
      ])('$name', async ({ corroborated, techniques, kept, completeness }) => {
        mockT1.mockResolvedValueOnce(corroborated ? tier1HitFor(corroborated) : tier1Result());
        mockT2.mockResolvedValueOnce(
          tier2Result({
            behaviors: techniques.map(unlinkedBehavior),
            incomplete: techniques.map(unlinkedGap),
          })
        );

        const result = await run('run-unlinked');

        expect(result.has_confirmed_hit).toBe(corroborated !== undefined);
        expect(result.tier2?.incomplete ?? []).toEqual(kept.map(unlinkedGap));
        expect(result.completeness).toBe(completeness);
        if (kept.length === 0) {
          expect(result.next_step).not.toContain('could not be tied to the report');
        } else {
          expect(result.next_step).toContain(
            `${kept.length} match(es) could not be tied to the report`
          );
        }
      });

      it('does not count a match it could not tie to the report as a part of the hunt that did not run', async () => {
        mockT2.mockResolvedValueOnce(
          tier2Result({
            behaviors: [{ technique_id: 'T1078.004' }],
            incomplete: [
              unlinkedGap('T1543.002'),
              {
                reason: 'generation_budget',
                technique_id: 'T1059',
                detail: 'budget reached before T1059',
              },
            ],
            next_step: 'partial',
          })
        );

        const result = await run('run-mixed-gaps');

        expect(result.next_step).toContain(
          'Behaviors proposed, but 1 part(s) of this hunt did not run and 1 match(es) could not be tied to the report: '
        );
      });
    });

    it('fails the run as retryable when Behavior Hunt throws', async () => {
      mockT1.mockResolvedValueOnce(tier1Result());
      mockT2.mockRejectedValueOnce(new Error('connector down'));

      const result = await run('run-t2-threw');

      expect(result.tier2_skipped_reason).toBe('tier2_failed');
      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });
  });

  describe('when IOC Hunt had nothing to search (decision 9)', () => {
    const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
    const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
    const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
    const mockModels = allTiers({} as ScopedModel);

    // A real KEV report: no IOCs, no techniques, so Tier 1 maps nothing.
    const nothingSearchable = () => ({
      status: 'no_searchable_terms',
      has_confirmed_hit: false,
      searched_iocs: 0,
      searched_ioc_count: 0,
      searched_techniques: 0,
      resolved_iocs: [],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [],
    });

    beforeEach(() => {
      mockT2.mockClear();
      mockT1.mockResolvedValueOnce(nothingSearchable());
    });

    it('runs Behavior Hunt under on_hits when the run has report text, since IOC Hunt never ran', async () => {
      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-d9-text',
          text: 'CVE-2026-0001 in FortiOS SSL-VPN is exploited in the wild.',
          tier2_when: 'on_hits',
        }
      );

      expect(mockT2).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('tier1_and_tier2');
      expect(result.tier2).toBeDefined();
      expect(result.tier2_skipped_reason).toBeUndefined();
    });

    it('does not gate on_hits on IOC Hunt when the report names a vendor but carries no text yet', async () => {
      mockLoad.mockResolvedValueOnce({ iocs: [], techniques: [], vendor: 'Fortinet' });

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-d9-vendor',
          report_id: 'rpt-kev',
          tier2_when: 'on_hits',
        }
      );

      // Tier 2 was asked for and reached; it is the text it lacks, which a later ingest
      // can supply, so the report stays eligible rather than retiring without a query.
      expect(result.tier2_skipped_reason).not.toBe('no_searchable_input');
      expect(result.tier2_skipped_reason).toBe('no_report_text');
      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.completed_successfully).toBe(false);
    });

    it('still skips with no_searchable_input under on_hits when there is nothing for Behavior Hunt either', async () => {
      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-d9-nothing',
          tier2_when: 'on_hits',
        }
      );

      expect(mockT2).not.toHaveBeenCalled();
      expect(result.status).toBe('tier1_only');
      expect(result.tier2_skipped_reason).toBe('no_searchable_input');
      // Zero queries is not a clean environment, but it is deterministic.
      expect(result.completeness).toBe('incomplete_final');
      expect(result.completed_successfully).toBe(true);
      // always would still fail without text/vendor/product; ask for that instead.
      expect(result.next_step).toContain('Provide report text');
      expect(result.next_step).not.toContain('tier2_when: "always"');
    });

    it('lets never win even when the run has text', async () => {
      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-d9-never',
          text: 'report text',
          tier2_when: 'never',
        }
      );

      expect(mockT2).not.toHaveBeenCalled();
      expect(result.tier2_skipped_reason).toBe('configured_never');
    });

    it('keeps running Behavior Hunt under always', async () => {
      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-d9-always',
          text: 'report text',
          tier2_when: 'always',
        }
      );

      expect(mockT2).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('tier1_and_tier2');
    });
  });

  describe("incomplete — the coordinator's own gaps, not a copy of the tiers'", () => {
    const mockModels = allTiers({} as ScopedModel);

    it('surfaces generation_failed on a tier1Only path, where next_step is a fixed string and would otherwise hide it', async () => {
      // no_inference is in TIER2_REQUESTED_BUT_UNAVAILABLE, and next_step on this
      // path is a hardcoded string — no gap reaches the caller at all without this.
      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-incomplete-no-inference',
        text: 'report text',
      });

      expect(result.status).toBe('tier1_only');
      expect(result.tier2_skipped_reason).toBe('no_inference');
      expect(result.incomplete).toEqual([expect.objectContaining({ reason: 'generation_failed' })]);
    });

    it('surfaces generation_failed on the tier2_only_skipped (no report text) path', async () => {
      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-incomplete-no-text',
        }
      );

      expect(result.status).toBe('tier2_only_skipped');
      expect(result.tier2_skipped_reason).toBe('no_report_text');
      expect(result.incomplete).toEqual([expect.objectContaining({ reason: 'generation_failed' })]);
    });

    it('surfaces input_truncated as its own gap on the both-tiers path', async () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'ip', value: '192.0.2.30' }],
        techniques: ['T1078.004'],
        text: 'report body text',
        truncated: { iocs: { kept: 100, dropped: 50 } },
      });
      mockT1.mockResolvedValueOnce({
        status: 'no_environment_hits',
        has_confirmed_hit: false,
        searched_iocs: 1,
        searched_ioc_count: 1,
        searched_techniques: 1,
        resolved_iocs: [],
        resolved_techniques: [],
        time_range: { from: 'now-24h', to: 'now' },
        counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
        hits: [],
        affected_assets: { hosts: [], users: [], services: [] },
        per_index: [],
      });
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [],
        indexed_behaviors: [],
        has_hit: false,
        next_step: 'none',
      });

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-incomplete-truncated',
          report_id: 'rpt-1',
        }
      );

      expect(result.incomplete).toEqual([expect.objectContaining({ reason: 'input_truncated' })]);
    });

    it('does not duplicate tier1.incomplete or tier2.incomplete onto the coordinator-level field', async () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
      mockT1.mockResolvedValueOnce({
        status: 'no_environment_hits',
        has_confirmed_hit: false,
        searched_iocs: 1,
        searched_ioc_count: 1,
        searched_techniques: 1,
        resolved_iocs: [],
        resolved_techniques: [],
        time_range: { from: 'now-24h', to: 'now' },
        counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
        hits: [],
        affected_assets: { hosts: [], users: [], services: [] },
        per_index: [],
        incomplete: [{ reason: 'search_partial', detail: 'shards failed' }],
      });
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [],
        indexed_behaviors: [],
        has_hit: false,
        next_step: 'none',
        incomplete: [
          { reason: 'unknown_technique_id', technique_id: 'T9999', detail: 'not in the catalog' },
        ],
      });

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-incomplete-no-duplication',
          text: 'report text',
        }
      );

      // Both tiers reported gaps of their own, readable via tier1.incomplete /
      // tier2.incomplete — the coordinator's own field must not echo them back.
      expect(result.tier1.incomplete).toEqual([
        expect.objectContaining({ reason: 'search_partial' }),
      ]);
      expect(result.tier2?.incomplete).toEqual([
        expect.objectContaining({ reason: 'unknown_technique_id' }),
      ]);
      expect(result.incomplete).toBeUndefined();
    });

    it('is absent when the coordinator itself has nothing to report', async () => {
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
      mockT1.mockResolvedValueOnce({
        status: 'no_environment_hits',
        has_confirmed_hit: false,
        searched_iocs: 1,
        searched_ioc_count: 1,
        searched_techniques: 1,
        resolved_iocs: [],
        resolved_techniques: [],
        time_range: { from: 'now-24h', to: 'now' },
        counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
        hits: [],
        affected_assets: { hosts: [], users: [], services: [] },
        per_index: [],
      });
      mockT2.mockResolvedValueOnce({
        status: 'behaviors_proposed',
        behaviors: [],
        indexed_behaviors: [],
        has_hit: false,
        next_step: 'none',
      });

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-incomplete-clean',
          text: 'report text',
        }
      );

      expect(result.completeness).toBe('complete');
      expect(result.incomplete).toBeUndefined();
    });
  });

  describe('adjudicated-out report IOCs', () => {
    const excluded = {
      count: 2,
      values: [
        { type: 'ip' as const, value: '169.254.169.254' },
        { type: 'domain' as const, value: 'process.name' },
      ],
    };

    it('passes excluded_iocs to huntBehavior and sets excluded_report_iocs on an IOC Hunt and Behavior Hunt result', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
      const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'hash', value: 'a'.repeat(64) }],
        techniques: [],
        text: 'report body text',
        extraction_pending: false,
        excluded_iocs: excluded,
      });
      mockT1.mockResolvedValueOnce({
        status: 'no_environment_hits',
        has_confirmed_hit: false,
        searched_iocs: 1,
        searched_ioc_count: 1,
        searched_techniques: 0,
        resolved_iocs: [{ type: 'hash', value: 'a'.repeat(64) }],
        resolved_techniques: [],
        time_range: { from: 'now-24h', to: 'now' },
        counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
        hits: [],
        affected_assets: { hosts: [], users: [], services: [] },
        per_index: [],
      });
      mockT2.mockClear();
      const mockModels = allTiers({} as ScopedModel);

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          report_id: 'rpt-excluded',
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'scheduled',
          run_id: 'run-excluded-t2',
          tier2_when: 'always',
        }
      );

      expect(mockT2).toHaveBeenCalledWith(
        { extraction: mockModels.frontier, esql: mockModels.frontier },
        logger,
        expect.objectContaining({ excluded_iocs: excluded.values }),
        esClient,
        undefined
      );
      expect(result.excluded_report_iocs).toEqual({ count: 2 });
    });

    it('sets excluded_report_iocs on a tier1_only return when models are absent', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'hash', value: 'a'.repeat(64) }],
        techniques: [],
        text: 'report body text',
        extraction_pending: false,
        excluded_iocs: excluded,
      });

      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-excluded-t1',
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-excluded-t1',
      });

      expect(result.status).toBe('tier1_only');
      expect(result.excluded_report_iocs).toEqual({ count: 2 });
    });

    it('sets excluded_report_iocs on the degraded return when scope resolution throws', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'hash', value: 'a'.repeat(64) }],
        techniques: [],
        text: 'report body text',
        extraction_pending: false,
        excluded_iocs: excluded,
      });
      mockScope.mockRejectedValueOnce(new Error('resolve failed'));

      const result = await huntCoordinator({ esClient, reportsEsClient: esClient }, {}, logger, {
        report_id: 'rpt-excluded-scope',
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-excluded-scope',
      });

      expect(result.completeness).toBe('incomplete_retryable');
      expect(result.excluded_report_iocs).toEqual({ count: 2 });
      // The coordinator marks the failure for the narrative; it is not inferred from empty fields.
      expect(result.narrative).toContain('Hunt Watch could not work out which indices to search.');
    });

    it('does not pass exclusions when the caller supplies iocs', async () => {
      const { loadReportHuntContext: mockLoad } = jest.requireMock('./common/load_report_context');
      const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
      mockLoad.mockResolvedValueOnce({
        iocs: [{ type: 'hash', value: 'a'.repeat(64) }],
        techniques: [],
        text: 'report body text',
        extraction_pending: false,
        excluded_iocs: excluded,
      });
      mockT2.mockClear();
      const mockModels = allTiers({} as ScopedModel);

      const result = await huntCoordinator(
        { esClient, reportsEsClient: esClient },
        mockModels,
        logger,
        {
          report_id: 'rpt-caller-iocs',
          spaceId: 'default',
          indexPatterns: INDEX_PATTERNS,
          trigger: 'manual',
          run_id: 'run-caller-iocs',
          tier2_when: 'always',
          iocs: [{ type: 'domain', value: 'evil.example' }],
        }
      );

      expect(mockT2.mock.calls[0][2]).not.toHaveProperty('excluded_iocs');
      expect(result.excluded_report_iocs).toBeUndefined();
    });
  });

  describe('a name the scope dropped from the search', () => {
    const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
    const droppedScope = (names: string[]) => ({
      ...okScope,
      index_patterns: ['logs-*'],
      missing: names,
    });
    const run = (extra: Record<string, unknown>, models: HuntModels | Record<string, never>) =>
      huntCoordinator({ esClient, reportsEsClient: esClient }, models, logger, {
        spaceId: 'default',
        indexPatterns: INDEX_PATTERNS,
        trigger: 'scheduled',
        run_id: 'run-dropped',
        iocs: [{ type: 'ip', value: '203.0.113.10' }],
        ...extra,
      });
    const expectRecorded = (
      result: Awaited<ReturnType<typeof run>>,
      completeness: 'incomplete_final' | 'incomplete_retryable' = 'incomplete_final'
    ) => {
      expect(result.completeness).toBe(completeness);
      expect(result.incomplete?.filter(({ reason }) => reason === 'index_not_searched')).toEqual([
        {
          reason: 'index_not_searched',
          detail:
            'The default data view names `custom-edr-1`, which this hunt could not read (no read access, not found, or closed), so the hunt never searched there.',
        },
      ]);
      expect(result.index_patterns).toEqual(['logs-*']);
      expect(result.narrative).toContain('Coverage: incomplete');
      expect(result.narrative).toContain('custom-edr-1');
    };

    // The hunt child quotes `message` as the gap that retired the report, so it has to name it.
    const GAP_SENTENCE =
      'The default data view names `custom-edr-1`, which this hunt could not read (no read access, not found, or closed), so the hunt never searched there.';

    it('records the gap on the tier1_only shape', async () => {
      mockScope.mockResolvedValueOnce(droppedScope(['custom-edr-1']));
      const result = await run({ tier2_when: 'on_hits' }, {});
      expect(result.status).toBe('tier1_only');
      expectRecorded(result);
      expect(result.message).toMatch(
        /^IOC Hunt: .*Behavior Hunt skipped \(.*\)\. The default data view/
      );
      expect(result.message).toContain(GAP_SENTENCE);
    });

    it('records the gap on the tier2_only_skipped shape', async () => {
      mockScope.mockResolvedValueOnce(droppedScope(['custom-edr-1']));
      const result = await run({ tier2_when: 'always' }, allTiers({} as ScopedModel));
      expect(result.status).toBe('tier2_only_skipped');
      // This path carries a retryable gap of its own (no report text), which wins.
      expectRecorded(result, 'incomplete_retryable');
      expect(result.message).toBe(
        `IOC Hunt: ${result.tier1.status}. Behavior Hunt skipped (no report text). ${GAP_SENTENCE}`
      );
    });

    it('leaves the message alone when nothing was dropped', async () => {
      const result = await run({ tier2_when: 'on_hits' }, {});
      expect(result.message).not.toContain('default data view names');
    });

    it('records the gap on the tier1_and_tier2 shape', async () => {
      mockScope.mockResolvedValueOnce(droppedScope(['custom-edr-1']));
      const result = await run(
        { tier2_when: 'always', text: 'report text' },
        allTiers({} as ScopedModel)
      );
      expect(result.status).toBe('tier1_and_tier2');
      expectRecorded(result);
      // The Worker runs both tiers, so this is the message its hunt reason quotes.
      expect(result.message).toMatch(
        new RegExp(
          `^IOC Hunt: .*Behavior Hunt: .*coverage gap\\(s\\)\\)\\. ${GAP_SENTENCE.replace(
            /[.*+?^${}()|[\]\\]/g,
            '\\$&'
          )}$`
        )
      );
    });

    it('ends a message with no full stop before adding the gap sentence', async () => {
      const { huntBehavior: mockTier2 } = jest.requireMock('./tier2/hunt_behavior');
      mockScope.mockResolvedValueOnce(droppedScope(['custom-edr-1']));
      mockTier2.mockRejectedValueOnce(new Error('Request timed out'));
      const result = await run(
        { tier2_when: 'always', text: 'report text' },
        allTiers({} as ScopedModel)
      );
      expect(result.tier2_skipped_reason).toBe('tier2_failed');
      expect(result.message).toBe(
        `IOC Hunt: ${result.tier1.status}. Behavior Hunt failed: Request timed out. ${GAP_SENTENCE}`
      );
    });

    it('words the detail for two names and caps it at ten names', async () => {
      mockScope.mockResolvedValueOnce(droppedScope(['a-1', 'b-1']));
      const two = await run({ tier2_when: 'on_hits' }, {});
      expect(two.incomplete?.[0].detail).toContain('`a-1` and `b-1`');

      const twelve = Array.from({ length: 12 }, (_value, index) => `idx-${index}`);
      mockScope.mockResolvedValueOnce(droppedScope(twelve));
      const many = await run({ tier2_when: 'on_hits' }, {});
      expect(many.incomplete?.[0].detail).toContain('`idx-9` and 2 more');
      expect(many.incomplete?.[0].detail).not.toContain('idx-10');
    });

    it('adds no such gap when nothing was dropped', async () => {
      const result = await run({ tier2_when: 'on_hits' }, {});
      expect(result.completeness).toBe('complete');
      expect(result.incomplete ?? []).toEqual([]);
    });
  });
});

describe('huntCoordinator: a report about a technology this environment holds no data for', () => {
  const { resolveHuntScope: mockScope } = jest.requireMock('./common/resolve_index_scope');
  const { loadReportHuntContext: mockReport } = jest.requireMock('./common/load_report_context');
  const { huntForThreat: mockT1 } = jest.requireMock('./tier1/hunt_for_threat');
  const { huntBehavior: mockT2 } = jest.requireMock('./tier2/hunt_behavior');
  const { matchDatasetsWithModel: mockModelMatch } = jest.requireMock(
    './common/match_hunt_datasets'
  );
  const models = allTiers({} as ScopedModel);

  const dataset = (name: string, vendor: string) => ({
    index_pattern: `logs-${name}-*`,
    dataset: name,
    vendor,
    data_streams: [`logs-${name}-default`],
    search_patterns: [`logs-${name}-*`],
  });
  const windowsDataset = dataset('endpoint.events.process', 'endpoint');
  const cloudtrailDataset = dataset('aws.cloudtrail', 'aws');
  const visibility = (overrides: Record<string, unknown> = {}) => ({
    plain_index_count: 0,
    alias_count: 0,
    remote_entry: false,
    unparsed_data_stream_count: 0,
    ...overrides,
  });
  /** Windows endpoint process data and CloudTrail, every visible index a data stream. */
  const dataStreamScope = (overrides: Record<string, unknown> = {}) => ({
    ...okScope,
    report_matches: [],
    actionable_indices: ['logs-endpoint.events.process-default*'],
    discovered: [windowsDataset, cloudtrailDataset],
    visibility: visibility(),
    ...overrides,
  });
  const deviceTechnologies = (overrides: Record<string, unknown> = {}) => ({
    status: 'named',
    label: 'Siemens RUGGEDCOM APE1808',
    deviceOnly: true,
    hasNetworkAppliance: false,
    entries: [{ vendor: 'Siemens', product: 'RUGGEDCOM APE1808' }],
    ...overrides,
  });
  const otReport = (overrides: Record<string, unknown> = {}) => ({
    iocs: [{ type: 'ip', value: '192.0.2.30' }],
    techniques: [],
    text: 'advisory text '.repeat(100),
    extraction_pending: false,
    already_searched_technique_ids: [],
    pending_technique_ids: [],
    technologies: deviceTechnologies(),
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
  const tier1NoIndicator = () =>
    tier1Searched({
      status: 'no_searchable_terms',
      searched_iocs: 0,
      searched_ioc_count: 0,
      resolved_iocs: [],
    });
  const modelAnswers = (answer: 'named_nothing' | 'named_unusable' | 'no_datasets') =>
    mockModelMatch.mockImplementation(
      async ({ onEmptyAnswer }: { onEmptyAnswer?: (a: string) => void }) => {
        onEmptyAnswer?.(answer);
        return { status: 'empty' };
      }
    );

  const run = (overrides: Partial<HuntCoordinatorParams> = {}, runModels: HuntModels = models) =>
    huntCoordinator({ esClient, reportsEsClient: esClient }, runModels, logger, {
      spaceId: 'default',
      indexPatterns: INDEX_PATTERNS,
      trigger: 'scheduled',
      run_id: 'run-no-data',
      report_id: 'ot-report-1',
      ...overrides,
    });

  /** The run is set up as a first scheduled hunt of a device-only advisory in a data-stream environment. */
  const setUp = ({
    scope = dataStreamScope(),
    report = otReport(),
    tier1 = tier1Searched(),
  }: { scope?: unknown; report?: unknown; tier1?: unknown } = {}) => {
    mockScope.mockResolvedValue(scope);
    mockReport.mockResolvedValue(report);
    mockT1.mockResolvedValue(tier1);
  };

  /** The decision the coordinator logged, which says why a run hunted. */
  const decisionLogged = (outcome: string, reason: RegExp) =>
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(
          `technology applicability for report ot-report-1 .*: ${outcome} - .*${reason.source}`
        )
      )
    );

  beforeEach(() => {
    mockT2.mockClear();
    mockModelMatch.mockReset();
    modelAnswers('named_nothing');
    mockScope.mockReset();
    mockReport.mockReset();
    mockT1.mockReset();
    setUp();
    (logger.info as jest.Mock).mockClear();
  });

  it('skips Behavior Hunt, retires the report as final, and names the reason', async () => {
    const result = await run();

    expect(mockT2).not.toHaveBeenCalled();
    expect(result.status).toBe('tier1_only');
    expect(result.tier2_skipped_reason).toBe('no_data_for_technology');
    expect(result.tier2_skip_detail).toBe('Siemens RUGGEDCOM APE1808');
    expect(result.completeness).toBe('incomplete_final');
    expect(result.completed_successfully).toBe(true);
    expect(result.retryable_reasons).toEqual([]);
    expect(result.incomplete?.map(({ reason }) => reason)).toEqual(['no_data_for_technology']);
    expect(result.incomplete?.[0].detail).toContain('IOC Hunt found no match in any index');
    expect(result.technology_gate_skip_detail).toBe(result.incomplete?.[0].detail);
    expect(result.message).toContain('no data for this technology in this environment');
    expect(result.next_step).toContain('onboard its logs');
    expect(result.next_step).toContain('run a hunt on this report');
    expect(result.next_step).not.toMatch(/coverage item/i);
    expect(result.narrative).toContain(
      'Behavior Hunt was skipped: no data for Siemens RUGGEDCOM APE1808.'
    );
  });

  it('logs the decision at info with the technology and the outcome', async () => {
    await run();

    expect(logger.info).toHaveBeenCalledWith(
      expect.stringMatching(/ot-report-1.*Siemens RUGGEDCOM APE1808.*no_data/)
    );
  });

  it('caps the skip detail it hands the evidence route to what the skip stamp stores', async () => {
    setUp({
      report: otReport({ technologies: deviceTechnologies({ label: 'x'.repeat(600) }) }),
    });

    const result = await run();

    expect(result.tier2_skipped_reason).toBe('no_data_for_technology');
    expect(result.technology_gate_skip_detail).toHaveLength(MAX_SKIP_DETAIL_LENGTH);
  });

  it('takes precedence over no_tier2_targets in an environment with no process telemetry', async () => {
    setUp({ scope: dataStreamScope({ actionable_indices: [] }) });

    const result = await run();

    expect(result.tier2_skipped_reason).toBe('no_data_for_technology');
    expect(result.tier2_targets).toEqual([]);
  });

  it('also records nothing_searched when the report had no indicator to search, and says so in the gap', async () => {
    setUp({ tier1: tier1NoIndicator() });

    const result = await run();

    expect(result.tier2_skipped_reason).toBe('no_data_for_technology');
    expect(result.incomplete?.map(({ reason }) => reason)).toEqual([
      'no_data_for_technology',
      'nothing_searched',
    ]);
    expect(result.incomplete?.[0].detail).toContain(
      'the report had no indicator for IOC Hunt to search'
    );
    expect(result.incomplete?.[0].detail).not.toContain('found no match in any index');
    expect(result.completeness).toBe('incomplete_final');
    expect(result.narrative).toContain('Hunt Watch searched nothing for this report');
    expect(result.narrative).toContain(
      'this environment has no data for the technology the report is about.'
    );
  });

  describe('hunts as today when any condition fails, and says why', () => {
    const hunts = async (overrides: Partial<HuntCoordinatorParams> = {}) => {
      const result = await run(overrides);
      expect(mockT2).toHaveBeenCalledTimes(1);
      expect(result.incomplete?.map((gap) => gap.reason) ?? []).not.toContain(
        'no_data_for_technology'
      );
      expect(result.technology_gate_skip_detail).toBeUndefined();
      return result;
    };

    it('hunts when IOC Hunt hit an index', async () => {
      setUp({
        tier1: tier1Searched({
          status: 'environment_hits_found',
          has_confirmed_hit: true,
          counts: { total_hits: 2, returned_hits: 2, affected_hosts: 1, affected_users: 0 },
          per_index: [
            { index: 'logs-endpoint.events.process-default', hit_count: 2, required: true },
          ],
        }),
      });
      await hunts();
      decisionLogged('applicable', /IOC Hunt hit an index/);
    });

    it("hunts when a dataset matched the report's vulnerability vendor or product", async () => {
      setUp({ scope: dataStreamScope({ report_matches: ['logs-aws.cloudtrail-*'] }) });
      await hunts();
      decisionLogged('applicable', /a dataset matched the report's vendor or product/);
    });

    it('hunts when a dataset matches the vendor of a technology the report names, with no vulnerability block', async () => {
      setUp({
        scope: dataStreamScope({
          discovered: [windowsDataset, dataset('fortinet_fortigate.log', 'fortinet')],
        }),
        report: otReport({
          technologies: deviceTechnologies({
            label: 'Fortinet FortiOS',
            hasNetworkAppliance: true,
            entries: [{ vendor: 'Fortinet', product: 'FortiOS' }],
          }),
        }),
      });
      await hunts();
      decisionLogged('applicable', /a dataset matched the report's vendor or product/);
    });

    it('hunts when a curated OT dataset is present', async () => {
      setUp({
        scope: dataStreamScope({
          discovered: [windowsDataset, dataset('claroty_ctd.alert', 'claroty_ctd')],
        }),
      });
      await hunts();
      decisionLogged('applicable', /OT or IoT telemetry is present/);
    });

    it('hunts a network appliance report when network telemetry is present, and an OT device report does not', async () => {
      const withZeek = dataStreamScope({
        discovered: [windowsDataset, dataset('zeek.conn', 'zeek')],
      });
      setUp({
        scope: withZeek,
        report: otReport({ technologies: deviceTechnologies({ hasNetworkAppliance: true }) }),
      });
      await hunts();
      decisionLogged('applicable', /network telemetry is present/);

      mockT2.mockClear();
      setUp({ scope: withZeek });
      const result = await run();
      expect(result.tier2_skipped_reason).toBe('no_data_for_technology');
    });

    it('hunts when the dataset-match model named a dataset the code dropped', async () => {
      modelAnswers('named_unusable');
      await hunts();
      decisionLogged('unknown', /the dataset-match model named a dataset that could not be used/);
    });

    it('does not skip when the dataset-match model call failed, and stays retryable as no_inference', async () => {
      setUp({ scope: dataStreamScope({ actionable_indices: [] }) });
      mockModelMatch.mockReset();
      mockModelMatch.mockResolvedValue({ status: 'failed', message: 'connector down' });
      const result = await run();
      expect(result.tier2_skipped_reason).toBe('no_inference');
      expect(result.completeness).toBe('incomplete_retryable');
    });

    it('hunts on a manual run, which names the report', async () => {
      await hunts({ trigger: 'manual' });
      decisionLogged('unknown', /manual run/);
    });

    it.each([
      ['techniques', { techniques: ['T1190'] }],
      ['text', { text: 'text of its own' }],
      ['indicators', { iocs: [{ type: 'ip' as const, value: '198.51.100.7' }] }],
    ])('hunts a scheduled run whose caller supplied %s of its own', async (_label, overrides) => {
      await hunts(overrides);
      decisionLogged('unknown', /.+/);
    });

    it('hunts when this space already hunted the report', async () => {
      setUp({ report: otReport({ hunted_before: true }) });
      await hunts();
      decisionLogged('unknown', /this space already hunted the report/);
    });

    it.each([
      ['not assessed', { status: 'not_assessed' }],
      ['assessed with none named', { status: 'none_named' }],
    ])('hunts a report that is %s', async (_label, technologies) => {
      setUp({ report: otReport({ technologies }) });
      await hunts();
    });

    it('hunts a report that names software beside the device', async () => {
      setUp({ report: otReport({ technologies: deviceTechnologies({ deviceOnly: false }) }) });
      await hunts();
      decisionLogged('unknown', /software, an operating system or a service/);
    });

    it.each([
      ['a plain index', { plain_index_count: 1 }, /plain indices/],
      ['an alias', { alias_count: 1 }, /aliases/],
      ['a remote entry', { remote_entry: true }, /remote cluster/],
      [
        'a data stream discovery cannot name',
        { unparsed_data_stream_count: 1 },
        /cannot name a dataset/,
      ],
    ])('hunts when the environment holds %s', async (_label, counts, reason) => {
      setUp({ scope: dataStreamScope({ visibility: visibility(counts) }) });
      await hunts();
      decisionLogged('unknown', reason);
    });

    it('hunts when the scope reports no visibility at all', async () => {
      setUp({ scope: dataStreamScope({ visibility: undefined }) });
      await hunts();
      decisionLogged('unknown', /index scope was not fully resolved/);
    });

    it('hunts when cross-project search is on', async () => {
      await hunts({ crossProjectSearch: true });
      decisionLogged('unknown', /cross-project search is on/);
    });

    it('hunts when the scope dropped a name from the search', async () => {
      setUp({
        scope: dataStreamScope({ missing: ['custom-edr-1'], index_patterns: [...INDEX_PATTERNS] }),
      });
      await hunts();
      decisionLogged('unknown', /part of the data view could not be searched/);
    });

    it('hunts when discovery found no dataset', async () => {
      setUp({ scope: dataStreamScope({ discovered: [] }) });
      await hunts();
      decisionLogged('unknown', /no dataset was discovered/);
    });

    it('hunts when more datasets were discovered than the model is offered', async () => {
      setUp({
        scope: dataStreamScope({
          discovered: Array.from({ length: 201 }, (_value, index) =>
            dataset(`vendor${index}.log`, `vendor${index}`)
          ),
        }),
      });
      await hunts();
      decisionLogged('unknown', /more than 200 datasets/);
    });

    it('hunts when the environment holds generic log datasets that do not name their product', async () => {
      setUp({
        scope: dataStreamScope({
          discovered: [windowsDataset, dataset('udp.generic', 'udp')],
        }),
      });
      await hunts();
      decisionLogged('unknown', /generic log datasets/);
    });

    it.each([
      ['search_partial', 'A shard failed.'],
      ['index_unavailable', 'An index went away.'],
    ])('hunts when IOC Hunt reports %s', async (reason, detail) => {
      setUp({ tier1: tier1Searched({ incomplete: [{ reason, detail }] }) });
      await hunts();
      decisionLogged('unknown', /IOC Hunt did not search everything it had/);
    });

    it('hunts when search terms were dropped for length', async () => {
      setUp({ report: otReport({ truncated: { iocs: { kept: 100, dropped: 5 } } }) });
      await hunts();
      decisionLogged('unknown', /IOC Hunt did not search everything it had/);
    });

    it.each([
      ['carries technique ids', { techniques: ['T1190'] }],
      ['has a behavior mapped to ATT&CK', { has_technique_behaviors: true }],
      ['has no answer on adversary activity', { adversary_activity: undefined }],
      ['describes an attack that took place', { adversary_activity: 'observed' }],
      ['has the category apt', { categories: ['ot-ics', 'apt'] }],
      ['has the category zero-day', { categories: ['vulnerability', 'zero-day'] }],
      ['has no category', { categories: [] }],
    ])('hunts a report that %s', async (_label, overrides) => {
      setUp({ report: otReport(overrides) });
      await hunts();
      decisionLogged('unknown', /the report may describe adversary activity/);
    });

    it('hunts a report whose text is too short to rule out an attack', async () => {
      setUp({ report: otReport({ text: 'advisory text' }) });
      await hunts();
      decisionLogged('unknown', /the report text is too short/);
    });

    it('keeps no_inference when no model is configured', async () => {
      const result = await run({}, {});
      expect(result.tier2_skipped_reason).toBe('no_inference');
    });

    it('keeps no_environment_hits under on_hits when IOCs were searched and nothing hit', async () => {
      const result = await run({ tier2_when: 'on_hits' });
      expect(result.tier2_skipped_reason).toBe('no_environment_hits');
    });
  });
});
