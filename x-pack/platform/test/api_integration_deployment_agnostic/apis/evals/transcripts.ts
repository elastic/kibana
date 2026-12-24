/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  EVALS_SCORES_URL,
  EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL,
  EVALS_EXPERIMENT_SCORES_URL,
  EvaluationIndices,
  type GetEvaluationExperimentExampleTranscriptResponse,
  type GetEvaluationExperimentScoresResponse,
  type IngestScoresRequestBodyInput,
  type IngestScoresResponse,
  type Transcript,
} from '@kbn/evals-common';
import type { DeploymentAgnosticFtrProviderContext } from '../../ftr_provider_context';
import type { SupertestWithRoleScopeType } from '../../services';
import { getEvalsApiClientForRole } from './helpers/api_client';
import {
  buildScore,
  buildScoresRequestBody,
  uniqueSuffix,
  uniqueTraceId,
} from './helpers/fixtures';

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const roleScopedSupertest = getService('roleScopedSupertest');
  const es = getService('es');
  const spaces = getService('spaces');

  let adminClient: SupertestWithRoleScopeType;
  let viewerClient: SupertestWithRoleScopeType;

  describe('Evals - Transcripts and turn scores', function () {
    const suiteId = `ftr-transcripts-${uniqueSuffix()}`;
    const experimentId = `experiment-${suiteId}`;
    const datasetId = `dataset-${suiteId}`;
    const datasetName = `Dataset ${suiteId}`;
    const exampleId = 'example-1';
    const example = { id: exampleId, index: 0, dataset: { id: datasetId, name: datasetName } };

    const transcript: Transcript = {
      conversations: [
        {
          id: 'default',
          turns: [
            {
              id: 't1',
              index: 0,
              conversation_id: 'default',
              message: 'What is Elasticsearch?',
              reply: 'A search engine.',
              trace_ids: [uniqueTraceId()],
              status: 'completed',
              steps: [{ type: 'tool_call', result: 'x'.repeat(10_000) }],
            },
            {
              id: 't2',
              index: 1,
              conversation_id: 'default',
              message: 'Who makes it?',
              reply: 'Elastic.',
              trace_ids: [uniqueTraceId()],
              status: 'completed',
            },
          ],
        },
      ],
    };

    const transcriptPath = (repetitionIndex: number, space?: string) =>
      `${space ? `/s/${space}` : ''}${EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL.replace(
        '{experimentId}',
        encodeURIComponent(experimentId)
      )
        .replace('{datasetId}', encodeURIComponent(datasetId))
        .replace('{exampleId}', exampleId)
        .replace('{repetitionIndex}', String(repetitionIndex))}`;

    const buildBody = (): IngestScoresRequestBodyInput => ({
      ...buildScoresRequestBody({
        experimentId,
        suiteId,
        scores: [
          {
            ...buildScore({
              exampleId,
              exampleIndex: 0,
              datasetId,
              datasetName,
              evaluatorName: 'groundedness (per turn)',
              score: 0.75,
            }),
            task: { repetition_index: 0 },
          },
        ],
      }),
      turn_scores: transcript.conversations[0].turns.map((turn, index) => ({
        example,
        task: { repetition_index: 0 },
        conversation: { key: 'default' },
        turn: { id: turn.id, index: turn.index, trace_ids: turn.trace_ids },
        evaluator: {
          name: 'groundedness (per turn)',
          score: index === 0 ? 1 : 0.5,
          explanation: `turn ${turn.id}`,
          kind: 'llm',
        },
      })),
      transcripts: [{ example, task: { repetition_index: 0 }, transcript }],
    });

    before(async () => {
      adminClient = await getEvalsApiClientForRole(roleScopedSupertest, 'admin');
      viewerClient = await getEvalsApiClientForRole(roleScopedSupertest, 'viewer');
    });

    after(async () => {
      await adminClient.destroy();
      await viewerClient.destroy();
      await Promise.all(
        [
          EvaluationIndices.SCORES,
          EvaluationIndices.TURN_SCORES,
          EvaluationIndices.TRANSCRIPTS,
        ].map((index) =>
          es
            .deleteByQuery({
              index,
              query: { term: { 'metadata.suite_id': suiteId } },
              refresh: true,
              conflicts: 'proceed',
              ignore_unavailable: true,
            })
            .catch(() => {
              // best-effort cleanup
            })
        )
      );
    });

    it('writes scores, turn scores and the transcript through the scores route', async () => {
      const { body } = await adminClient.post(EVALS_SCORES_URL).send(buildBody()).expect(200);

      const result = body as IngestScoresResponse;
      expect(result.ingested).to.eql(1);
      expect(result.turn_scores).to.eql({ ingested: 2, conflicted: 0, failed: [] });
      expect(result.transcripts).to.eql({ ingested: 1, conflicted: 0, failed: [] });
    });

    it('does not write the same turn score or transcript twice', async () => {
      const { body } = await adminClient.post(EVALS_SCORES_URL).send(buildBody()).expect(200);

      const result = body as IngestScoresResponse;
      expect(result.conflicted).to.eql(1);
      expect(result.turn_scores?.conflicted).to.eql(2);
      expect(result.transcripts?.conflicted).to.eql(1);
    });

    it('keeps one example score per evaluator in the scores stream', async () => {
      const path = EVALS_EXPERIMENT_SCORES_URL.replace(
        '{experimentId}',
        encodeURIComponent(experimentId)
      );
      const { body } = await adminClient.get(path).expect(200);

      const { scores } = body as GetEvaluationExperimentScoresResponse;
      expect(scores).to.have.length(1);
      expect(scores[0].evaluator.name).to.eql('groundedness (per turn)');
      expect(scores[0].evaluator.score).to.eql(0.75);
    });

    it('reads the transcript and turn scores back for viewers', async () => {
      const { body } = await viewerClient.get(transcriptPath(0)).expect(200);

      const result = body as GetEvaluationExperimentExampleTranscriptResponse;
      expect(result.transcript?.conversations[0].turns.map(({ id }) => id)).to.eql(['t1', 't2']);
      expect(
        result.turn_scores.map(({ turn_id: turnId, evaluator }) => [turnId, evaluator.score])
      ).to.eql([
        ['t1', 1],
        ['t2', 0.5],
      ]);
    });

    it('returns one experiment when an execution ran several on the same example', async () => {
      const executionId = `execution-${suiteId}`;
      const sharedExample = { ...example, id: 'example-shared' };
      const [turn] = transcript.conversations[0].turns;
      for (const name of ['first', 'second']) {
        await adminClient
          .post(EVALS_SCORES_URL)
          .send({
            ...buildScoresRequestBody({
              experimentId: `${experimentId}-${name}`,
              executionId,
              suiteId,
              scores: [],
            }),
            turn_scores: [
              {
                example: sharedExample,
                task: { repetition_index: 0 },
                conversation: { key: 'default' },
                turn: { id: turn.id, index: turn.index, trace_ids: turn.trace_ids },
                evaluator: { name: 'groundedness (per turn)', score: 1, explanation: name },
              },
            ],
            transcripts: [
              {
                example: sharedExample,
                task: { repetition_index: 0 },
                transcript: {
                  conversations: [{ id: 'default', turns: [{ ...turn, reply: name }] }],
                },
              },
            ],
          })
          .expect(200);
      }

      // The UI opens an execution with its id in place of the experiment id.
      const path = transcriptPath(0)
        .replace(encodeURIComponent(experimentId), encodeURIComponent(executionId))
        .replace(`/examples/${exampleId}/`, `/examples/${sharedExample.id}/`);
      const { body } = await adminClient
        .get(`${path}?execution_id=${encodeURIComponent(executionId)}`)
        .expect(200);

      const result = body as GetEvaluationExperimentExampleTranscriptResponse;
      expect(result.transcript?.conversations[0].turns[0].reply).to.eql('second');
      expect(result.turn_scores.map(({ evaluator }) => evaluator.explanation)).to.eql(['second']);
    });

    it('returns no transcript for a repetition that has none', async () => {
      const { body } = await adminClient.get(transcriptPath(5)).expect(200);
      expect(body).to.eql({ turn_scores: [], turn_scores_truncated: false });
    });

    it('rejects turn scores and transcripts without manage_evals privileges', async () => {
      await viewerClient.post(EVALS_SCORES_URL).send(buildBody()).expect(403);
    });

    it('shortens transcripts over the size limit and marks them', async () => {
      const largeExampleId = 'example-large';
      const largeTranscript: Transcript = {
        conversations: [
          {
            id: 'default',
            turns: [
              {
                ...transcript.conversations[0].turns[0],
                steps: Array.from({ length: 300 }, () => ({ result: 'y'.repeat(4000) })),
              },
            ],
          },
        ],
      };
      await adminClient
        .post(EVALS_SCORES_URL)
        .send({
          ...buildScoresRequestBody({ experimentId, suiteId, scores: [] }),
          transcripts: [
            {
              example: { ...example, id: largeExampleId },
              task: { repetition_index: 0 },
              transcript: largeTranscript,
            },
          ],
        })
        .expect(200);

      const { body } = await adminClient
        .get(transcriptPath(0).replace(`/examples/${exampleId}/`, `/examples/${largeExampleId}/`))
        .expect(200);
      const stored = (body as GetEvaluationExperimentExampleTranscriptResponse).transcript;
      expect(stored?.truncated).to.be(true);
      expect(stored?.conversations[0].turns[0].truncated).to.be(true);
    });

    describe('spaces', () => {
      const spaceId = `evals-transcripts-${suiteId}`;

      before(async () => {
        await spaces.create({ id: spaceId, name: 'Evals Transcripts Space', disabledFeatures: [] });
      });

      after(async () => {
        await spaces.delete(spaceId);
      });

      it('keeps transcripts and turn scores ingested in the default space out of another space', async () => {
        const { body } = await adminClient.get(transcriptPath(0, spaceId)).expect(200);
        expect(body).to.eql({ turn_scores: [], turn_scores_truncated: false });
      });
    });
  });
}
