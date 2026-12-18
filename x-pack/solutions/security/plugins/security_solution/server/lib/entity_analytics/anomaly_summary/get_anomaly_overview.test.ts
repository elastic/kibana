/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { MlPluginSetup } from '@kbn/ml-plugin/server';
import { getEntityAnomalyOverview } from './get_anomaly_overview';
import { getJobConfig, getSecurityMlModuleJobs } from '../ml_anomaly_detection';
import { makeModuleJobs } from '../ml_anomaly_detection/test_helpers';
import type { RawAnomalyRecord } from '../ml_anomaly_detection/types';

jest.mock('../ml_anomaly_detection', () => ({
  ...jest.requireActual('../ml_anomaly_detection'),
  getJobConfig: jest.fn(),
  getSecurityMlModuleJobs: jest.fn(),
}));

jest.mock('@kbn/entity-store/common/euid_helpers', () => ({
  euid: {
    dsl: {
      getEuidFilterBasedOnEntityRecord: jest
        .fn()
        .mockReturnValue({ bool: { filter: [{ term: { 'host.name': 'entity-1' } }] } }),
    },
  },
  getBuiltInEntityDefinition: jest.requireActual('@kbn/entity-store/common/euid_helpers')
    .getBuiltInEntityDefinition,
}));

const mockGetJobConfig = getJobConfig as jest.Mock;
const mockGetSecurityMlModuleJobs = getSecurityMlModuleJobs as jest.Mock;

const mockMlAnomalySearch = jest.fn();
const mockMl = {
  mlSystemProvider: jest.fn().mockReturnValue({ mlAnomalySearch: mockMlAnomalySearch }),
} as unknown as MlPluginSetup;

const mockLogger: Logger = {
  debug: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  fatal: jest.fn(),
  trace: jest.fn(),
} as unknown as Logger;

const mockSoClient = {} as SavedObjectsClientContract;
const mockRequest = httpServerMock.createKibanaRequest();

const FROM_MS = 1_700_000_000_000;
const TO_MS = FROM_MS + 7 * 24 * 60 * 60 * 1000; // 7 days later

const mockEntityRecord = { entity: { id: 'entity-1' }, host: { name: 'entity-1' } };

const baseParams = {
  entityIds: ['entity-1'],
  entityType: 'host' as const,
  entityRecords: [mockEntityRecord],
  fromMs: FROM_MS,
  toMs: TO_MS,
  logger: mockLogger,
  ml: mockMl,
  request: mockRequest,
  soClient: mockSoClient,
};

const emptyResult = {
  anomalyByTimeBucket: [],
  recentAnomalies: [],
  tacticCounts: {},
  totalAnomaliesCount: 0,
  from: FROM_MS,
  to: TO_MS,
  hasJobsMissingThreatTactics: false,
};

interface RawHit {
  _id: string;
  job_id: string;
  detector_index: number;
  timestamp: number;
  record_score: number;
  function?: string;
  actual?: number[];
  causes?: RawAnomalyRecord['causes'];
  by_field_value?: string;
  field_name?: string;
  matched_queries?: string[];
}

