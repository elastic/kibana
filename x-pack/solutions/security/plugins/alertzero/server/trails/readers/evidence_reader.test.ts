/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';
import { TRAIL_EVIDENCE_BOUNDS, TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { WorkflowStepExecutionDto } from '@kbn/workflows';
import {
  ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
  SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { createFakeManagement } from '../__fixtures__/fake_trail_deps';
import { CLASSIFY_ALERTS_STEP_ID } from './executions_reader';
import type { ExecutionReaderDeps } from './executions_reader';
import { EVIDENCE_STEP_IDS, readEvidence } from './evidence_reader';
import type { EvidenceDetails, EvidenceRecord } from './evidence_reader';

const BATCH_RUN_ID = '6621e532-10f6-404a-aff0-5c7e1de3ab07';
const CLASSIFY_RUN_ID = '2bdf5aae-392f-4001-9e7a-08d49694e2e3';

type StepRow = Pick<WorkflowStepExecutionDto, 'stepId' | 'stepType' | 'output'> & {
  startedAt?: string;
};
type StepOutput = WorkflowStepExecutionDto['output'];

/**
 * The step records of the classify run, as captured from a real run. Read as a file: importing the
 * JSON would make the type of the records a union of the shapes, not the records' own type.
 */
const { classifyRunSteps: realRows }: { classifyRunSteps: StepRow[] } = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'classify_run_evidence_steps.json'), 'utf8')
);

const dataSet = (stepId: string, output: StepOutput): StepRow => ({
  stepId,
  stepType: 'data.set',
  output,
});

/** The real records with every record of `stepId` replaced by one carrying `output`. */
const withOutput = (stepId: string, output: StepOutput): StepRow[] => [
  ...realRows.filter((row) => row.stepId !== stepId),
  dataSet(stepId, output),
];

const withoutStep = (stepId: string): StepRow[] => realRows.filter((row) => row.stepId !== stepId);

const httpError = (statusCode: number): Error =>
  Object.assign(new Error(`status ${statusCode}`), { statusCode });

const setup = ({
  noChildExecution = false,
  rows = realRows,
}: { noChildExecution?: boolean; rows?: StepRow[] } = {}) => {
  const childId = noChildExecution ? undefined : CLASSIFY_RUN_ID;
  const getChildExecutionId = jest.fn(async (): Promise<string | undefined> => childId);
  const getStepRecords = jest.fn(
    async (_params: { size: number }): Promise<WorkflowStepExecutionDto[]> =>
      rows as WorkflowStepExecutionDto[]
  );
  const logger = loggingSystemMock.createLogger();
  const request = httpServerMock.createKibanaRequest();
  const deps: ExecutionReaderDeps = {
    management: { ...createFakeManagement().management, getChildExecutionId, getStepRecords },
    spaceId: 'default',
    request,
    logger,
  };
  return { deps, getChildExecutionId, getStepRecords, logger, request };
};

const read = async (rows: StepRow[]): Promise<EvidenceRecord> =>
  readEvidence(BATCH_RUN_ID, setup({ rows }).deps);

const okDetails = (record: EvidenceRecord): EvidenceDetails => {
  if (record.status !== 'ok') throw new Error(`Expected an ok record, got ${record.reason}`);
  return record.details;
};

const okRelated = (record: EvidenceRecord) => {
  if (record.status !== 'ok') throw new Error(`Expected an ok record, got ${record.reason}`);
  return record.related;
};

/** What the real run yields; a test that drops one piece compares against the rest of this. */
const REAL_DETAILS: EvidenceDetails = {
  rule: {
    name: 'gcp processes',
    severity: 'high',
    type: 'query',
    description: 'gcp processes',
  },
  prevalence: {
    totalAlerts: 4,
    uniqueSources: 1,
    uniqueActors: 1,
    topSources: [{ name: 'gke-prod-cluster-billing-api-7f3a', alerts: 4 }],
  },
  noise: { totalAlerts: 4, uniqueSources: 1, uniqueActors: 1 },
  closeHistory: { totalClosed: 0, falsePositives: 0 },
  entities: [
    {
      id: 'host:gke-prod-cluster-billing-api-7f3a',
      name: 'gke-prod-cluster-billing-api-7f3a',
      type: 'host',
    },
    {
      id: 'user:liveness-probe@prod-billing-project.iam.gserviceaccount.com',
      name: 'liveness-probe@prod-billing-project.iam.gserviceaccount.com',
      type: 'user',
    },
  ],
};

const REAL_ALERT_IDS = [
  'b444831f1cd309366aa547c23e2dc3ce0cd795481a9cba7105495246b4eea9f0',
  '66ddb074eeb54eeffc8cb220b64b2297d217b1486778dbe7f3fabf92f2a263e3',
  'a17c87a4e29789ce98b56738adc441978eb203fbef2bb1b7d0d88e92f61e105e',
  'aa15388b2520cfa32b76e950acf01603ef7a26e0166c07d6104aa44020afc12c',
];

