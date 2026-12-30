/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { HUNT_REPORTS_INDEX } from '../../../../../../common/constants';
import { MAX_HUNT_TECHNIQUE_IDS } from '../hunt_technique_limit';
import {
  MAX_HUNT_RETRY_ATTEMPTS,
  TECHNOLOGY_GATE_SKIP_REASON,
  writeHuntEvidence,
  writeTechnologyGateStamp,
} from '../write_hunt_evidence';
import { CURRENT_TECHNOLOGY_GATE_VERSION } from '../technology_gate_version';
import type { WriteHuntEvidenceParams } from '../write_hunt_evidence';

interface StoredElement {
  space_id: string;
  last_hunted_at?: string;
  last_hunt_status?: string;
  last_hunt_run_id?: string;
  last_hunt_event_hit_count?: number;
  hunted_technique_ids?: string[];
  pending_technique_ids?: string[];
  coverage_pending?: boolean;
  hunt_retry_count?: number;
  hunt_skip_reason?: string;
  hunt_skip_detail?: string;
  hunt_skip_version?: number;
  alert_hits_total?: number;
  alert_hits?: { window: string; ioc_match_hits: number };
}

interface StoredReport {
  evidence?: StoredElement[];
}

const SPACE = 'default';

describe('writeHuntEvidence against Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let logger = loggingSystemMock.createLogger();
  let reportCounter = 0;

  const newReport = async (evidence?: StoredElement[]): Promise<string> => {
    reportCounter += 1;
    const reportId = `report-${reportCounter}`;
    await esClient.index({
      index: HUNT_REPORTS_INDEX,
      id: reportId,
      document: evidence ? { evidence } : {},
      refresh: true,
    });
    return reportId;
  };

  const write = (
    reportId: string,
    params: Omit<WriteHuntEvidenceParams, 'spaceId' | 'reportId' | 'totalHits'> & {
      totalHits?: number;
    }
  ) => writeHuntEvidence(esClient, { spaceId: SPACE, reportId, totalHits: 0, ...params }, logger);

  const element = async (reportId: string, spaceId = SPACE): Promise<StoredElement | undefined> => {
    const { _source: source } = await esClient.get<StoredReport>({
      index: HUNT_REPORTS_INDEX,
      id: reportId,
    });
    return source?.evidence?.find((candidate) => candidate.space_id === spaceId);
  };

  const pause = () => new Promise((resolve) => setTimeout(resolve, 15));

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (timeout) => jest.setTimeout(timeout),
      settings: { es: { license: 'basic' } },
    });
    esServer = await startES();
    esClient = esServer.es.getClient() as unknown as ElasticsearchClient;

    // The per-space evidence element, as the threat intel index template maps it. The template
    // lives in security_solution, which this plugin cannot import.
    await esClient.indices.create({
      index: HUNT_REPORTS_INDEX,
      mappings: {
        dynamic: 'strict',
        properties: {
          evidence: {
            type: 'nested',
            properties: {
              space_id: { type: 'keyword' },
              alert_hits_total: { type: 'integer' },
              alert_hits: {
                properties: {
                  window: { type: 'keyword' },
                  computed_at: { type: 'date' },
                  ioc_match_hits: { type: 'integer' },
                  technique_overlap_hits: { type: 'integer' },
                },
              },
              last_hunted_at: { type: 'date' },
              last_hunt_status: { type: 'keyword' },
              last_hunt_run_id: { type: 'keyword' },
              last_hunt_event_hit_count: { type: 'integer' },
              hunted_technique_ids: { type: 'keyword' },
              pending_technique_ids: { type: 'keyword' },
              coverage_pending: { type: 'boolean' },
              hunt_retry_count: { type: 'integer' },
              hunt_skip_reason: { type: 'keyword' },
              hunt_skip_detail: { type: 'keyword' },
              hunt_skip_version: { type: 'integer' },
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
  });

  it('records a confirmed hit and the ledger on a retryable run', async () => {
    const reportId = await newReport();

    await write(reportId, {
      runId: 'run-1',
      hasConfirmedHit: true,
      completeness: 'incomplete_retryable',
      totalHits: 4,
      searchedTechniqueIds: ['T1001', 'T1002'],
      pendingTechniqueIds: ['T1003'],
    });

    expect(await element(reportId)).toEqual(
      expect.objectContaining({
        space_id: SPACE,
        last_hunt_status: 'hit',
        last_hunt_run_id: 'run-1',
        last_hunt_event_hit_count: 4,
        hunted_technique_ids: ['T1001', 'T1002'],
        pending_technique_ids: ['T1003'],
        coverage_pending: true,
      })
    );
    expect((await element(reportId))?.last_hunted_at).toEqual(expect.any(String));
  });

  it('writes only the ledger on a retryable run that found nothing, leaving the stamp unset', async () => {
    const reportId = await newReport();

    await write(reportId, {
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      searchedTechniqueIds: ['T1001'],
      pendingTechniqueIds: ['T1002'],
    });

    const stored = await element(reportId);
    expect(stored).toEqual({
      space_id: SPACE,
      hunted_technique_ids: ['T1001'],
      pending_technique_ids: ['T1002'],
      coverage_pending: true,
      hunt_retry_count: 1,
    });
  });

  describe('the retry bound', () => {
    const retryableNoHit = (runId: string) => ({
      runId,
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable' as const,
      searchedTechniqueIds: ['T1001'],
      pendingTechniqueIds: ['T1002'],
    });

    it('retires a report as incomplete once it stays retryable for the bound', async () => {
      const reportId = await newReport();

      for (let run = 1; run < MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, retryableNoHit(`run-${run}`));
        const stored = await element(reportId);
        expect(stored).toEqual(
          expect.objectContaining({ hunt_retry_count: run, coverage_pending: true })
        );
        expect(stored?.last_hunted_at).toBeUndefined();
      }
      expect(logger.warn).not.toHaveBeenCalled();

      await write(reportId, retryableNoHit('run-last'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          coverage_pending: false,
          pending_technique_ids: [],
          last_hunt_status: 'incomplete',
          last_hunt_run_id: 'run-last',
          last_hunted_at: expect.any(String),
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('retired as incomplete'));
    });

    it('resets the count when a run settles the report', async () => {
      const reportId = await newReport();
      await write(reportId, retryableNoHit('run-1'));
      await write(reportId, retryableNoHit('run-2'));

      await write(reportId, {
        runId: 'run-3',
        hasConfirmedHit: false,
        completeness: 'complete',
        searchedTechniqueIds: ['T1002'],
        pendingTechniqueIds: [],
      });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: 0,
          coverage_pending: false,
          last_hunt_status: 'clean',
        })
      );
    });

    it('counts an element written before the count existed from zero', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
        },
      ]);

      await write(reportId, retryableNoHit('run-1'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({ hunt_retry_count: 1, coverage_pending: true })
      );
    });

    it('keeps a pending hit when the bound retires a continuation', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
        },
      ]);

      await write(reportId, retryableNoHit('run-over'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
        })
      );
    });

    it.each(['hit', 'clean'])(
      'never overwrites a settled %s result, however many retryable replays it gets',
      async (status) => {
        const reportId = await newReport([
          {
            space_id: SPACE,
            last_hunted_at: '2026-01-01T00:00:00.000Z',
            last_hunt_status: status,
            last_hunt_run_id: 'run-settled',
            last_hunt_event_hit_count: status === 'hit' ? 4 : 0,
            hunted_technique_ids: ['T1001'],
            pending_technique_ids: [],
            coverage_pending: false,
          },
        ]);

        for (let run = 0; run <= MAX_HUNT_RETRY_ATTEMPTS + 1; run++) {
          await write(reportId, retryableNoHit(`replay-${run}`));
        }

        expect(await element(reportId)).toEqual(
          expect.objectContaining({
            last_hunt_status: status,
            last_hunt_run_id: 'run-settled',
            last_hunt_event_hit_count: status === 'hit' ? 4 : 0,
          })
        );
      }
    );

    it('starts a fresh count when a retired report is hunted again, instead of retiring it at once', async () => {
      const reportId = await newReport();
      for (let run = 1; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, retryableNoHit(`run-${run}`));
      }
      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          coverage_pending: false,
          last_hunt_status: 'incomplete',
        })
      );

      await write(reportId, retryableNoHit('replay'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: 1,
          coverage_pending: true,
          pending_technique_ids: ['T1002'],
          last_hunt_run_id: `run-${MAX_HUNT_RETRY_ATTEMPTS}`,
        })
      );

      await write(reportId, retryableNoHit('continuation'));
      expect((await element(reportId))?.hunt_retry_count).toBe(2);
    });

    it('restarts the count at one when a run searched techniques the ledger did not hold', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
        },
      ]);

      await write(reportId, { ...retryableNoHit('run-progress'), searchedTechniqueIds: ['T1005'] });

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({
          hunt_retry_count: 1,
          coverage_pending: true,
          hunted_technique_ids: ['T1001', 'T1005'],
        })
      );
      expect(stored?.last_hunted_at).toBeUndefined();
    });

    it('keeps the count through runs whose gaps all came from the environment, so an outage never retires a report', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
        },
      ]);

      for (let run = 0; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, {
          ...retryableNoHit(`outage-${run}`),
          retryableReasons: ['index_unavailable', 'search_partial'],
        });
      }

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
          coverage_pending: true,
        })
      );
      expect(stored?.last_hunted_at).toBeUndefined();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('does not use up an attempt on an outage run that searched something new', async () => {
      const reportId = await newReport();

      await write(reportId, {
        ...retryableNoHit('outage-progress'),
        retryableReasons: ['index_unavailable'],
      });
      expect((await element(reportId))?.hunt_retry_count).toBe(0);

      for (let run = 1; run < MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, retryableNoHit(`rejected-${run}`));
      }

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
          coverage_pending: true,
        })
      );
      expect(stored?.last_hunted_at).toBeUndefined();
    });

    it('counts a run that mixes an outage with a gap that can repeat', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
        },
      ]);

      await write(reportId, {
        ...retryableNoHit('run-mixed'),
        retryableReasons: ['index_unavailable', 'generation_failed'],
      });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          coverage_pending: false,
          last_hunt_status: 'incomplete',
        })
      );
    });

    it('keeps an earlier clean result when the bound retires a report that was still pending', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: 'clean',
          last_hunt_run_id: 'run-clean',
          last_hunt_event_hit_count: 0,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
        },
      ]);

      await write(reportId, retryableNoHit('run-over'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          last_hunt_status: 'clean',
          last_hunt_run_id: 'run-clean',
        })
      );
    });
  });

  describe('a hunt child that gave up waiting for the coordinator', () => {
    const gaveUp = (runId: string) => ({
      runId,
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable' as const,
      gaveUp: true,
    });

    it('counts one attempt on a never-hunted report and leaves it eligible', async () => {
      const reportId = await newReport();

      const result = await write(reportId, gaveUp('run-1'));

      expect(result).toEqual({ settledByCap: false, keptHit: false, recorded: true });
      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({ hunt_retry_count: 1, coverage_pending: true })
      );
      expect(stored?.last_hunted_at).toBeUndefined();
    });

    it('retires the report as incomplete after the bound of give-ups in a row', async () => {
      const reportId = await newReport();
      for (let run = 1; run < MAX_HUNT_RETRY_ATTEMPTS; run++) {
        expect(await write(reportId, gaveUp(`run-${run}`))).toEqual({
          settledByCap: false,
          keptHit: false,
          recorded: true,
        });
      }

      const result = await write(reportId, gaveUp('run-last'));

      expect(result).toEqual({ settledByCap: true, keptHit: false, recorded: true });
      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          coverage_pending: false,
          pending_technique_ids: [],
          last_hunt_status: 'incomplete',
          last_hunt_run_id: 'run-last',
          last_hunted_at: expect.any(String),
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('retired as incomplete'));
    });

    it('keeps a pending hit when a give-up sends a finished result anyway', async () => {
      const pendingHit: StoredElement = {
        space_id: SPACE,
        last_hunted_at: '2026-01-01T00:00:00.000Z',
        last_hunt_status: 'hit',
        last_hunt_run_id: 'run-hit',
        last_hunt_event_hit_count: 4,
        hunted_technique_ids: ['T1001'],
        pending_technique_ids: ['T1002'],
        coverage_pending: true,
      };
      const reportId = await newReport([pendingHit]);

      const result = await write(reportId, {
        ...gaveUp('run-gave-up'),
        completeness: 'complete',
        replayedWholeReport: true,
        searchedTechniqueIds: ['T1002'],
      });

      expect(result).toEqual({ settledByCap: false, keptHit: true, recorded: true });
      expect(await element(reportId)).toEqual({
        ...pendingHit,
        hunt_retry_count: 1,
      });
    });

    it('never downgrades a hit the report already carries', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
        },
      ]);

      for (let run = 1; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, gaveUp(`run-${run}`));
      }

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
          hunted_technique_ids: ['T1001'],
        })
      );
    });

    it('keeps a hit an earlier run recorded, and says so, when give-ups retire the report', async () => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'run-hit',
        hasConfirmedHit: true,
        completeness: 'incomplete_retryable',
        totalHits: 4,
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002'],
      });

      for (let run = 1; run < MAX_HUNT_RETRY_ATTEMPTS; run++) {
        expect(await write(reportId, gaveUp(`run-${run}`))).toEqual({
          settledByCap: false,
          keptHit: true,
          recorded: true,
        });
      }
      const result = await write(reportId, gaveUp('run-last'));

      expect(result).toEqual({ settledByCap: true, keptHit: true, recorded: true });
      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
        })
      );
    });

    it.each(['clean', 'hit', 'incomplete'])(
      'leaves a settled %s report as it was, and says nothing was recorded',
      async (status) => {
        const settled: StoredElement = {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: status,
          last_hunt_run_id: 'run-settled',
          last_hunt_event_hit_count: status === 'hit' ? 4 : 0,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: [],
          coverage_pending: false,
          hunt_retry_count: 0,
        };
        const reportId = await newReport([settled]);

        for (let run = 1; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
          expect(await write(reportId, gaveUp(`run-${run}`))).toEqual({
            settledByCap: false,
            keptHit: status === 'hit',
            recorded: false,
          });
        }

        expect(await element(reportId)).toEqual(settled);
        expect(logger.warn).not.toHaveBeenCalled();
      }
    );

    it('keeps counting after a run that grew the ledger instead of restarting', async () => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'run-progress',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002'],
      });
      expect((await element(reportId))?.hunt_retry_count).toBe(1);

      await write(reportId, gaveUp('run-gave-up'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: 2,
          coverage_pending: true,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
        })
      );
    });
  });

  // The coordinator reports a Behavior Hunt that threw, could not choose where to hunt because its
  // model call failed, or had no report text as a `generation_failed` gap with no technique ids.
  describe('a run where Behavior Hunt could not run and IOC Hunt found nothing', () => {
    const behaviorHuntFailed = (runId: string) => ({
      runId,
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable' as const,
      searchedTechniqueIds: [],
      retryableReasons: ['generation_failed' as const],
    });

    it('counts each attempt and retires the report as incomplete at the bound', async () => {
      const reportId = await newReport();

      for (let run = 1; run < MAX_HUNT_RETRY_ATTEMPTS; run++) {
        expect(await write(reportId, behaviorHuntFailed(`run-${run}`))).toEqual({
          settledByCap: false,
          keptHit: false,
          recorded: true,
        });
        const stored = await element(reportId);
        expect(stored).toEqual(
          expect.objectContaining({
            hunt_retry_count: run,
            coverage_pending: true,
            hunted_technique_ids: [],
          })
        );
        expect(stored?.last_hunted_at).toBeUndefined();
      }

      const result = await write(reportId, behaviorHuntFailed('run-last'));

      expect(result).toEqual({ settledByCap: true, keptHit: false, recorded: true });
      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          coverage_pending: false,
          pending_technique_ids: [],
          last_hunt_status: 'incomplete',
          last_hunt_run_id: 'run-last',
          last_hunted_at: expect.any(String),
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('retired as incomplete'));
    });

    it('adds to the count a continuation carries, and keeps its ledger and pending ids', async () => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'run-progress',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002'],
      });

      await write(reportId, behaviorHuntFailed('run-failed'));

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          hunt_retry_count: 2,
          coverage_pending: true,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
        })
      );
    });

    it.each(['clean', 'hit', 'incomplete'])(
      'leaves a settled %s report as it was, like a give-up, so a failed replay cannot reopen it',
      async (status) => {
        const settled: StoredElement = {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: status,
          last_hunt_run_id: 'run-settled',
          last_hunt_event_hit_count: status === 'hit' ? 4 : 0,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: [],
          coverage_pending: false,
          hunt_retry_count: 0,
        };
        const reportId = await newReport([settled]);

        const result = await write(reportId, behaviorHuntFailed('replay'));

        expect(result).toEqual({
          settledByCap: false,
          keptHit: status === 'hit',
          recorded: false,
        });
        expect(await element(reportId)).toEqual(settled);
      }
    );

    it('never retires a report whose hit still has coverage pending, so its Investigation stays open', async () => {
      const pendingHit: StoredElement = {
        space_id: SPACE,
        last_hunted_at: '2026-01-01T00:00:00.000Z',
        last_hunt_status: 'hit',
        last_hunt_run_id: 'run-hit',
        last_hunt_event_hit_count: 4,
        hunted_technique_ids: ['T1001'],
        pending_technique_ids: ['T1002'],
        coverage_pending: true,
        hunt_retry_count: 0,
      };
      const reportId = await newReport([pendingHit]);

      for (let run = 1; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
        expect(await write(reportId, behaviorHuntFailed(`run-${run}`))).toEqual({
          settledByCap: false,
          keptHit: true,
          recorded: false,
        });
      }

      expect(await element(reportId)).toEqual(pendingHit);
    });

    it('still counts on a clean report an earlier run reopened, and keeps its result at the bound', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: 'clean',
          last_hunt_run_id: 'run-clean',
          last_hunt_event_hit_count: 0,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: ['T1002'],
          coverage_pending: true,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS - 1,
        },
      ]);

      const result = await write(reportId, behaviorHuntFailed('run-over'));

      expect(result).toEqual({ settledByCap: true, keptHit: false, recorded: true });
      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          last_hunt_status: 'clean',
          last_hunt_run_id: 'run-clean',
        })
      );
    });

    it('counts on a report the technology gate skipped, since no hunt has settled it', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: new Date().toISOString(),
          last_hunt_status: 'not_applicable',
          last_hunt_run_id: 'run-gate',
          last_hunt_event_hit_count: 0,
          hunted_technique_ids: [],
          pending_technique_ids: [],
          coverage_pending: false,
          hunt_retry_count: 0,
          hunt_skip_reason: TECHNOLOGY_GATE_SKIP_REASON,
          hunt_skip_detail: 'no data',
          hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
        },
      ]);

      const result = await write(reportId, behaviorHuntFailed('replay'));

      expect(result.recorded).toBe(true);
      expect(await element(reportId)).toEqual(
        expect.objectContaining({ hunt_retry_count: 1, coverage_pending: true })
      );
    });

    it('leaves the report as it was when every retryable gap came from the environment', async () => {
      const reportId = await newReport();

      const result = await write(reportId, {
        ...behaviorHuntFailed('run-outage'),
        retryableReasons: ['index_unavailable'],
      });

      expect(result).toEqual({ settledByCap: false, keptHit: false, recorded: false });
      expect(await element(reportId)).toBeUndefined();
    });
  });

  describe('a continuation after a retryable hit', () => {
    const hitThenContinue = async (
      continuation: Pick<WriteHuntEvidenceParams, 'completeness' | 'replayedWholeReport'>
    ) => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'run-hit',
        hasConfirmedHit: true,
        completeness: 'incomplete_retryable',
        totalHits: 7,
        searchedTechniqueIds: ['T1001', 'T1002'],
        pendingTechniqueIds: ['T1003'],
      });
      const first = await element(reportId);
      await pause();
      await write(reportId, {
        runId: 'run-next',
        hasConfirmedHit: false,
        totalHits: 0,
        searchedTechniqueIds: ['T1003'],
        pendingTechniqueIds: [],
        ...continuation,
      });
      return { reportId, first, second: await element(reportId) };
    };

    it('keeps the hit, moves the hunt time, unions the ledger and settles coverage', async () => {
      const { first, second } = await hitThenContinue({ completeness: 'complete' });

      expect(second).toEqual(
        expect.objectContaining({
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 7,
          hunted_technique_ids: ['T1001', 'T1002', 'T1003'],
          pending_technique_ids: [],
          coverage_pending: false,
        })
      );
      expect(new Date(second?.last_hunted_at ?? 0).getTime()).toBeGreaterThan(
        new Date(first?.last_hunted_at ?? 0).getTime()
      );
    });

    it('lets a replay that finished complete replace the hit', async () => {
      const { second } = await hitThenContinue({
        completeness: 'complete',
        replayedWholeReport: true,
      });

      expect(second).toEqual(
        expect.objectContaining({ last_hunt_status: 'clean', last_hunt_run_id: 'run-next' })
      );
    });

    it('does not let a replay that left part of the report unsearched replace the hit', async () => {
      const { second } = await hitThenContinue({
        completeness: 'incomplete_final',
        replayedWholeReport: true,
      });

      expect(second).toEqual(
        expect.objectContaining({ last_hunt_status: 'hit', last_hunt_run_id: 'run-hit' })
      );
    });
  });

  describe('a pending technique the next run gave up on', () => {
    it('settles the report, clears the list and keeps the earlier hit', async () => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'run-1',
        hasConfirmedHit: true,
        completeness: 'incomplete_retryable',
        totalHits: 4,
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002', 'T1003'],
      });
      await pause();

      // The coordinator ends this run `incomplete_final`: extraction did not return the pending
      // ids, so nothing was searched and nothing is left pending.
      await write(reportId, {
        runId: 'run-2',
        hasConfirmedHit: false,
        completeness: 'incomplete_final',
        searchedTechniqueIds: [],
        pendingTechniqueIds: [],
      });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-1',
          last_hunt_event_hit_count: 4,
          hunted_technique_ids: ['T1001'],
          pending_technique_ids: [],
          coverage_pending: false,
        })
      );
    });

    it('stamps a report that had no hit, so it leaves the candidate pool', async () => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'run-1',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002'],
      });
      expect((await element(reportId))?.last_hunted_at).toBeUndefined();

      await write(reportId, {
        runId: 'run-2',
        hasConfirmedHit: false,
        completeness: 'incomplete_final',
        searchedTechniqueIds: [],
        pendingTechniqueIds: [],
      });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          last_hunted_at: expect.any(String),
          last_hunt_status: 'incomplete',
          last_hunt_run_id: 'run-2',
          pending_technique_ids: [],
          coverage_pending: false,
        })
      );
    });
  });

  it('keeps the recorded pending ids when Tier 2 did not run, and replaces them when it did', async () => {
    // Seeded rather than written, so the two retryable runs below stay under the retry bound.
    const reportId = await newReport([
      {
        space_id: SPACE,
        hunted_technique_ids: ['T1001'],
        pending_technique_ids: ['T1002', 'T1003'],
        coverage_pending: true,
      },
    ]);

    await write(reportId, {
      runId: 'run-2',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      searchedTechniqueIds: ['T1004'],
    });
    expect((await element(reportId))?.pending_technique_ids).toEqual(['T1002', 'T1003']);

    await write(reportId, {
      runId: 'run-3',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      searchedTechniqueIds: ['T1002'],
      pendingTechniqueIds: ['T1003', 'T1005'],
    });
    expect(await element(reportId)).toEqual(
      expect.objectContaining({
        pending_technique_ids: ['T1003', 'T1005'],
        hunted_technique_ids: ['T1001', 'T1004', 'T1002'],
        coverage_pending: true,
      })
    );
  });

  it('leaves alert attribution and other spaces evidence untouched', async () => {
    const reportId = await newReport([
      {
        space_id: SPACE,
        alert_hits_total: 5,
        alert_hits: { window: '7d', ioc_match_hits: 5 },
      },
      {
        space_id: 'other',
        last_hunted_at: '2026-01-01T00:00:00.000Z',
        last_hunt_status: 'clean',
        last_hunt_run_id: 'other-run',
        hunted_technique_ids: ['T9999'],
        coverage_pending: false,
      },
    ]);

    await write(reportId, {
      runId: 'run-1',
      hasConfirmedHit: true,
      completeness: 'incomplete_retryable',
      totalHits: 2,
      searchedTechniqueIds: ['T1001'],
      pendingTechniqueIds: ['T1002'],
    });

    expect(await element(reportId)).toEqual(
      expect.objectContaining({
        alert_hits_total: 5,
        alert_hits: { window: '7d', ioc_match_hits: 5 },
        last_hunt_status: 'hit',
      })
    );
    expect(await element(reportId, 'other')).toEqual({
      space_id: 'other',
      last_hunted_at: '2026-01-01T00:00:00.000Z',
      last_hunt_status: 'clean',
      last_hunt_run_id: 'other-run',
      hunted_technique_ids: ['T9999'],
      coverage_pending: false,
    });
  });

  it('treats an element written before the ledger existed as not pending', async () => {
    const reportId = await newReport([
      {
        space_id: SPACE,
        last_hunted_at: '2026-01-01T00:00:00.000Z',
        last_hunt_status: 'hit',
        last_hunt_run_id: 'old-run',
        last_hunt_event_hit_count: 3,
      },
    ]);

    await write(reportId, {
      runId: 'run-new',
      hasConfirmedHit: false,
      completeness: 'complete',
      searchedTechniqueIds: ['T1001'],
    });

    // No `coverage_pending` flag means no continuation, so the new result replaces the old one.
    expect(await element(reportId)).toEqual(
      expect.objectContaining({
        last_hunt_status: 'clean',
        last_hunt_run_id: 'run-new',
        hunted_technique_ids: ['T1001'],
        coverage_pending: false,
      })
    );
  });

  describe('a ledger that is already full', () => {
    const fullLedger = Array.from({ length: MAX_HUNT_TECHNIQUE_IDS }, (_, index) => `T${index}`);

    it('settles coverage, drops the new ids and stamps the report so it leaves the sweep pool', async () => {
      // An element a retryable no-hit run left behind: a ledger and pending ids, but no stamp.
      const reportId = await newReport([
        {
          space_id: SPACE,
          hunted_technique_ids: fullLedger,
          pending_technique_ids: ['X1', 'X2'],
          coverage_pending: true,
        },
      ]);

      await write(reportId, {
        runId: 'run-over',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['X1', 'X2'],
        pendingTechniqueIds: ['X3'],
      });

      const stored = await element(reportId);
      expect(stored?.hunted_technique_ids).toEqual(fullLedger);
      expect(stored).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          pending_technique_ids: [],
          last_hunt_status: 'incomplete',
          last_hunt_run_id: 'run-over',
          last_hunted_at: expect.any(String),
        })
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('coverage was settled'));
    });

    it('still keeps a pending hit when the cap settles a continuation', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
          hunted_technique_ids: fullLedger,
          pending_technique_ids: ['X1'],
          coverage_pending: true,
        },
      ]);

      await write(reportId, {
        runId: 'run-over',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['X1'],
        pendingTechniqueIds: ['X2'],
      });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          coverage_pending: false,
          last_hunt_status: 'hit',
          last_hunt_run_id: 'run-hit',
          last_hunt_event_hit_count: 4,
        })
      );
    });
  });

  it('rejects a write for a report that does not exist', async () => {
    await expect(
      write('no-such-report', {
        runId: 'run-1',
        hasConfirmedHit: true,
        completeness: 'complete',
        searchedTechniqueIds: ['T1001'],
      })
    ).rejects.toThrow();
  });

  describe('a technology gate stamp', () => {
    const stamp = (reportId: string, runId = 'gate-run') =>
      writeTechnologyGateStamp(
        esClient,
        { spaceId: SPACE, reportId, runId, skipDetail: 'Siemens APE1808: nothing matched' },
        logger
      );

    const currentSkip = (): StoredElement => ({
      ...olderSkip(),
      last_hunted_at: new Date().toISOString(),
      hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
    });

    const olderSkip = (): StoredElement => ({
      space_id: SPACE,
      last_hunted_at: '2026-01-01T00:00:00.000Z',
      last_hunt_status: 'not_applicable',
      last_hunt_run_id: 'old-gate-run',
      last_hunt_event_hit_count: 0,
      coverage_pending: false,
      pending_technique_ids: [],
      hunt_retry_count: 0,
      hunt_skip_reason: TECHNOLOGY_GATE_SKIP_REASON,
      hunt_skip_detail: 'old detail',
      hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION - 1,
    });

    it('stamps a never-hunted report as not applicable and settled', async () => {
      const reportId = await newReport();

      expect(await stamp(reportId)).toEqual({ recorded: true });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          last_hunt_status: 'not_applicable',
          last_hunt_run_id: 'gate-run',
          last_hunt_event_hit_count: 0,
          coverage_pending: false,
          pending_technique_ids: [],
          hunt_retry_count: 0,
          hunt_skip_reason: TECHNOLOGY_GATE_SKIP_REASON,
          hunt_skip_detail: 'Siemens APE1808: nothing matched',
          hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
          last_hunted_at: expect.any(String),
        })
      );
    });

    it('creates the space element when the report has none, and leaves other spaces alone', async () => {
      const reportId = await newReport([{ space_id: 'other', last_hunt_status: 'hit' }]);

      await stamp(reportId);

      expect(await element(reportId)).toEqual(
        expect.objectContaining({ last_hunt_status: 'not_applicable' })
      );
      expect(await element(reportId, 'other')).toEqual({
        space_id: 'other',
        last_hunt_status: 'hit',
      });
    });

    it('does nothing to a report a real hunt already stamped', async () => {
      const reportId = await newReport();
      await write(reportId, { runId: 'hunt-run', hasConfirmedHit: true, completeness: 'complete' });
      const before = await element(reportId);

      expect(await stamp(reportId)).toEqual({ recorded: false });

      expect(await element(reportId)).toEqual(before);
    });

    it('does nothing to a report whose earlier hunt ended retryable with work recorded', async () => {
      const reportId = await newReport();
      await write(reportId, {
        runId: 'hunt-run',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002'],
      });
      const before = await element(reportId);

      expect(await stamp(reportId)).toEqual({ recorded: false });

      expect(await element(reportId)).toEqual(before);
    });

    it('does nothing to a stamped report that still has coverage pending', async () => {
      const reportId = await newReport([
        {
          space_id: SPACE,
          last_hunted_at: '2026-01-01T00:00:00.000Z',
          last_hunt_status: 'hit',
          coverage_pending: true,
        },
      ]);

      expect(await stamp(reportId)).toEqual({ recorded: false });

      expect((await element(reportId))?.last_hunt_status).toBe('hit');
    });

    it('is idempotent when two stamps race', async () => {
      const reportId = await newReport();

      const results = await Promise.all([stamp(reportId, 'run-a'), stamp(reportId, 'run-b')]);

      expect(results.filter(({ recorded }) => recorded)).toHaveLength(1);
      expect((await element(reportId))?.last_hunt_status).toBe('not_applicable');
    });

    it('is cleared by a real hunt that stamps the report afterward', async () => {
      const reportId = await newReport([olderSkip()]);

      await write(reportId, {
        runId: 'hunt-run',
        hasConfirmedHit: false,
        completeness: 'complete',
      });

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({ last_hunt_status: 'clean', last_hunt_run_id: 'hunt-run' })
      );
      expect(stored?.hunt_skip_reason).toBeUndefined();
      expect(stored?.hunt_skip_detail).toBeUndefined();
      expect(stored?.hunt_skip_version).toBeUndefined();
    });

    it('is overwritten by a restamp after the gate version moved on', async () => {
      const reportId = await newReport([olderSkip()]);

      expect(await stamp(reportId, 'new-gate-run')).toEqual({ recorded: true });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          last_hunt_run_id: 'new-gate-run',
          hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
          hunt_skip_detail: 'Siemens APE1808: nothing matched',
        })
      );
    });

    it('is overwritten by a restamp once the skip has expired', async () => {
      const reportId = await newReport([
        {
          ...currentSkip(),
          last_hunted_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
        },
      ]);

      expect(await stamp(reportId, 'recheck-run')).toEqual({ recorded: true });

      expect(await element(reportId)).toEqual(
        expect.objectContaining({
          last_hunt_run_id: 'recheck-run',
          hunt_skip_detail: 'Siemens APE1808: nothing matched',
        })
      );
    });

    it('does not overwrite a stamp from the current gate version', async () => {
      const reportId = await newReport([currentSkip()]);

      expect(await stamp(reportId, 'again')).toEqual({ recorded: false });

      expect((await element(reportId))?.last_hunt_run_id).toBe('old-gate-run');
    });

    it('lets a real re-hunt of a current skip stamp retire as incomplete, clearing the gate record', async () => {
      const reportId = await newReport([currentSkip()]);
      const retryable = (runId: string) => ({
        runId,
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable' as const,
        searchedTechniqueIds: ['T1001'],
      });
      for (let run = 1; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, retryable(`run-${run}`));
      }

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({ last_hunt_status: 'incomplete', last_hunt_run_id: 'run-3' })
      );
      expect(stored?.hunt_skip_reason).toBeUndefined();
      expect(stored?.hunt_skip_version).toBeUndefined();
    });

    it('lets a re-hunt of a current skip stamp give up and retire as incomplete, so it stops being picked', async () => {
      const reportId = await newReport([currentSkip()]);
      const gaveUp = (runId: string) => ({
        runId,
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable' as const,
        gaveUp: true,
      });
      for (let run = 1; run <= MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, gaveUp(`run-${run}`));
      }

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({ last_hunt_status: 'incomplete', coverage_pending: false })
      );
      expect(stored?.hunt_skip_version).toBeUndefined();
    });

    it('lets a re-hunt of a stale skip give up and retire as incomplete, so it stops being picked', async () => {
      const reportId = await newReport([olderSkip()]);
      const gaveUp = (runId: string) => ({
        runId,
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable' as const,
        gaveUp: true,
      });
      for (let run = 1; run < MAX_HUNT_RETRY_ATTEMPTS; run++) {
        await write(reportId, gaveUp(`run-${run}`));
        // Still the stale skip stamp: the report keeps being picked while it retries.
        expect((await element(reportId))?.last_hunt_status).toBe('not_applicable');
      }

      await write(reportId, gaveUp('run-last'));

      const stored = await element(reportId);
      expect(stored).toEqual(
        expect.objectContaining({
          last_hunt_status: 'incomplete',
          last_hunt_run_id: 'run-last',
          coverage_pending: false,
        })
      );
      expect(stored?.hunt_skip_version).toBeUndefined();
    });
  });
});
