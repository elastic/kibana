/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIncompleteReason } from '@kbn/alertzero-common';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { MAX_HUNT_TECHNIQUE_IDS } from './hunt_technique_limit';
import {
  countsTowardRetryBound,
  deriveLastHuntStatus,
  MAX_HUNT_RETRY_ATTEMPTS,
  shouldStampHunt,
  MAX_SKIP_DETAIL_LENGTH,
  TECHNOLOGY_GATE_SKIP_REASON,
  writeHuntEvidence,
  writeTechnologyGateStamp,
} from './write_hunt_evidence';
import { CURRENT_TECHNOLOGY_GATE_VERSION } from './technology_gate_version';
import type { WriteHuntEvidenceParams } from './write_hunt_evidence';

describe('deriveLastHuntStatus', () => {
  it('collapses to exactly the three statuses the UI labels', () => {
    expect(deriveLastHuntStatus({ hasConfirmedHit: true, completeness: 'complete' })).toBe('hit');
    expect(deriveLastHuntStatus({ hasConfirmedHit: true, completeness: 'incomplete_final' })).toBe(
      'hit'
    );
    expect(deriveLastHuntStatus({ hasConfirmedHit: false, completeness: 'complete' })).toBe(
      'clean'
    );
    expect(
      deriveLastHuntStatus({ hasConfirmedHit: false, completeness: 'incomplete_retryable' })
    ).toBe('incomplete');
    expect(deriveLastHuntStatus({ hasConfirmedHit: false, completeness: 'incomplete_final' })).toBe(
      'incomplete'
    );
  });

  it('a confirmed hit wins over completeness', () => {
    expect(
      deriveLastHuntStatus({ hasConfirmedHit: true, completeness: 'incomplete_retryable' })
    ).toBe('hit');
  });
});

describe('shouldStampHunt', () => {
  it.each(['complete', 'incomplete_final', 'incomplete_retryable'] as const)(
    'stamps a confirmed hit on a %s run',
    (completeness) => {
      expect(shouldStampHunt({ hasConfirmedHit: true, completeness })).toBe(true);
    }
  );

  it.each(['complete', 'incomplete_final'] as const)(
    'stamps a %s run that found nothing, since repeating it could not cover more',
    (completeness) => {
      expect(shouldStampHunt({ hasConfirmedHit: false, completeness })).toBe(true);
    }
  );

  it('does not stamp a retryable run that found nothing, so the report stays eligible', () => {
    expect(shouldStampHunt({ hasConfirmedHit: false, completeness: 'incomplete_retryable' })).toBe(
      false
    );
  });
});

describe('countsTowardRetryBound', () => {
  it.each([
    ['query_ungrounded'],
    ['quote_ungrounded'],
    ['query_out_of_scope'],
    ['generation_failed'],
    ['execute_failed'],
  ] as const)('counts a run with a gap that can repeat on the same report (%s)', (reason) => {
    expect(countsTowardRetryBound([reason])).toBe(true);
  });

  it('does not count a run whose retryable gaps all came from the environment', () => {
    expect(
      countsTowardRetryBound([
        'index_unavailable',
        'search_partial',
        'catalog_unavailable',
        'extraction_pending',
      ])
    ).toBe(false);
  });

  it('counts a run that mixes an environment gap with one that can repeat', () => {
    expect(countsTowardRetryBound(['index_unavailable', 'generation_failed'])).toBe(true);
  });

  it.each([[undefined], [[]]])('counts when no reasons arrived (%p)', (reasons) => {
    expect(countsTowardRetryBound(reasons)).toBe(true);
  });
});