const PIECE_BY_STEP_ID = {
  get_rule_metadata: 'rule',
  get_global_prevalence: 'prevalence',
  set_noise_signal_values: 'noise',
  get_close_history: 'closeHistory',
  build_host_entity: 'entities',
  build_user_entity: 'entities',
} as const;

const without = (details: EvidenceDetails, key: keyof EvidenceDetails): EvidenceDetails => {
  const { [key]: dropped, ...rest } = details;
  return rest;
};

describe('readEvidence', () => {
  describe('the real classify run', () => {
    it('parses the rule, prevalence, noise, close history and entities', async () => {
      const record = await read(realRows);

      expect(okDetails(record)).toEqual(REAL_DETAILS);
    });

    it('keys the related-alert summaries by alert id, one per alert', async () => {
      const related = okRelated(await read(realRows));

      expect([...related.keys()]).toEqual(REAL_ALERT_IDS);
      for (const id of REAL_ALERT_IDS) {
        expect(related.get(id)).toEqual({
          count: 3,
          summary: expect.stringContaining('gcp processes [high] at 2026-11-30T15:2'),
        });
      }
    });

    it('does not put a pending piece, or "none", where the run recorded nothing', async () => {
      const details = okDetails(await read(realRows));

      expect(details.closeHistory).not.toHaveProperty('reasons');
      expect(details).not.toHaveProperty('alerts');
    });
  });

  describe('what it reads', () => {
    it('finds the classify run through the batch run, then reads the evidence steps of that run', async () => {
      const { deps, getChildExecutionId, getStepRecords, request } = setup();

      await readEvidence(BATCH_RUN_ID, deps);

      expect(getChildExecutionId).toHaveBeenCalledWith(
        {
          workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
          workflowExecutionId: BATCH_RUN_ID,
          stepId: CLASSIFY_ALERTS_STEP_ID,
        },
        'default',
        request
      );
      expect(getStepRecords).toHaveBeenCalledTimes(1);
      expect(getStepRecords).toHaveBeenCalledWith(
        {
          workflowId: SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
          workflowExecutionId: CLASSIFY_RUN_ID,
          stepIds: [...EVIDENCE_STEP_IDS],
          sourceIncludes: expect.arrayContaining(['stepId', 'stepType', 'output']),
          size: expect.any(Number),
        },
        'default',
        request
      );
    });

    it('asks for the seven evidence steps', () => {
      expect([...EVIDENCE_STEP_IDS].sort()).toEqual([
        'build_host_entity',
        'build_related_summary',
        'build_user_entity',
        'get_close_history',
        'get_global_prevalence',
        'get_rule_metadata',
        'set_noise_signal_values',
      ]);
    });

    it('reads enough records for one related summary per alert and every entity, and not unboundedly many', async () => {
      const { deps, getStepRecords } = setup();

      await readEvidence(BATCH_RUN_ID, deps);

      const [{ size }] = getStepRecords.mock.calls[0];
      expect(size).toBeGreaterThanOrEqual(TRAIL_EVIDENCE_BOUNDS.maxAlerts * 2);
      expect(size).toBeLessThanOrEqual(500);
    });
  });

  describe('when the read hits its cap', () => {
    const readCap = async (): Promise<number> => {
      const { deps, getStepRecords } = setup();
      await readEvidence(BATCH_RUN_ID, deps);
      const [{ size }] = getStepRecords.mock.calls[0];
      return size;
    };
    const rowsOf = (count: number): StepRow[] => Array.from({ length: count }, () => realRows[0]);

    it('warns with the batch id and the cap, and still parses the records', async () => {
      const size = await readCap();
      const { deps, logger } = setup({ rows: rowsOf(size) });

      const record = await readEvidence(BATCH_RUN_ID, deps);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(BATCH_RUN_ID));
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(String(size)));
      expect(record.status).toBe('ok');
    });

    it('does not warn below the cap', async () => {
      const size = await readCap();
      const { deps, logger } = setup({ rows: rowsOf(size - 1) });

      await readEvidence(BATCH_RUN_ID, deps);

      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('when the evidence cannot be read', () => {
    it('is evidence_not_recorded when the batch has no classify run id, and reads no steps', async () => {
      const { deps, getStepRecords } = setup({ noChildExecution: true });

      const record = await readEvidence(BATCH_RUN_ID, deps);

      expect(record).toEqual({
        status: 'unavailable',
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotRecorded,
      });
      expect(getStepRecords).not.toHaveBeenCalled();
    });

    it('is evidence_not_found when the classify run has no step records', async () => {
      const record = await read([]);

      expect(record).toEqual({
        status: 'unavailable',
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotFound,
      });
    });

    it('is evidence_unreadable when finding the classify run is forbidden, and says so in the log', async () => {
      const { deps, getChildExecutionId, getStepRecords, logger } = setup();
      getChildExecutionId.mockRejectedValueOnce(httpError(403));

      const record = await readEvidence(BATCH_RUN_ID, deps);

      expect(record).toEqual({
        status: 'unavailable',
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceUnreadable,
      });
      expect(getStepRecords).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not allowed'));
    });

    it('is evidence_unreadable when reading the steps is forbidden', async () => {
      const { deps, getStepRecords, logger } = setup();
      getStepRecords.mockRejectedValueOnce(httpError(403));

      const record = await readEvidence(BATCH_RUN_ID, deps);

      expect(record).toEqual({
        status: 'unavailable',
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceUnreadable,
      });
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not allowed'));
    });

    it.each([
      ['finding the classify run', 'getChildExecutionId'],
      ['reading the steps', 'getStepRecords'],
    ] as const)(
      'is evidence_unreadable, logged and not thrown, when %s fails for another reason',
      async (_label, method) => {
        const setups = setup();
        setups[method].mockRejectedValueOnce(new Error('connection reset'));

        const record = await readEvidence(BATCH_RUN_ID, setups.deps);

        expect(record).toEqual({
          status: 'unavailable',
          reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceUnreadable,
        });
        expect(setups.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('connection reset')
        );
        expect(setups.logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('not allowed'));
      }
    );
  });

  describe('a missing step or an output of another shape drops only that piece', () => {
    it.each(Object.entries(PIECE_BY_STEP_ID))(
      'a run without the %s step is still ok, without the %s piece (entities keep the other actor)',
      async (stepId, piece) => {
        const details = okDetails(await read(withoutStep(stepId)));

        if (piece === 'entities') {
          const remaining = REAL_DETAILS.entities?.filter(
            ({ type }) => type !== (stepId === 'build_host_entity' ? 'host' : 'user')
          );
          expect(details).toEqual({ ...REAL_DETAILS, entities: remaining });
          return;
        }
        expect(details).toEqual(without(REAL_DETAILS, piece));
      }
    );

    it('records with no usable piece (none of the evidence steps, or only unusable outputs) are not found, not an empty ok', async () => {
      const none = await read([dataSet('unrelated_step', { value: 1 })]);
      const unusable = await read([
        dataSet('get_rule_metadata', { metadata: 'not an object' }),
        dataSet('get_global_prevalence', { total_alerts: 'many' }),
        dataSet('build_related_summary', { related_summary: { id: '', count: 1 } }),
      ]);

      const notFound = {
        status: 'unavailable',
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotFound,
      };
      expect(none).toEqual(notFound);
      expect(unusable).toEqual(notFound);
    });

    it('a single usable piece is enough for an ok record', async () => {
      const record = await read([
        dataSet('get_close_history', { total_closed_alerts: '2', false_positive_count: '1' }),
      ]);

      expect(okDetails(record)).toEqual({ closeHistory: { totalClosed: 2, falsePositives: 1 } });
    });

    const OTHER_SHAPES: Array<[string, StepOutput]> = [
      ['null', null],
      ['an array', ['a', 1]],
      ['a string', 'text'],
      ['a number', 5],
      ['an empty object', {}],
      ['an object of other keys', { unexpected: { nested: [1, 2] } }],
    ];

    describe.each(Object.entries(PIECE_BY_STEP_ID))('%s', (stepId, piece) => {
      it.each(OTHER_SHAPES)('an output that is %s drops %s only', async (_shape, output) => {
        const record = await read(withOutput(stepId, output));

        const details = okDetails(record);
        if (piece === 'entities') {
          const remaining = REAL_DETAILS.entities?.filter(
            ({ type }) => type !== (stepId === 'build_host_entity' ? 'host' : 'user')
          );
          expect(details).toEqual({ ...REAL_DETAILS, entities: remaining });
          return;
        }
        expect(details).toEqual(without(REAL_DETAILS, piece));
        expect(okRelated(record).size).toBe(4);
      });
    });

    it.each(OTHER_SHAPES)(
      'a related summary whose output is %s is skipped, the other alerts keep theirs',
      async (_shape, output) => {
        const related = okRelated(
          await read([...realRows, dataSet('build_related_summary', output)])
        );

        expect([...related.keys()]).toEqual(REAL_ALERT_IDS);
      }
    );

    it('a related summary of the wrong shapes drops that alert only', async () => {
      const related = okRelated(
        await read([
          dataSet('build_related_summary', { related_summary: null }),
          dataSet('build_related_summary', { related_summary: [] }),
          dataSet('build_related_summary', { related_summary: { count: 2 } }),
          dataSet('build_related_summary', { related_summary: { id: '', count: 2 } }),
          dataSet('build_related_summary', { related_summary: { id: 'no-count' } }),
          dataSet('build_related_summary', { related_summary: { id: 'bad-count', count: 'x' } }),
          dataSet('build_related_summary', { related_summary: { id: 'ok', count: 2 } }),
        ])
      );

      expect(related).toEqual(new Map([['ok', { count: 2 }]]));
    });

    it('a related summary that is not text is left out, the count is kept', async () => {
      const related = okRelated(
        await read([
          dataSet('build_related_summary', {
            related_summary: { id: 'a', count: 1, summary: { nested: true } },
          }),
          dataSet('build_related_summary', { related_summary: { id: 'b', count: 1, summary: '' } }),
        ])
      );

      expect(related).toEqual(
        new Map([
          ['a', { count: 1 }],
          ['b', { count: 1 }],
        ])
      );
    });

    it('the first of several related summaries for one alert wins', async () => {
      const related = okRelated(
        await read([
          dataSet('build_related_summary', {
            related_summary: { id: 'a', count: 1, summary: 'x' },
          }),
          dataSet('build_related_summary', {
            related_summary: { id: 'a', count: 9, summary: 'y' },
          }),
        ])
      );

      expect(related).toEqual(new Map([['a', { count: 1, summary: 'x' }]]));
    });
  });

  describe('only data.set records carry the outputs', () => {
    it('ignores a record of another step type, even with a valid-looking output', async () => {
      const impostor: StepRow = {
        stepId: 'get_rule_metadata',
        stepType: 'foreach',
        output: { metadata: { rule_name: 'from a wrapper' } },
      };

      const details = okDetails(await read([impostor, ...withoutStep('get_rule_metadata')]));

      expect(details).toEqual(without(REAL_DETAILS, 'rule'));
    });

    it('ignores a record without a step type', async () => {
      const impostor: StepRow = {
        stepId: 'get_global_prevalence',
        output: { total_alerts: 99, unique_sources: 9, unique_actors: 9 },
      };

      const details = okDetails(await read([impostor, ...withoutStep('get_global_prevalence')]));

      expect(details).toEqual(without(REAL_DETAILS, 'prevalence'));
    });

    it('skips a wrapper whose output is null and uses the data.set record of the same step', async () => {
      const wrapper: StepRow = { stepId: 'get_close_history', stepType: 'retry', output: null };
      const nullOutput = dataSet('get_close_history', null);

      const details = okDetails(await read([wrapper, nullOutput, ...realRows]));

      expect(details).toEqual(REAL_DETAILS);
    });

    it('takes the first data.set record of a single-valued step that parses', async () => {
      const details = okDetails(
        await read([
          dataSet('get_rule_metadata', { metadata: 'broken' }),
          dataSet('get_rule_metadata', { metadata: { rule_name: 'first valid' } }),
          dataSet('get_rule_metadata', { metadata: { rule_name: 'second valid' } }),
        ])
      );

      expect(details).toEqual({ rule: { name: 'first valid' } });
    });
  });

  describe('numbers', () => {
    it('reads the real close history, whose counts are strings, as numbers', async () => {
      const details = okDetails(
        await read(
          withOutput('get_close_history', {
            total_closed_alerts: '12',
            false_positive_count: '5',
            close_reasons_summary: [],
          })
        )
      );

      expect(details.closeHistory).toEqual({ totalClosed: 12, falsePositives: 5 });
    });

    it('keeps the number 0 and the string "0" as 0, not as absent', async () => {
      const details = okDetails(
        await read(
          withOutput('get_close_history', { total_closed_alerts: 0, false_positive_count: '0' })
        )
      );

      expect(details.closeHistory).toEqual({ totalClosed: 0, falsePositives: 0 });
    });

    it.each([
      ['a non-numeric string', 'abc'],
      ['an empty string', ''],
      ['a blank string', '  '],
      ['a negative number', '-3'],
      ['a fraction', 1.5],
      ['NaN text', 'NaN'],
      ['Infinity text', 'Infinity'],
      ['an exponent', '1e3'],
      ['a hexadecimal', '0x10'],
      ['a plus sign', '+3'],
      ['a boolean', true],
      ['null', null],
      ['an object', { value: 1 }],
    ] as const)('%s makes the close history piece absent', async (_label, value) => {
      const details = okDetails(
        await read(
          withOutput('get_close_history', { total_closed_alerts: value, false_positive_count: '1' })
        )
      );

      expect(details).toEqual(without(REAL_DETAILS, 'closeHistory'));
    });

    it('a close history with only one valid count is absent, not half filled', async () => {
      const details = okDetails(
        await read(withOutput('get_close_history', { total_closed_alerts: '3' }))
      );

      expect(details).toEqual(without(REAL_DETAILS, 'closeHistory'));
    });

    it('a prevalence or noise count that is not a number makes that piece absent', async () => {
      const details = okDetails(
        await read([
          ...realRows.filter(
            ({ stepId }) =>
              stepId !== 'get_global_prevalence' && stepId !== 'set_noise_signal_values'
          ),
          dataSet('get_global_prevalence', {
            total_alerts: 'many',
            unique_sources: 1,
            unique_actors: 1,
          }),
          dataSet('set_noise_signal_values', {
            noise_signal_total_alerts: 4,
            noise_signal_unique_sources: null,
            noise_signal_unique_actors: 1,
          }),
        ])
      );

      expect(details).toEqual(without(without(REAL_DETAILS, 'prevalence'), 'noise'));
    });

    describe('a count beyond the safe integers', () => {
      const unsafeValues = [
        ['a 20-digit string', '99999999999999999999'],
        ['the string of MAX_SAFE_INTEGER + 1', String(Number.MAX_SAFE_INTEGER + 1)],
        ['the number MAX_SAFE_INTEGER + 1', Number.MAX_SAFE_INTEGER + 1],
      ] as const;
      const MAX_SAFE = Number.MAX_SAFE_INTEGER;
      const withoutOverrides = (...stepIds: string[]): StepRow[] =>
        realRows.filter(({ stepId }) => !stepIds.includes(stepId));

      it.each(unsafeValues)('%s drops the close history piece', async (_label, value) => {
        const details = okDetails(
          await read(
            withOutput('get_close_history', {
              total_closed_alerts: value,
              false_positive_count: '1',
            })
          )
        );

        expect(details).toEqual(without(REAL_DETAILS, 'closeHistory'));
      });

      it.each(unsafeValues)('%s drops the prevalence piece', async (_label, value) => {
        const details = okDetails(
          await read([
            ...withoutOverrides('get_global_prevalence'),
            dataSet('get_global_prevalence', {
              total_alerts: value,
              unique_sources: 1,
              unique_actors: 1,
            }),
          ])
        );

        expect(details).toEqual(without(REAL_DETAILS, 'prevalence'));
      });

      it.each(unsafeValues)('%s drops the noise piece', async (_label, value) => {
        const details = okDetails(
          await read([
            ...withoutOverrides('set_noise_signal_values'),
            dataSet('set_noise_signal_values', {
              noise_signal_total_alerts: 1,
              noise_signal_unique_sources: 1,
              noise_signal_unique_actors: value,
            }),
          ])
        );

        expect(details).toEqual(without(REAL_DETAILS, 'noise'));
      });

      it.each(unsafeValues)('%s drops a top source', async (_label, value) => {
        const details = okDetails(
          await read([
            ...withoutOverrides('get_global_prevalence'),
            dataSet('get_global_prevalence', {
              total_alerts: 4,
              unique_sources: 1,
              unique_actors: 1,
              top_sources: [
                { key: 'unsafe', doc_count: value },
                { key: 'safe', doc_count: 2 },
              ],
            }),
          ])
        );

        expect(details.prevalence?.topSources).toEqual([{ name: 'safe', alerts: 2 }]);
      });

      it.each(unsafeValues)(
        '%s drops that alert from the related summaries',
        async (_label, value) => {
          const related = okRelated(
            await read([
              dataSet('build_related_summary', { related_summary: { id: 'unsafe', count: value } }),
              dataSet('build_related_summary', { related_summary: { id: 'safe', count: 2 } }),
            ])
          );

          expect(related).toEqual(new Map([['safe', { count: 2 }]]));
        }
      );

      it('keeps MAX_SAFE_INTEGER, as a number and as a string, in every count', async () => {
        const details = okDetails(
          await read([
            ...withoutOverrides(
              'get_close_history',
              'get_global_prevalence',
              'set_noise_signal_values'
            ),
            dataSet('get_close_history', {
              total_closed_alerts: MAX_SAFE,
              false_positive_count: String(MAX_SAFE),
            }),
            dataSet('get_global_prevalence', {
              total_alerts: String(MAX_SAFE),
              unique_sources: MAX_SAFE,
              unique_actors: 1,
              top_sources: [{ key: 'big', doc_count: MAX_SAFE }],
            }),
            dataSet('set_noise_signal_values', {
              noise_signal_total_alerts: MAX_SAFE,
              noise_signal_unique_sources: String(MAX_SAFE),
              noise_signal_unique_actors: 1,
            }),
            dataSet('build_related_summary', { related_summary: { id: 'big', count: MAX_SAFE } }),
          ])
        );

        expect(details.closeHistory).toEqual({ totalClosed: MAX_SAFE, falsePositives: MAX_SAFE });
        expect(details.prevalence).toEqual({
          totalAlerts: MAX_SAFE,
          uniqueSources: MAX_SAFE,
          uniqueActors: 1,
          topSources: [{ name: 'big', alerts: MAX_SAFE }],
        });
        expect(details.noise).toEqual({
          totalAlerts: MAX_SAFE,
          uniqueSources: MAX_SAFE,
          uniqueActors: 1,
        });
      });

      it('keeps MAX_SAFE_INTEGER as a related count', async () => {
        const related = okRelated(
          await read([
            dataSet('build_related_summary', {
              related_summary: { id: 'big', count: Number.MAX_SAFE_INTEGER },
            }),
          ])
        );

        expect(related).toEqual(new Map([['big', { count: Number.MAX_SAFE_INTEGER }]]));
      });
    });

    it('reads numeric strings in the prevalence and noise counts too', async () => {
      const details = okDetails(
        await read([
          ...realRows.filter(
            ({ stepId }) =>
              stepId !== 'get_global_prevalence' && stepId !== 'set_noise_signal_values'
          ),
          dataSet('get_global_prevalence', {
            total_alerts: '40',
            unique_sources: '2',
            unique_actors: '3',
          }),
          dataSet('set_noise_signal_values', {
            noise_signal_total_alerts: '41',
            noise_signal_unique_sources: '4',
            noise_signal_unique_actors: '5',
          }),
        ])
      );

      expect(details.prevalence).toEqual({
        totalAlerts: 40,
        uniqueSources: 2,
        uniqueActors: 3,
        topSources: [],
      });
      expect(details.noise).toEqual({ totalAlerts: 41, uniqueSources: 4, uniqueActors: 5 });
    });
  });

  describe('close reasons', () => {
    it('keeps only the string elements, and omits reasons when none is left', async () => {
      const withReasons = okDetails(
        await read(
          withOutput('get_close_history', {
            total_closed_alerts: '3',
            false_positive_count: '1',
            close_reasons_summary: [
              'false_positive',
              { key: 'resolved', doc_count: 2 },
              7,
              null,
              '',
            ],
          })
        )
      );
      const withNone = okDetails(
        await read(
          withOutput('get_close_history', {
            total_closed_alerts: '3',
            false_positive_count: '1',
            close_reasons_summary: [{ key: 'resolved' }, 7],
          })
        )
      );

      expect(withReasons.closeHistory).toEqual({
        totalClosed: 3,
        falsePositives: 1,
        reasons: ['false_positive'],
      });
      expect(withNone.closeHistory).toEqual({ totalClosed: 3, falsePositives: 1 });
    });

    it('treats a reasons value that is not an array as no reasons', async () => {
      const details = okDetails(
        await read(
          withOutput('get_close_history', {
            total_closed_alerts: '3',
            false_positive_count: '1',
            close_reasons_summary: 'false_positive',
          })
        )
      );

      expect(details.closeHistory).toEqual({ totalClosed: 3, falsePositives: 1 });
    });
  });

  describe('the caps', () => {
    const { maxValueLength, maxTopSources, maxCloseReasons, maxEntities } = TRAIL_EVIDENCE_BOUNDS;
    const long = (length: number, char = 'x'): string => char.repeat(length);
    /** What a value longer than the cap becomes: its first 119 characters and the marker. */
    const cut = (text: string = long(300)): string => `${text.slice(0, maxValueLength - 1)}…`;

    it('are the documented numbers', () => {
      expect(maxValueLength).toBe(120);
      expect(maxTopSources).toBe(5);
      expect(maxCloseReasons).toBe(5);
      expect(maxEntities).toBe(10);
    });

    it('cuts a rule value longer than 120 characters to 120 ending in the cut marker, and leaves a 120-character one whole', async () => {
      const details = okDetails(
        await read(
          withOutput('get_rule_metadata', {
            metadata: {
              rule_name: long(121),
              severity: long(120),
              rule_type: long(500),
              rule_description: long(10_000),
            },
          })
        )
      );

      expect(details.rule).toEqual({
        name: cut(),
        severity: long(120),
        type: cut(),
        description: cut(),
      });
    });

    it('leaves a value of exactly the cap whole and marks the first one over it', async () => {
      const details = okDetails(
        await read(
          withOutput('get_rule_metadata', {
            metadata: { rule_name: long(maxValueLength), rule_type: long(maxValueLength + 1) },
          })
        )
      );

      expect(details.rule?.name).toBe(long(maxValueLength));
      expect(details.rule?.type).toBe(`${long(maxValueLength - 1)}…`);
    });

    it('leaves out a rule value that is empty or not text, and the rule when none is left', async () => {
      const partial = okDetails(
        await read(
          withOutput('get_rule_metadata', {
            metadata: { rule_name: 'kept', severity: '', rule_type: 4, rule_description: null },
          })
        )
      );
      const none = okDetails(
        await read(withOutput('get_rule_metadata', { metadata: { rule_name: '', severity: 1 } }))
      );

      expect(partial.rule).toEqual({ name: 'kept' });
      expect(none).toEqual(without(REAL_DETAILS, 'rule'));
    });

    it('keeps at most 5 top sources, in order, with their names cut', async () => {
      const topSources = Array.from({ length: 8 }, (_, index) => ({
        key: index === 0 ? long(300) : `source-${index}`,
        doc_count: index + 1,
      }));
      const details = okDetails(
        await read(
          withOutput('get_global_prevalence', {
            total_alerts: 36,
            unique_sources: 8,
            unique_actors: 1,
            top_sources: topSources,
          })
        )
      );

      expect(details.prevalence?.topSources).toEqual([
        { name: cut(), alerts: 1 },
        { name: 'source-1', alerts: 2 },
        { name: 'source-2', alerts: 3 },
        { name: 'source-3', alerts: 4 },
        { name: 'source-4', alerts: 5 },
      ]);
    });

    it('drops a top source without a name or a count, and a top_sources that is not a list', async () => {
      const mixed = okDetails(
        await read(
          withOutput('get_global_prevalence', {
            total_alerts: 4,
            unique_sources: 1,
            unique_actors: 1,
            top_sources: [
              { key: 'ok', doc_count: '3' },
              { key: '', doc_count: 1 },
              { key: 'no-count' },
              { key: 'bad-count', doc_count: 'x' },
              null,
              'text',
              { key: 7, doc_count: 1 },
            ],
          })
        )
      );
      const notAList = okDetails(
        await read(
          withOutput('get_global_prevalence', {
            total_alerts: 4,
            unique_sources: 1,
            unique_actors: 1,
            top_sources: { key: 'x' },
          })
        )
      );

      expect(mixed.prevalence?.topSources).toEqual([{ name: 'ok', alerts: 3 }]);
      expect(notAList.prevalence).toEqual({
        totalAlerts: 4,
        uniqueSources: 1,
        uniqueActors: 1,
        topSources: [],
      });
    });

    it('keeps at most 5 close reasons, each cut to 120 characters with the cut marker', async () => {
      const reasons = Array.from({ length: 8 }, (_, index) =>
        index === 0 ? long(200) : `reason-${index}`
      );
      const details = okDetails(
        await read(
          withOutput('get_close_history', {
            total_closed_alerts: '9',
            false_positive_count: '2',
            close_reasons_summary: reasons,
          })
        )
      );

      expect(details.closeHistory?.reasons).toEqual([
        cut(),
        'reason-1',
        'reason-2',
        'reason-3',
        'reason-4',
      ]);
    });

    it('keeps at most 10 entities, in the order of the run, with id and name cut to 120', async () => {
      const entityRows = Array.from({ length: 14 }, (_, index) =>
        dataSet('build_host_entity', {
          current_entity: {
            id: index === 0 ? `host:${long(300)}` : `host:h${index}`,
            name: index === 0 ? long(300) : `h${index}`,
            type: 'host',
          },
        })
      );

      const details = okDetails(await read([...withoutStep('build_host_entity'), ...entityRows]));

      const entities = details.entities ?? [];
      expect(entities).toHaveLength(10);
      expect(entities[0]).toEqual({
        id: cut(`host:${long(300)}`),
        name: cut(),
        type: 'host',
      });
      expect(entities.slice(1).map(({ id }) => id)).toEqual(
        Array.from({ length: 9 }, (_, index) => `host:h${index + 1}`)
      );
      // The user entity of the real run came after the 14 hosts, past the cap.
      expect(entities.map(({ type }) => type)).toEqual(Array(10).fill('host'));
    });

    it('cuts the related summary to 120 characters, ending in the cut marker, and keeps the count', async () => {
      const related = okRelated(
        await read([
          dataSet('build_related_summary', {
            related_summary: { id: 'a', count: '12', summary: long(5000) },
          }),
        ])
      );

      expect(related.get('a')).toEqual({ count: 12, summary: cut() });
    });
  });

  describe('entities', () => {
    it('keeps a name and a type only when they are text, and drops an entity without an id', async () => {
      const details = okDetails(
        await read([
          ...realRows.filter(
            ({ stepId }) => stepId !== 'build_host_entity' && stepId !== 'build_user_entity'
          ),
          dataSet('build_host_entity', { current_entity: { id: 'host:a', name: 4, type: null } }),
          dataSet('build_host_entity', { current_entity: { name: 'no id', type: 'host' } }),
          dataSet('build_host_entity', { current_entity: { id: '', name: 'empty id' } }),
          dataSet('build_host_entity', { current_entity: [] }),
          dataSet('build_user_entity', {
            current_entity: { id: 'user:b', name: 'b', type: 'user' },
          }),
        ])
      );

      expect(details.entities).toEqual([
        { id: 'host:a' },
        { id: 'user:b', name: 'b', type: 'user' },
      ]);
    });

    it('lists an entity id once', async () => {
      const entity = { current_entity: { id: 'host:a', name: 'a', type: 'host' } };
      const details = okDetails(
        await read([
          dataSet('build_host_entity', entity),
          dataSet('build_host_entity', entity),
          dataSet('build_user_entity', { current_entity: { id: 'host:a', name: 'other' } }),
        ])
      );

      expect(details.entities).toEqual([{ id: 'host:a', name: 'a', type: 'host' }]);
    });

    it('puts the earliest record first when the engine returns newest first', async () => {
      const entity = (id: string, startedAt: string): StepRow => ({
        ...dataSet('build_host_entity', { current_entity: { id } }),
        startedAt,
      });

      const details = okDetails(
        await read([
          entity('host:third', '2026-11-30T15:28:46.000Z'),
          entity('host:second', '2026-11-30T15:28:45.000Z'),
          entity('host:first', '2026-11-30T15:28:44.000Z'),
        ])
      );

      expect(details.entities?.map(({ id }) => id)).toEqual([
        'host:first',
        'host:second',
        'host:third',
      ]);
    });

    it('asks for the start time of each record so it can put them in run order', async () => {
      const { deps, getStepRecords } = setup();

      await readEvidence(BATCH_RUN_ID, deps);

      expect(getStepRecords).toHaveBeenCalledWith(
        expect.objectContaining({ sourceIncludes: expect.arrayContaining(['startedAt']) }),
        'default',
        expect.anything()
      );
    });
  });

  describe('text from alerts and runs stays text', () => {
    const HOSTILE = [
      '<img src=x onerror=alert(1)>',
      '[click me](javascript:alert(1))',
      '**bold** `code` <script>alert(1)</script>',
      'line one\nline two\u0000\u001b[31mred',
    ];

    it.each(HOSTILE)('returns %j unchanged in every text position', async (text) => {
      const record = await read([
        dataSet('get_rule_metadata', {
          metadata: { rule_name: text, severity: text, rule_type: text, rule_description: text },
        }),
        dataSet('get_global_prevalence', {
          total_alerts: 1,
          unique_sources: 1,
          unique_actors: 1,
          top_sources: [{ key: text, doc_count: 1 }],
        }),
        dataSet('get_close_history', {
          total_closed_alerts: 1,
          false_positive_count: 1,
          close_reasons_summary: [text],
        }),
        dataSet('build_host_entity', {
          current_entity: { id: `host:${text}`, name: text, type: text },
        }),
        dataSet('build_related_summary', { related_summary: { id: 'a', count: 1, summary: text } }),
      ]);

      const details = okDetails(record);
      expect(details.rule).toEqual({ name: text, severity: text, type: text, description: text });
      expect(details.prevalence?.topSources).toEqual([{ name: text, alerts: 1 }]);
      expect(details.closeHistory?.reasons).toEqual([text]);
      expect(details.entities).toEqual([{ id: `host:${text}`, name: text, type: text }]);
      expect(okRelated(record).get('a')).toEqual({ count: 1, summary: text });
    });

    it('cuts a 10,000-character hostile value to 120 characters with the cut marker and keeps the start of it', async () => {
      const text = `<img src=x onerror=alert(1)>${'A'.repeat(10_000)}`;

      const details = okDetails(
        await read(withOutput('get_rule_metadata', { metadata: { rule_name: text } }))
      );

      expect(details.rule?.name).toBe(`${text.slice(0, 119)}…`);
      expect(details.rule?.name).toHaveLength(120);
      expect(details.rule?.name?.startsWith('<img src=x onerror=alert(1)>')).toBe(true);
    });
  });
});

describe('the evidence step ids', () => {
  /** The step names of a managed workflow, at any depth. */
  const collectStepNames = (node: unknown, names: Set<string> = new Set()): Set<string> => {
    if (Array.isArray(node)) {
      for (const item of node) collectStepNames(item, names);
    } else if (typeof node === 'object' && node !== null) {
      const { name, ...rest } = node as Record<string, unknown>;
      if (typeof name === 'string') names.add(name);
      for (const value of Object.values(rest)) collectStepNames(value, names);
    }
    return names;
  };

  const analysisStepNames = (): Set<string> => {
    const definition = getManagedWorkflowDefinition(SECURITY_ALERT_ANALYSIS_WORKFLOW_ID);
    const yaml = definition && 'yaml' in definition ? definition.yaml : undefined;
    if (yaml === undefined) throw new Error('The alert analysis workflow has no static YAML');
    const { steps } = parse(yaml) as { steps: unknown };
    return collectStepNames(steps);
  };

  // The reader asks the engine for these ids: a rename that is not followed here would make the
  // evidence empty, with no error.
  it.each([...EVIDENCE_STEP_IDS])('%s is a step of the managed alert analysis workflow', (id) => {
    expect(analysisStepNames().has(id)).toBe(true);
  });

  it('finds a step that is nested inside another step', () => {
    expect(analysisStepNames().has('build_host_entity')).toBe(true);
    expect(analysisStepNames().has('build_related_summary')).toBe(true);
  });

  it('does not find a step that is not in the workflow', () => {
    expect(analysisStepNames().has('get_rule_metadata_renamed')).toBe(false);
  });
});