const makeSearchResponse = (
  timeBuckets: Array<{
    key: number;
    doc_count: number;
    max_score: number | null;
    jobBuckets?: Array<{ key: string; doc_count: number }>;
  }>,
  allJobKeys: string[] = [],
  total: number = 0,
  rawHits: RawHit[] = []
) => ({
  hits: {
    hits: rawHits.map(({ _id, matched_queries: matchedQueries, ...source }) => ({
      _id,
      _source: source,
      ...(matchedQueries ? { matched_queries: matchedQueries } : {}),
    })),
    total: { value: total },
  },
  aggregations: {
    by_time: {
      buckets: timeBuckets.map((b) => ({
        key_as_string: new Date(b.key).toISOString(),
        key: b.key,
        doc_count: b.doc_count,
        max_score: { value: b.max_score },
        jobs: { buckets: b.jobBuckets ?? [] },
      })),
    },
    all_jobs: { buckets: allJobKeys.map((k) => ({ key: k })) },
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockMl.mlSystemProvider = jest.fn().mockReturnValue({ mlAnomalySearch: mockMlAnomalySearch });
});

describe('getEntityAnomalyOverview', () => {
  describe('when there are no security ML jobs', () => {
    it('returns empty result without calling mlAnomalySearch', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([]));

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result).toEqual(emptyResult);
      expect(mockMlAnomalySearch).not.toHaveBeenCalled();
    });
  });

  describe('when no ML jobs are installed in the current space', () => {
    it('returns empty result without calling mlAnomalySearch', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs(['job-1']));
      // getJobConfig returns empty — simulates jobs defined in module templates but not installed
      mockGetJobConfig.mockResolvedValue(new Map());

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result).toEqual(emptyResult);
      expect(mockMlAnomalySearch).not.toHaveBeenCalled();
    });
  });

  describe('when the search returns no anomalies', () => {
    it('returns empty result when all_jobs buckets is empty', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs(['job-1']));
      mockGetJobConfig.mockResolvedValue(
        new Map([['job-1', { threatTactics: [], threatTechniques: [] }]])
      );
      mockMlAnomalySearch.mockResolvedValue(makeSearchResponse([], [], 0));

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result).toEqual(emptyResult);
    });
  });

  describe('when mlAnomalySearch throws', () => {
    it('logs a warning and returns empty result', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs(['job-1']));
      mockGetJobConfig.mockResolvedValue(
        new Map([['job-1', { threatTactics: [], threatTechniques: [] }]])
      );
      mockMlAnomalySearch.mockRejectedValue(new Error('ES error'));

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result).toEqual(emptyResult);
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('entity-1'));
    });
  });

  describe('with anomaly data', () => {
    const JOB_A = 'job-a';
    const JOB_B = 'job-b';

    const jobConfigMap = new Map([
      [JOB_A, { threatTactics: ['Execution', 'Discovery'], threatTechniques: [] }],
      [JOB_B, { threatTactics: ['Persistence'], threatTechniques: [] }],
    ]);

    const bucket1Key = FROM_MS + 1000;
    const bucket2Key = FROM_MS + 2 * 60 * 60 * 1000;

    const searchResponse = makeSearchResponse(
      [
        {
          key: bucket1Key,
          doc_count: 3,
          max_score: 75.5,
          jobBuckets: [
            { key: JOB_A, doc_count: 2 },
            { key: JOB_B, doc_count: 1 },
          ],
        },
        {
          key: bucket2Key,
          doc_count: 2,
          max_score: 50,
          jobBuckets: [{ key: JOB_A, doc_count: 2 }],
        },
      ],
      [JOB_A, JOB_B],
      5
    );

    beforeEach(() => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB_A, JOB_B]));
      mockGetJobConfig.mockResolvedValue(jobConfigMap);
      mockMlAnomalySearch.mockResolvedValue(searchResponse);
    });

    it('returns anomaly entries for each non-empty time bucket', async () => {
      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.anomalyByTimeBucket).toHaveLength(2);
      expect(result.anomalyByTimeBucket[0]).toMatchObject({
        timestamp: new Date(bucket1Key).toISOString(),
        maxScore: 75.5,
      });
      expect(result.anomalyByTimeBucket[1]).toMatchObject({
        timestamp: new Date(bucket2Key).toISOString(),
        maxScore: 50,
      });
    });

    it('aggregates tactics per bucket from job configs', async () => {
      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.anomalyByTimeBucket[0].threatTactics).toEqual(
        expect.arrayContaining(['Execution', 'Discovery', 'Persistence'])
      );
      expect(result.anomalyByTimeBucket[1].threatTactics).toEqual(
        expect.arrayContaining(['Execution', 'Discovery'])
      );
    });

    it('deduplicates tactics within a bucket', async () => {
      const duplicateJobConfig = new Map([
        [JOB_A, { threatTactics: ['Execution'], threatTechniques: [] }],
        [JOB_B, { threatTactics: ['Execution'], threatTechniques: [] }],
      ]);
      mockGetJobConfig.mockResolvedValue(duplicateJobConfig);

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.anomalyByTimeBucket[0].threatTactics).toEqual(['Execution']);
    });

    it('counts tactic occurrences across all buckets', async () => {
      const result = await getEntityAnomalyOverview(baseParams);

      // JOB_A appears in bucket1 (doc_count 2) and bucket2 (doc_count 2) → Execution: 4, Discovery: 4
      // JOB_B appears in bucket1 (doc_count 1) → Persistence: 1
      expect(result.tacticCounts).toEqual({
        Execution: 4,
        Discovery: 4,
        Persistence: 1,
      });
    });

    it('computes per-tactic counts within each time bucket', async () => {
      const result = await getEntityAnomalyOverview(baseParams);

      // bucket1: JOB_A (doc_count 2) → Execution+Discovery=2 each; JOB_B (doc_count 1) → Persistence=1
      expect(result.anomalyByTimeBucket[0].tacticCounts).toEqual({
        Execution: 2,
        Discovery: 2,
        Persistence: 1,
      });
      // bucket2: JOB_A only (doc_count 2) → Execution+Discovery=2 each
      expect(result.anomalyByTimeBucket[1].tacticCounts).toEqual({
        Execution: 2,
        Discovery: 2,
      });
    });

    it('returns the total anomaly count from hits.total', async () => {
      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.totalAnomaliesCount).toBe(5);
    });

    it('returns the effective from/to timestamps', async () => {
      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.from).toBe(FROM_MS);
      expect(result.to).toBe(TO_MS);
    });
  });

  describe('hasJobsMissingThreatTactics', () => {
    const JOB_A = 'job-a';
    const JOB_B = 'job-b';

    const searchResponse = makeSearchResponse(
      [
        {
          key: FROM_MS + 1000,
          doc_count: 2,
          max_score: 75.5,
          jobBuckets: [
            { key: JOB_A, doc_count: 1 },
            { key: JOB_B, doc_count: 1 },
          ],
        },
      ],
      [JOB_A, JOB_B],
      2
    );

    beforeEach(() => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB_A, JOB_B]));
      mockMlAnomalySearch.mockResolvedValue(searchResponse);
    });

    it('is false when every contributing job has threatTactics configured', async () => {
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [JOB_A, { threatTactics: ['Execution'], threatTechniques: [], hasThreatTactics: true }],
          [JOB_B, { threatTactics: ['Persistence'], threatTechniques: [], hasThreatTactics: true }],
        ])
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.hasJobsMissingThreatTactics).toBe(false);
    });

    it('is true when a contributing job has no custom_settings.threat_tactics field', async () => {
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [JOB_A, { threatTactics: ['Execution'], threatTechniques: [], hasThreatTactics: true }],
          [JOB_B, { threatTactics: [], threatTechniques: [], hasThreatTactics: false }],
        ])
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.hasJobsMissingThreatTactics).toBe(true);
    });

    it('is true when a contributing job is missing from the job config map', async () => {
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [JOB_A, { threatTactics: ['Execution'], threatTechniques: [], hasThreatTactics: true }],
        ])
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.hasJobsMissingThreatTactics).toBe(true);
    });
  });

  describe('recentAnomalies', () => {
    const JOB = 'job-a';

    it('includes recordId from the ES hit _id', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB]));
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [JOB, { threatTactics: [], threatTechniques: [], detectors: [], jobName: 'Test Job' }],
        ])
      );
      mockMlAnomalySearch.mockResolvedValue(
        makeSearchResponse(
          [
            {
              key: FROM_MS + 1000,
              doc_count: 1,
              max_score: 75,
              jobBuckets: [{ key: JOB, doc_count: 1 }],
            },
          ],
          [JOB],
          1,
          [
            {
              _id: 'rec-id-1',
              job_id: JOB,
              detector_index: 0,
              timestamp: FROM_MS + 1000,
              record_score: 75,
            },
          ]
        )
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.recentAnomalies).toHaveLength(1);
      expect(result.recentAnomalies[0].recordId).toBe('rec-id-1');
    });

    it('populates jobId, jobName and timestamp', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB]));
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [JOB, { threatTactics: [], threatTechniques: [], detectors: [], jobName: 'Auth Job' }],
        ])
      );
      mockMlAnomalySearch.mockResolvedValue(
        makeSearchResponse(
          [
            {
              key: FROM_MS + 1000,
              doc_count: 1,
              max_score: 60,
              jobBuckets: [{ key: JOB, doc_count: 1 }],
            },
          ],
          [JOB],
          1,
          [
            {
              _id: 'rec-42',
              job_id: JOB,
              detector_index: 2,
              timestamp: FROM_MS + 1000,
              record_score: 60,
            },
          ]
        )
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.recentAnomalies[0]).toMatchObject({
        recordId: 'rec-42',
        jobId: JOB,
        jobName: 'Auth Job',
        timestamp: new Date(FROM_MS + 1000).toISOString(),
      });
    });

    it('derives anomalousValue from the first cause on population-analysis records', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB]));
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [
            JOB,
            {
              threatTactics: [],
              threatTechniques: [],
              detectors: [{ function: 'high_count', over_field_name: 'user.name' }],
              jobName: 'Population Job',
            },
          ],
        ])
      );
      mockMlAnomalySearch.mockResolvedValue(
        makeSearchResponse(
          [
            {
              key: FROM_MS + 1000,
              doc_count: 1,
              max_score: 60,
              jobBuckets: [{ key: JOB, doc_count: 1 }],
            },
          ],
          [JOB],
          1,
          [
            {
              _id: 'rec-pop',
              job_id: JOB,
              detector_index: 0,
              timestamp: FROM_MS + 1000,
              record_score: 60,
              causes: [
                {
                  function: 'high_count',
                  function_description: 'count',
                  probability: 0.001,
                  over_field_name: 'user.name',
                  over_field_value: 'svc-backup',
                  actual: [1423],
                  typical: [12.5],
                },
              ],
            },
          ]
        )
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.recentAnomalies[0]).toMatchObject({
        recordId: 'rec-pop',
        anomalousValue: '1423 events',
      });
    });

    it("uses the entity's cause by_field_value for rare population records lacking it at the top level", async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB]));
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [
            JOB,
            {
              threatTactics: [],
              threatTechniques: [],
              detectors: [
                { function: 'rare', by_field_name: 'process.name', over_field_name: 'host.name' },
              ],
              jobName: 'Rare Process Job',
            },
          ],
        ])
      );
      mockMlAnomalySearch.mockResolvedValue(
        makeSearchResponse(
          [
            {
              key: FROM_MS + 1000,
              doc_count: 1,
              max_score: 60,
              jobBuckets: [{ key: JOB, doc_count: 1 }],
            },
          ],
          [JOB],
          1,
          [
            {
              _id: 'rec-rare-pop',
              job_id: JOB,
              detector_index: 0,
              timestamp: FROM_MS + 1000,
              record_score: 60,
              causes: [
                {
                  function: 'rare',
                  function_description: 'rare',
                  probability: 0.001,
                  by_field_name: 'process.name',
                  by_field_value: 'mimikatz.exe',
                  over_field_name: 'host.name',
                  over_field_value: 'entity-1',
                  actual: [1],
                  typical: [0.001],
                },
              ],
            },
          ]
        )
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.recentAnomalies[0]).toMatchObject({
        recordId: 'rec-rare-pop',
        anomalousValue: 'mimikatz.exe',
      });
    });

    it('resolves causes against the group member each hit matched, not the whole group', async () => {
      const henry = { entity: { id: 'user:henry' }, user: { name: 'henry.clark' } };
      const olivia = { entity: { id: 'user:olivia' }, user: { name: 'olivia.perez' } };
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([JOB]));
      mockGetJobConfig.mockResolvedValue(
        new Map([
          [
            JOB,
            {
              threatTactics: [],
              threatTechniques: [],
              detectors: [
                {
                  function: 'time_of_day',
                  by_field_name: 'user.name',
                  over_field_name: 'source.geo.region_iso_code',
                },
              ],
              jobName: 'Unusual Hour',
            },
          ],
        ])
      );
      const timeCause = (byFieldValue: string, actual: number) => ({
        function: 'time_of_day',
        function_description: 'time_of_day',
        probability: 0.001,
        by_field_name: 'user.name',
        by_field_value: byFieldValue,
        over_field_name: 'source.geo.region_iso_code',
        over_field_value: 'US-CA',
        actual: [actual],
        typical: [46800],
      });
      mockMlAnomalySearch.mockResolvedValue(
        makeSearchResponse(
          [
            {
              key: FROM_MS + 1000,
              doc_count: 1,
              max_score: 60,
              jobBuckets: [{ key: JOB, doc_count: 1 }],
            },
          ],
          [JOB],
          1,
          [
            {
              _id: 'rec-henry',
              job_id: JOB,
              detector_index: 0,
              timestamp: FROM_MS + 1000,
              record_score: 60,
              // Olivia's cause comes first; the hit matched only Henry's named query.
              causes: [timeCause('olivia.perez', 7200), timeCause('henry.clark', 11460)],
              matched_queries: ['user:henry'],
            },
          ]
        )
      );

      const result = await getEntityAnomalyOverview({
        ...baseParams,
        entityType: 'user',
        entityIds: ['user:henry', 'user:olivia'],
        entityRecords: [henry, olivia],
      });

      expect(result.recentAnomalies[0]).toMatchObject({
        recordId: 'rec-henry',
        anomalousValue: '03:11',
      });
    });
  });

  describe('tactic filtering', () => {
    it('filters jobs to those matching requested threatTactics before searching', async () => {
      const jobConfigMap = new Map([
        ['job-execution', { threatTactics: ['Execution'], threatTechniques: [] }],
        ['job-persistence', { threatTactics: ['Persistence'], threatTechniques: [] }],
      ]);

      mockGetSecurityMlModuleJobs.mockResolvedValue(
        makeModuleJobs(['job-execution', 'job-persistence'])
      );
      mockGetJobConfig.mockResolvedValue(jobConfigMap);
      mockMlAnomalySearch.mockResolvedValue(makeSearchResponse([], [], 0));

      await getEntityAnomalyOverview({ ...baseParams, threatTactics: ['Execution'] });

      const searchCall = mockMlAnomalySearch.mock.calls[0][0];
      const jobTermsFilter = searchCall.query.bool.filter.find(
        (f: Record<string, unknown>) => f.terms !== undefined
      );
      expect(jobTermsFilter?.terms?.job_id).toEqual(['job-execution']);
    });

    it('passes all jobs when threatTactics is empty', async () => {
      const jobConfigMap = new Map([
        ['job-a', { threatTactics: ['Execution'], threatTechniques: [] }],
        ['job-b', { threatTactics: ['Persistence'], threatTechniques: [] }],
      ]);

      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs(['job-a', 'job-b']));
      mockGetJobConfig.mockResolvedValue(jobConfigMap);
      mockMlAnomalySearch.mockResolvedValue(makeSearchResponse([], [], 0));

      await getEntityAnomalyOverview({ ...baseParams, threatTactics: [] });

      const searchCall = mockMlAnomalySearch.mock.calls[0][0];
      const jobTermsFilter = searchCall.query.bool.filter.find(
        (f: Record<string, unknown>) => f.terms !== undefined
      );
      expect(jobTermsFilter?.terms?.job_id).toEqual(['job-a', 'job-b']);
    });
  });

  describe('buckets with null max_score', () => {
    it('excludes buckets where max_score is null', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs(['job-a']));
      mockGetJobConfig.mockResolvedValue(
        new Map([['job-a', { threatTactics: [], threatTechniques: [] }]])
      );
      mockMlAnomalySearch.mockResolvedValue(
        makeSearchResponse(
          [
            {
              key: FROM_MS + 1000,
              doc_count: 2,
              max_score: null,
              jobBuckets: [{ key: 'job-a', doc_count: 2 }],
            },
            {
              key: FROM_MS + 2000,
              doc_count: 1,
              max_score: 42,
              jobBuckets: [{ key: 'job-a', doc_count: 1 }],
            },
          ],
          ['job-a'],
          3
        )
      );

      const result = await getEntityAnomalyOverview(baseParams);

      expect(result.anomalyByTimeBucket).toHaveLength(1);
      expect(result.anomalyByTimeBucket[0].maxScore).toBe(42);
    });
  });

  describe('bucket interval', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    const getFixedInterval = () => {
      const searchCall = mockMlAnomalySearch.mock.calls[0][0];
      return searchCall.aggs.by_time.date_histogram.fixed_interval;
    };

    beforeEach(() => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs(['job-a']));
      mockGetJobConfig.mockResolvedValue(
        new Map([['job-a', { threatTactics: [], threatTechniques: [] }]])
      );
      mockMlAnomalySearch.mockResolvedValue(makeSearchResponse([], [], 0));
    });

    it('uses 1h interval for spans ≤ 2 days', async () => {
      await getEntityAnomalyOverview({
        ...baseParams,
        fromMs: FROM_MS,
        toMs: FROM_MS + 2 * DAY_MS,
      });
      expect(getFixedInterval()).toBe('1h');
    });

    it('uses 1d interval for spans between 2 and 30 days', async () => {
      await getEntityAnomalyOverview({
        ...baseParams,
        fromMs: FROM_MS,
        toMs: FROM_MS + 7 * DAY_MS,
      });
      expect(getFixedInterval()).toBe('1d');
    });

    it('uses 7d interval for spans > 30 days', async () => {
      await getEntityAnomalyOverview({
        ...baseParams,
        fromMs: FROM_MS,
        toMs: FROM_MS + 46 * DAY_MS,
      });
      expect(getFixedInterval()).toBe('7d');
    });
  });

  describe('default time range', () => {
    it('defaults to the last 30 days when fromMs/toMs are omitted', async () => {
      mockGetSecurityMlModuleJobs.mockResolvedValue(makeModuleJobs([]));

      const before = Date.now();
      const result = await getEntityAnomalyOverview({
        entityIds: ['entity-1'],
        entityType: 'host' as const,
        entityRecords: [mockEntityRecord],
        logger: mockLogger,
        ml: mockMl,
        request: mockRequest,
        soClient: mockSoClient,
      });
      const after = Date.now();

      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      expect(result.to).toBeGreaterThanOrEqual(before);
      expect(result.to).toBeLessThanOrEqual(after);
      expect(result.to - result.from).toBeCloseTo(thirtyDaysMs, -3);
    });
  });
});