describe('writeHuntEvidence', () => {
  const logger = loggingSystemMock.createLogger();
  const makeEsClient = (
    stored?: Array<{
      space_id: string;
      coverage_pending: boolean;
      hunt_retry_count?: number;
      last_hunt_status?: string;
    }>,
    result?: 'updated' | 'noop'
  ) => ({
    update: jest.fn().mockResolvedValue({
      ...(result ? { result } : {}),
      ...(stored ? { get: { _source: { evidence: stored } } } : {}),
    }),
  });
  const write = (esClient: ReturnType<typeof makeEsClient>, params: WriteHuntEvidenceParams) =>
    writeHuntEvidence(esClient as never, params, logger);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('writes the evidence fields the candidate selection gate filters on', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: true,
      completeness: 'complete',
      totalHits: 3,
    });

    expect(esClient.update).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.kibana-threat-reports',
        id: 'report-1',
        retry_on_conflict: 3,
        script: expect.objectContaining({
          lang: 'painless',
          source: expect.stringContaining('last_hunted_at'),
          params: expect.objectContaining({
            space_id: 'default',
            last_hunt_status: 'hit',
            last_hunt_run_id: 'run-1',
            last_hunt_event_hit_count: 3,
          }),
        }),
      })
    );
  });

  it('keys the evidence element by space, matching the candidate selection gate', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'hunt-space',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
    });

    const [{ script }] = esClient.update.mock.calls[0];
    expect(script.source).toEqual(expect.stringContaining('space_id'));
    expect(script.params.space_id).toBe('hunt-space');
  });

  it('never sets alert_hits* keys, which belong to the Attribute Alerts writer on the same element', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
    });

    const [{ script }] = esClient.update.mock.calls[0];
    expect(script.source).not.toContain('alert_hits');
  });

  it('records a real zero hit count rather than dropping it, distinct from never searched', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
    });

    expect(esClient.update.mock.calls[0][0].script.params.last_hunt_event_hit_count).toBe(0);
  });
  it('stamps the gate and marks nothing pending on a complete run', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
    });

    expect(esClient.update.mock.calls[0][0].script.params).toEqual(
      expect.objectContaining({ stamp: true, coverage_pending: false })
    );
  });

  it('records a confirmed hit on a retryable run and leaves coverage pending', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: true,
      completeness: 'incomplete_retryable',
      totalHits: 5,
    });

    expect(esClient.update.mock.calls[0][0].script.params).toEqual(
      expect.objectContaining({
        stamp: true,
        last_hunt_status: 'hit',
        last_hunt_event_hit_count: 5,
        coverage_pending: true,
      })
    );
  });

  it('writes only the ledger on a retryable run with no hit, so the stamp stays unset', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    const [{ script }] = esClient.update.mock.calls[0];
    expect(script.params).toEqual(
      expect.objectContaining({
        stamp: false,
        coverage_pending: true,
        searched_technique_ids: ['T1001'],
      })
    );
    // The script applies the stamp keys only under `params.stamp`, or when a bound settled the run.
    expect(script.source).toMatch(/if \(params\.stamp \|\| settledByCap \|\| settledByRetries\)/);
  });

  it('writes nothing for a retryable run with no hit that searched nothing', async () => {
    const esClient = makeEsClient();

    const result = await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: [],
    });

    expect(esClient.update).not.toHaveBeenCalled();
    expect(result).toEqual({ settledByCap: false, keptHit: false, recorded: false });
  });

  describe('a retryable run that searched nothing and names its gaps', () => {
    const searchedNothing = {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable' as const,
      totalHits: 0,
      searchedTechniqueIds: [],
    };

    it('records the attempt when Behavior Hunt could not run, so it counts toward the retry bound', async () => {
      const esClient = makeEsClient();

      const result = await write(esClient, {
        ...searchedNothing,
        retryableReasons: ['generation_failed'],
      });

      expect(esClient.update).toHaveBeenCalledTimes(1);
      expect(esClient.update.mock.calls[0][0].script.params).toEqual(
        expect.objectContaining({
          stamp: false,
          coverage_pending: true,
          count_run: true,
          gave_up: false,
          attempt_only: true,
          searched_technique_ids: [],
          pending_technique_ids: null,
          max_retries: MAX_HUNT_RETRY_ATTEMPTS,
        })
      );
      expect(result).toEqual({ settledByCap: false, keptHit: false, recorded: true });
    });

    it.each<[string, Partial<WriteHuntEvidenceParams>]>([
      ['searched a technique', { searchedTechniqueIds: ['T1001'] }],
      ['left a technique pending', { pendingTechniqueIds: ['T1002'] }],
      ['confirmed a hit', { hasConfirmedHit: true }],
      ['settled the report', { completeness: 'incomplete_final' }],
      ['gave up', { gaveUp: true }],
    ])('does not call it attempt-only when the run %s', async (_label, overrides) => {
      const esClient = makeEsClient();

      await write(esClient, {
        ...searchedNothing,
        retryableReasons: ['generation_failed'],
        ...overrides,
      });

      expect(esClient.update.mock.calls[0][0].script.params.attempt_only).toBe(false);
    });

    it('says nothing was recorded, and that the hit is kept, when the report carries a hit', async () => {
      const esClient = makeEsClient(
        [{ space_id: 'default', coverage_pending: true, last_hunt_status: 'hit' }],
        'noop'
      );

      const result = await write(esClient, {
        ...searchedNothing,
        retryableReasons: ['generation_failed'],
      });

      expect(result).toEqual({ settledByCap: false, keptHit: true, recorded: false });
    });

    it('records the attempt when an environment gap comes with one that can repeat', async () => {
      const esClient = makeEsClient();

      await write(esClient, {
        ...searchedNothing,
        retryableReasons: ['index_unavailable', 'generation_failed'],
      });

      expect(esClient.update).toHaveBeenCalledTimes(1);
      expect(esClient.update.mock.calls[0][0].script.params.count_run).toBe(true);
    });

    it.each<[string, HuntIncompleteReason[]]>([
      ['no reason', []],
      ['only environment gaps', ['index_unavailable', 'search_partial', 'extraction_pending']],
    ])('writes nothing when the run names %s', async (_label, retryableReasons) => {
      const esClient = makeEsClient();

      const result = await write(esClient, { ...searchedNothing, retryableReasons });

      expect(esClient.update).not.toHaveBeenCalled();
      expect(result).toEqual({ settledByCap: false, keptHit: false, recorded: false });
    });

    it('reports the retirement, naming the gap, once the attempt reaches the retry bound', async () => {
      const esClient = makeEsClient([
        { space_id: 'default', coverage_pending: false, hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS },
      ]);

      const result = await write(esClient, {
        ...searchedNothing,
        retryableReasons: ['generation_failed'],
      });

      expect(result).toEqual({ settledByCap: true, keptHit: false, recorded: true });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          "retired as incomplete instead of being retried again. Last run's retryable gaps: generation_failed."
        )
      );
    });
  });

  it('unions the searched ids into the ledger rather than replacing it, within the cap', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
      searchedTechniqueIds: ['T1001', 'T1002'],
    });

    const [{ script }] = esClient.update.mock.calls[0];
    expect(script.params.searched_technique_ids).toEqual(['T1001', 'T1002']);
    expect(script.params.max_ids).toBe(MAX_HUNT_TECHNIQUE_IDS);
    expect(script.source).toContain('ids.addAll(el.hunted_technique_ids)');
  });

  it('sends an empty ledger update when the run reported no searched ids', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
    });

    expect(esClient.update.mock.calls[0][0].script.params.searched_technique_ids).toEqual([]);
  });

  it('still never touches alert_hits* keys when writing the ledger', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    expect(esClient.update.mock.calls[0][0].script.source).not.toContain('alert_hits');
  });

  it('keeps an earlier hit when a continuation finds nothing, but still moves the hunt time', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-2',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
      searchedTechniqueIds: ['T1002'],
    });

    const [{ script }] = esClient.update.mock.calls[0];
    // A continuation is an element that is still `coverage_pending` with a `hit` stamped; the
    // new status is not a hit, so only `last_hunted_at` is written.
    expect(script.source).toContain(
      "boolean keepHit = !params.replayed_whole_report && el.coverage_pending == true && el.last_hunt_status == 'hit' && params.last_hunt_status != 'hit';"
    );
    expect(script.source).toContain('boolean keepResult = keepHit ||');
    expect(script.source).toMatch(
      /if \(!keepResult\) \{[^}]*last_hunt_status[^}]*last_hunt_run_id/s
    );
    expect(script.params.last_hunt_status).toBe('clean');
  });

  it('settles coverage_pending when the union would not fit the cap', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    const [{ script }] = esClient.update.mock.calls[0];
    expect(script.source).toContain(
      'boolean pending = params.coverage_pending && ids.size() <= params.max_ids;'
    );
    expect(script.params.coverage_pending).toBe(true);
  });

  it('stamps the report when the cap is what settled a retryable run, so it leaves the sweep pool', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    const [{ script }] = esClient.update.mock.calls[0];
    // The run itself does not stamp (it is retryable and found nothing), so the script has to.
    expect(script.params.stamp).toBe(false);
    expect(script.params.last_hunt_status).toBe('incomplete');
    expect(script.source).toContain('boolean settledByCap = params.coverage_pending && !pending;');
    expect(script.source).toContain('if (params.stamp || settledByCap || settledByRetries) {');
  });

  it('sends the retry bound, which the script uses to retire a report that never settles', async () => {
    const esClient = makeEsClient();

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    const [{ script }] = esClient.update.mock.calls[0];
    expect(script.params.max_retries).toBe(MAX_HUNT_RETRY_ATTEMPTS);
    expect(script.source).toContain('boolean settledByRetries = retries >= params.max_retries;');
  });

  it('warns when the retry bound retired a report that wanted to continue', async () => {
    const esClient = makeEsClient([
      { space_id: 'default', coverage_pending: false, hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS },
    ]);

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('retired as incomplete'));
  });

  it('names the last run retryable gaps in the retirement warning', async () => {
    const esClient = makeEsClient([
      { space_id: 'default', coverage_pending: false, hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS },
    ]);

    await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
      retryableReasons: ['query_ungrounded', 'index_unavailable'],
    });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Last run's retryable gaps: query_ungrounded, index_unavailable.")
    );
  });

  describe('a manual replay of the whole report', () => {
    const pendingHitRun = {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-2',
      hasConfirmedHit: false,
      completeness: 'complete' as const,
      totalHits: 0,
    };

    it('lets the replay replace a pending hit, since it searched everything', async () => {
      const esClient = makeEsClient();

      await write(esClient, { ...pendingHitRun, replayedWholeReport: true });

      const [{ script }] = esClient.update.mock.calls[0];
      expect(script.params.replayed_whole_report).toBe(true);
      expect(script.source).toContain('boolean keepHit = !params.replayed_whole_report &&');
    });

    it.each(['incomplete_final', 'incomplete_retryable'] as const)(
      'does not let a replay that ended %s overrule a hit, since it left part of the report unsearched',
      async (completeness) => {
        const esClient = makeEsClient();

        await write(esClient, {
          ...pendingHitRun,
          completeness,
          searchedTechniqueIds: ['T1001'],
          replayedWholeReport: true,
        });

        expect(esClient.update.mock.calls[0][0].script.params.replayed_whole_report).toBe(false);
      }
    );

    it('keeps the guard on for a run that is not a replay', async () => {
      const esClient = makeEsClient();

      await write(esClient, pendingHitRun);

      expect(esClient.update.mock.calls[0][0].script.params.replayed_whole_report).toBe(false);
    });
  });

  describe('pending techniques', () => {
    const retryable = {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable' as const,
      totalHits: 0,
    };

    it("sends the run's pending ids so they replace what the report recorded", async () => {
      const esClient = makeEsClient();

      await write(esClient, {
        ...retryable,
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002', 'T1003'],
      });

      const [{ script }] = esClient.update.mock.calls[0];
      expect(script.params.pending_technique_ids).toEqual(['T1002', 'T1003']);
      expect(script.source).toContain('el.pending_technique_ids = pendingIds;');
    });

    it('sends null when Tier 2 did not run, so the report keeps what it recorded', async () => {
      const esClient = makeEsClient();

      await write(esClient, { ...retryable, hasConfirmedHit: true, searchedTechniqueIds: [] });

      expect(esClient.update.mock.calls[0][0].script.params.pending_technique_ids).toBeNull();
      expect(esClient.update.mock.calls[0][0].script.source).toContain(
        'params.pending_technique_ids != null'
      );
    });

    it('clears the pending ids whenever coverage is settled', async () => {
      const esClient = makeEsClient();

      await write(esClient, {
        ...retryable,
        completeness: 'complete',
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: [],
      });

      expect(esClient.update.mock.calls[0][0].script.source).toContain(
        'el.pending_technique_ids = new ArrayList();'
      );
    });

    it('records pending ids even when the run searched nothing and found nothing', async () => {
      const esClient = makeEsClient();

      await write(esClient, {
        ...retryable,
        searchedTechniqueIds: [],
        pendingTechniqueIds: ['T1002'],
      });

      expect(esClient.update).toHaveBeenCalledTimes(1);
    });

    it('still writes nothing when the run searched nothing and left nothing pending', async () => {
      const esClient = makeEsClient();

      await write(esClient, {
        ...retryable,
        searchedTechniqueIds: [],
        pendingTechniqueIds: [],
      });

      expect(esClient.update).not.toHaveBeenCalled();
    });
  });

  describe('a hunt child that gave up waiting for the coordinator', () => {
    const gaveUp = {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable' as const,
      totalHits: 0,
      gaveUp: true,
    };

    it('records the attempt even though it searched nothing and left nothing pending', async () => {
      const esClient = makeEsClient();

      await write(esClient, gaveUp);

      expect(esClient.update).toHaveBeenCalledTimes(1);
      expect(esClient.update.mock.calls[0][0].script.params).toEqual(
        expect.objectContaining({
          stamp: false,
          coverage_pending: true,
          count_run: true,
          searched_technique_ids: [],
          pending_technique_ids: null,
          last_hunt_status: 'incomplete',
          max_retries: MAX_HUNT_RETRY_ATTEMPTS,
        })
      );
    });

    it('leaves the report eligible while it is under the retry bound', async () => {
      const esClient = makeEsClient([
        { space_id: 'default', coverage_pending: true, hunt_retry_count: 1 },
      ]);

      expect(await write(esClient, gaveUp)).toEqual({
        settledByCap: false,
        keptHit: false,
        recorded: true,
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('reports the retirement once the attempt reaches the retry bound', async () => {
      const esClient = makeEsClient([
        { space_id: 'default', coverage_pending: false, hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS },
      ]);

      expect(await write(esClient, gaveUp)).toEqual({
        settledByCap: true,
        keptHit: false,
        recorded: true,
      });
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('retired as incomplete'));
    });

    it('says the report keeps a hit an earlier run recorded when the attempt retired it', async () => {
      const esClient = makeEsClient([
        {
          space_id: 'default',
          coverage_pending: false,
          hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          last_hunt_status: 'hit',
        },
      ]);

      expect(await write(esClient, gaveUp)).toEqual({
        settledByCap: true,
        keptHit: true,
        recorded: true,
      });
    });

    it('ignores the result fields a give-up sends, and records only the attempt', async () => {
      const esClient = makeEsClient([
        { space_id: 'default', coverage_pending: true, last_hunt_status: 'hit' },
      ]);

      const result = await write(esClient, {
        ...gaveUp,
        hasConfirmedHit: true,
        completeness: 'complete',
        totalHits: 5,
        searchedTechniqueIds: ['T1001'],
        pendingTechniqueIds: ['T1002'],
        replayedWholeReport: true,
        retryableReasons: ['index_unavailable'],
      });

      expect(esClient.update.mock.calls[0][0].script.params).toEqual(
        expect.objectContaining({
          stamp: false,
          coverage_pending: true,
          count_run: true,
          gave_up: true,
          last_hunt_status: 'incomplete',
          last_hunt_event_hit_count: 0,
          searched_technique_ids: [],
          pending_technique_ids: null,
          replayed_whole_report: false,
        })
      );
      expect(result).toEqual({ settledByCap: false, keptHit: true, recorded: true });
    });

    it('tells the script it is a give-up, and only for a give-up', async () => {
      const gaveUpClient = makeEsClient();
      await write(gaveUpClient, gaveUp);
      const finishedClient = makeEsClient();
      await write(finishedClient, { ...gaveUp, gaveUp: false, searchedTechniqueIds: ['T1001'] });

      expect(gaveUpClient.update.mock.calls[0][0].script.params.gave_up).toBe(true);
      expect(finishedClient.update.mock.calls[0][0].script.params.gave_up).toBe(false);
    });

    it('says nothing was recorded when the report was already settled, so the write changed nothing', async () => {
      const esClient = makeEsClient(
        [
          {
            space_id: 'default',
            coverage_pending: false,
            hunt_retry_count: MAX_HUNT_RETRY_ATTEMPTS,
          },
        ],
        'noop'
      );

      expect(await write(esClient, gaveUp)).toEqual({
        settledByCap: false,
        keptHit: false,
        recorded: false,
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('says the attempt was recorded when it counted on a report that is not settled', async () => {
      const esClient = makeEsClient(
        [{ space_id: 'default', coverage_pending: true, hunt_retry_count: 1 }],
        'updated'
      );

      expect(await write(esClient, gaveUp)).toEqual({
        settledByCap: false,
        keptHit: false,
        recorded: true,
      });
    });
  });

  it('does not call a hit the run confirmed itself a kept hit', async () => {
    const esClient = makeEsClient([
      { space_id: 'default', coverage_pending: true, last_hunt_status: 'hit' },
    ]);

    const result = await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: true,
      completeness: 'incomplete_retryable',
      totalHits: 2,
      searchedTechniqueIds: ['T1001'],
    });

    expect(result).toEqual({ settledByCap: false, keptHit: false, recorded: true });
  });

  it('warns when the cap settled a run that wanted to continue', async () => {
    const esClient = makeEsClient([{ space_id: 'default', coverage_pending: false }]);

    const result = await write(esClient, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('coverage was settled'));
    expect(result).toEqual({ settledByCap: true, keptHit: false, recorded: true });
  });

  it('does not warn when the run is still pending, or when it never wanted to continue', async () => {
    const pending = makeEsClient([{ space_id: 'default', coverage_pending: true }]);
    const stillPending = await write(pending, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-1',
      hasConfirmedHit: false,
      completeness: 'incomplete_retryable',
      totalHits: 0,
      searchedTechniqueIds: ['T1001'],
    });

    const done = makeEsClient([{ space_id: 'default', coverage_pending: false }]);
    const finished = await write(done, {
      spaceId: 'default',
      reportId: 'report-1',
      runId: 'run-2',
      hasConfirmedHit: false,
      completeness: 'complete',
      totalHits: 0,
      searchedTechniqueIds: ['T1002'],
    });

    expect(logger.warn).not.toHaveBeenCalled();
    expect(stillPending).toEqual({ settledByCap: false, keptHit: false, recorded: true });
    expect(finished).toEqual({ settledByCap: false, keptHit: false, recorded: true });
  });
});

describe('writeTechnologyGateStamp', () => {
  const logger = loggingSystemMock.createLogger();
  const makeEsClient = (result: 'updated' | 'noop' = 'updated') => ({
    update: jest.fn().mockResolvedValue({ result }),
  });
  const stamp = (esClient: ReturnType<typeof makeEsClient>, skipDetail = 'checked: nothing') =>
    writeTechnologyGateStamp(
      esClient as never,
      {
        spaceId: 'hunt-space',
        reportId: 'report-1',
        runId: 'run-1',
        skipDetail,
      },
      logger
    );

  it('sends the skip fields and the gate version to the same script a hunt uses', async () => {
    const esClient = makeEsClient();

    await stamp(esClient);

    const [{ index, id, script }] = esClient.update.mock.calls[0];
    expect(index).toBe('.kibana-threat-reports');
    expect(id).toBe('report-1');
    expect(script.params).toEqual(
      expect.objectContaining({
        space_id: 'hunt-space',
        not_applicable: true,
        last_hunt_run_id: 'run-1',
        skip_reason: TECHNOLOGY_GATE_SKIP_REASON,
        skip_detail: 'checked: nothing',
        skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
        current_gate_version: CURRENT_TECHNOLOGY_GATE_VERSION,
      })
    );
  });

  it('bounds the detail it stores', async () => {
    const esClient = makeEsClient();

    await stamp(esClient, 'x'.repeat(MAX_SKIP_DETAIL_LENGTH + 100));

    expect(esClient.update.mock.calls[0][0].script.params.skip_detail).toHaveLength(
      MAX_SKIP_DETAIL_LENGTH
    );
  });

  it('says whether the write changed the report', async () => {
    expect(await stamp(makeEsClient('updated'))).toEqual({ recorded: true });
    expect(await stamp(makeEsClient('noop'))).toEqual({ recorded: false });
  });

  it('lets a failed write reach the caller, which must not report a skip', async () => {
    const esClient = { update: jest.fn().mockRejectedValue(new Error('mapping')) };

    await expect(stamp(esClient as never)).rejects.toThrow('mapping');
  });

  it('gives a real hunt the gate version too, so it can tell a stale skip stamp', async () => {
    const esClient = makeEsClient();

    await writeHuntEvidence(
      esClient as never,
      {
        spaceId: 'default',
        reportId: 'report-1',
        runId: 'run-1',
        hasConfirmedHit: false,
        completeness: 'complete',
        totalHits: 0,
      },
      logger
    );

    expect(esClient.update.mock.calls[0][0].script.params).toEqual(
      expect.objectContaining({
        not_applicable: false,
        current_gate_version: CURRENT_TECHNOLOGY_GATE_VERSION,
      })
    );
  });
});
