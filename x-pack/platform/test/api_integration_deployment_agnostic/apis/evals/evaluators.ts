/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import {
  EVALS_EVALUATE_URL,
  EVALS_EVALUATORS_URL,
  EVALS_EVALUATOR_URL,
  EVALS_TEST_EVALUATOR_URL,
  EVALS_TRACE_EVIDENCE_URL,
  EVALS_VALIDATE_URL,
  type CreateEvaluatorResponse,
  type DeleteEvaluatorResponse,
  type EvaluateResponse,
  type ValidateResponse,
  type GetEvaluatorResponse,
  type GetTraceEvidenceResponse,
  type ListEvaluatorsResponse,
  type LlmJudgeConfig,
  type UpdateEvaluatorResponse,
} from '@kbn/evals-common';
import type { DeploymentAgnosticFtrProviderContext } from '../../ftr_provider_context';
import type { SupertestWithRoleScopeType } from '../../services';
import { getEvalsApiClientForRole } from './helpers/api_client';
import { seedTrace, uniqueSuffix, uniqueTraceId } from './helpers/fixtures';

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const roleScopedSupertest = getService('roleScopedSupertest');
  const es = getService('es');
  const spaces = getService('spaces');

  let adminClient: SupertestWithRoleScopeType;
  let viewerClient: SupertestWithRoleScopeType;

  const evaluatorPath = (name: string) =>
    EVALS_EVALUATOR_URL.replace('{name}', encodeURIComponent(name));
  const traceEvidencePath = (traceId: string) =>
    EVALS_TRACE_EVIDENCE_URL.replace('{traceId}', encodeURIComponent(traceId));

  const judge: LlmJudgeConfig = {
    prompt: 'Response: {{{agent_response}}}\nRate its professional tone.',
    system_prompt: 'Judge the response according to the supplied criteria.',
    evidence: ['response'],
    output: { scores: [{ name: 'tone', type: 'number' }] },
  };

  describe('Evals - Evaluators', function () {
    const suffix = uniqueSuffix();

    before(async () => {
      adminClient = await getEvalsApiClientForRole(roleScopedSupertest, 'admin');
      viewerClient = await getEvalsApiClientForRole(roleScopedSupertest, 'viewer');
    });

    after(async () => {
      await adminClient.destroy();
      await viewerClient.destroy();
    });

    it('lists the registered evaluators with read_evals (admin)', async () => {
      const { body } = await adminClient.get(EVALS_EVALUATORS_URL).expect(200);

      const response = body as ListEvaluatorsResponse;
      expect(response.evaluators.length).to.be.greaterThan(0);
      expect(response.evaluators.every((evaluator) => typeof evaluator.name === 'string')).to.be(
        true
      );
    });

    it('allows listing evaluators with read_evals (viewer)', async () => {
      await viewerClient.get(EVALS_EVALUATORS_URL).expect(200);
    });

    describe('trace evidence', () => {
      const traceId = uniqueTraceId();
      const traceIndex = `traces-evals-evidence-ftr-${suffix}`;

      before(async () => {
        await seedTrace(es, traceIndex, traceId, [
          {
            spanId: 'span-1',
            name: 'root span',
            timestamp: '2024-01-01T00:00:00.000Z',
            durationNanos: 5_000_000,
            attributes: {
              'elastic.inference.span.kind': 'LLM',
              'gen_ai.input.messages': JSON.stringify([
                {
                  role: 'user',
                  parts: [{ type: 'text', content: 'What is the service status?' }],
                },
              ]),
              'gen_ai.output.messages': JSON.stringify([
                {
                  role: 'assistant',
                  parts: [{ type: 'text', content: 'The service is healthy.' }],
                },
              ]),
            },
          },
          {
            spanId: 'span-2',
            parentSpanId: 'span-1',
            name: 'tool span',
            timestamp: '2024-01-01T00:00:00.002Z',
            durationNanos: 1_000_000,
            attributes: {
              'elastic.inference.span.kind': 'TOOL',
              'gen_ai.tool.call.id': 'call-1',
              'gen_ai.tool.name': 'health_check',
              'gen_ai.tool.call.arguments': '{"service":"evals-ftr"}',
              'gen_ai.tool.call.result': '{"status":"healthy"}',
            },
          },
        ]);
      });

      after(async () => {
        await es.indices.delete({ index: traceIndex }).catch(() => {
          // best-effort cleanup
        });
      });

      it('returns normalized evidence using automatic profile detection', async () => {
        const { body } = await adminClient.get(traceEvidencePath(traceId)).expect(200);

        const result = body as GetTraceEvidenceResponse;
        expect(result.status).to.be('resolved');
        if (result.status !== 'resolved') {
          throw new Error(`Expected resolved evidence, received ${result.status}`);
        }

        expect(result).not.to.have.property('best_effort');
        expect(result.profile).to.be('elastic-inference');
        expect(result.evidence).to.eql({
          input: { message: 'What is the service status?' },
          response: { message: 'The service is healthy.' },
          steps: [
            {
              tool_call_id: 'call-1',
              tool_id: 'health_check',
              arguments: { service: 'evals-ftr' },
              result: { status: 'healthy' },
            },
          ],
        });
      });

      it('allows a viewer to wait for complete normalized evidence', async () => {
        const { body } = await viewerClient
          .get(traceEvidencePath(traceId))
          .query({ profile: 'elastic-inference', wait: 'complete' })
          .expect(200);

        const result = body as GetTraceEvidenceResponse;
        expect(result.status).to.be('resolved');
        if (result.status !== 'resolved') {
          throw new Error(`Expected resolved evidence, received ${result.status}`);
        }

        expect(result).not.to.have.property('best_effort');
        expect(result.profile).to.be('elastic-inference');
      });
    });

    describe('multi-turn evaluation', () => {
      const firstTraceId = uniqueTraceId();
      const secondTraceId = uniqueTraceId();
      const traceIndex = `traces-evals-multi-turn-ftr-${suffix}`;
      const message = (role: string, content: string) => ({
        role,
        parts: [{ type: 'text', content }],
      });
      const turnSpan = (
        question: string,
        history: object[],
        answer: string,
        durationNanos: number
      ) => ({
        spanId: 'llm',
        name: 'chat',
        timestamp: '2024-01-01T00:00:00.000Z',
        durationNanos,
        attributes: {
          'elastic.inference.span.kind': 'LLM',
          'gen_ai.input.messages': JSON.stringify([...history, message('user', question)]),
          'gen_ai.output.messages': JSON.stringify([message('assistant', answer)]),
        },
      });
      const subject = (scope?: Record<string, unknown>) => ({
        mode: 'multi-turn',
        turns: [
          { turn_id: 't1', conversation_id: 'default', trace_ids: [firstTraceId] },
          {
            turn_id: 't2',
            conversation_id: 'default',
            trace_ids: [secondTraceId],
            reference_data: { expected: 'Elastic.' },
          },
        ],
        ...(scope ? { scope } : {}),
      });

      before(async () => {
        await seedTrace(es, traceIndex, firstTraceId, [
          turnSpan('What is Elasticsearch?', [], 'A search engine.', 2_000_000_000),
        ]);
        await es.bulk({
          index: traceIndex,
          refresh: 'wait_for',
          operations: [
            { index: {} },
            {
              trace_id: secondTraceId,
              trace: { id: secondTraceId },
              span_id: 'llm',
              name: 'chat',
              '@timestamp': '2024-01-01T00:01:00.000Z',
              duration: 3_000_000_000,
              attributes: turnSpan(
                'Who makes it?',
                [
                  message('user', 'What is Elasticsearch?'),
                  message('assistant', 'A search engine.'),
                ],
                'Elastic.',
                3_000_000_000
              ).attributes,
            },
          ],
        });
      });

      after(async () => {
        await es.indices.delete({ index: traceIndex }).catch(() => {
          // best-effort cleanup
        });
      });

      it('reads the current question of a follow-up turn', async () => {
        const { body } = await adminClient
          .get(traceEvidencePath(secondTraceId))
          .query({ profile: 'elastic-inference' })
          .expect(200);

        const result = body as GetTraceEvidenceResponse;
        if (result.status !== 'resolved') {
          throw new Error(`Expected resolved evidence, received ${result.status}`);
        }
        expect(result.evidence.input).to.eql({ message: 'Who makes it?' });
      });

      it('names a changed scope and reports each turn it could not read', async () => {
        // `_evaluate` reads traces as the Kibana system user, which the regular index this
        // suite seeds is not visible to, so every turn reports its trace as not ready
        // without failing the request.
        const { body } = await adminClient
          .post(EVALS_EVALUATE_URL)
          .send({
            subject: subject({ scope: 'turn', combine: 'min' }),
            evaluators: [{ name: 'latency' }],
          })
          .expect(200);

        const [result] = (body as EvaluateResponse).results;
        expect(result.scope).to.eql({
          scope: 'turn',
          combine: 'min',
          name: 'latency (per turn, lowest)',
        });
        expect(
          result.turns?.map(({ turn_id: turnId, turn_index: turnIndex, error }) => [
            turnId,
            turnIndex,
            error?.code,
          ])
        ).to.eql([
          ['t1', 0, 'trace_not_ready'],
          ['t2', 1, 'trace_not_ready'],
        ]);
      });

      it('validates evidence on every graded turn', async () => {
        const { body } = await adminClient
          .post(EVALS_VALIDATE_URL)
          .send({ subject: subject({ scope: 'turn' }), evaluators: [{ name: 'correctness' }] })
          .expect(200);

        expect((body as ValidateResponse).evaluators[0]).to.eql({
          name: 'correctness',
          version: (body as ValidateResponse).evaluators[0].version,
          ready: true,
          unmet: [],
        });
      });

      it('refuses multi-turn subjects that send traces', async () => {
        await adminClient
          .post(EVALS_EVALUATE_URL)
          .send({
            subject: { mode: 'multi-turn', traces: [{ trace_id: firstTraceId }] },
            evaluators: [{ name: 'latency' }],
          })
          .expect(400);
      });
    });

    describe('CRUD', () => {
      const name = `ftr-tone-${suffix}`;
      let exists = false;

      after(async () => {
        if (exists) {
          await adminClient.delete(evaluatorPath(name)).catch(() => {
            // best-effort cleanup
          });
        }
      });

      it('validates draft evaluator tests without persisting them', async () => {
        const draftName = `draft-${suffix}`;

        await adminClient
          .post(EVALS_TEST_EVALUATOR_URL)
          .send({
            definition: {
              name: draftName,
              description: 'Unsaved evaluator',
              judge: { ...judge, prompt: '{{{undeclared_reference}}}' },
            },
            connector_id: 'missing-connector',
            subject: { traces: [{ trace_id: '1234567890abcdef1234567890abcdef' }] },
          })
          .expect(400);

        await adminClient.get(evaluatorPath(draftName)).expect(404);
      });

      it('validates evaluator test execution inputs at the API boundary', async () => {
        const definition = {
          name: `draft-input-${suffix}`,
          description: 'Unsaved evaluator',
          judge,
        };

        await adminClient
          .post(EVALS_TEST_EVALUATOR_URL)
          .send({
            definition,
            connector_id: 'missing-connector',
            subject: { traces: [{ trace_id: 'not-a-trace' }] },
          })
          .expect(400);
        await adminClient
          .post(EVALS_TEST_EVALUATOR_URL)
          .send({
            definition,
            subject: { traces: [{ trace_id: '1234567890abcdef1234567890abcdef' }] },
          })
          .expect(400);
        await adminClient
          .post(EVALS_TEST_EVALUATOR_URL)
          .send({
            definition,
            connector_id: 'missing-connector',
            subject: {
              traces: [{ trace_id: '1234567890abcdef1234567890abcdef' }],
              instrumentation: { profile: 'unsupported' },
            },
          })
          .expect(400);
      });

      it('requires manage_evals to test a draft', async () => {
        await viewerClient
          .post(EVALS_TEST_EVALUATOR_URL)
          .send({
            definition: {
              name: `viewer-draft-${suffix}`,
              description: 'Unsaved evaluator',
              judge,
            },
            connector_id: 'missing-connector',
            subject: { traces: [{ trace_id: '1234567890abcdef1234567890abcdef' }] },
          })
          .expect(403);
      });

      it('rejects a definition without a system prompt', async () => {
        const { system_prompt: _systemPrompt, ...judgeWithoutSystemPrompt } = judge;

        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({
            name: `missing-system-${suffix}`,
            description: 'Invalid evaluator',
            judge: judgeWithoutSystemPrompt,
          })
          .expect(400);
      });

      it('rejects a prompt that references undeclared data', async () => {
        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({
            name: `invalid-prompt-${suffix}`,
            description: 'Invalid evaluator',
            judge: { ...judge, prompt: '{{{undeclared_reference}}}' },
          })
          .expect(400);
      });

      it('rejects an invalid evaluator name', async () => {
        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({
            name: `Invalid-Name-${suffix}`,
            description: 'Invalid evaluator',
            judge,
          })
          .expect(400);
      });

      it('rejects changes to built-in evaluators', async () => {
        await adminClient
          .put(evaluatorPath('correctness'))
          .send({ description: 'Changed' })
          .expect(409);
        await adminClient.delete(evaluatorPath('correctness')).expect(409);
      });

      it('creates a user-defined evaluator with manage_evals', async () => {
        const { body } = await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({ name, description: 'Initial tone evaluator', judge })
          .expect(200);

        const created = body as CreateEvaluatorResponse;
        exists = true;
        expect(created.evaluator.name).to.eql(name);
        expect(created.evaluator.version).to.eql('1.0.0');
        expect(created.evaluator.origin).to.eql('user_defined');
        expect(created.evaluator.judge).to.eql(judge);
      });

      it('rejects evaluator creation without manage_evals', async () => {
        await viewerClient
          .post(EVALS_EVALUATORS_URL)
          .send({ name: `viewer-${suffix}`, description: 'Not allowed', judge })
          .expect(403);
      });

      it('rejects duplicate and built-in names', async () => {
        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({ name, description: 'Duplicate', judge })
          .expect(409);
        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({ name: 'correctness', description: 'Replacement', judge })
          .expect(409);
      });

      it('gets the latest definition and its version history', async () => {
        const { body } = await adminClient.get(evaluatorPath(name)).expect(200);
        const response = body as GetEvaluatorResponse;

        expect(response.evaluator.name).to.eql(name);
        expect(response.evaluator.version).to.eql('1.0.0');
        expect(response.evaluator.versions).to.eql(['1.0.0']);
      });

      it('allows a viewer to read a persisted evaluator', async () => {
        await viewerClient.get(evaluatorPath(name)).expect(200);
      });

      it('validates a persisted evaluator definition', async () => {
        const { body } = await adminClient
          .post(EVALS_VALIDATE_URL)
          .send({
            subject: { traces: [{ trace_id: '1234567890abcdef1234567890abcdef' }] },
            evaluators: [{ name }],
          })
          .expect(200);

        expect(body.evaluators).to.eql([
          {
            name,
            version: '1.0.0',
            ready: false,
            unmet: ['response.message'],
            remediation: 'enable includeLlmResponses',
          },
        ]);
      });

      it('writes a new version without replacing the old one', async () => {
        const { body } = await adminClient
          .put(evaluatorPath(name))
          .send({ description: 'Updated tone evaluator' })
          .expect(200);
        const updated = body as UpdateEvaluatorResponse;

        // A patch: the description is not shown to the judge, so scores still compare.
        expect(updated.evaluator.version).to.eql('1.0.1');
        expect(updated.evaluator.description).to.eql('Updated tone evaluator');

        const { body: oldBody } = await adminClient
          .get(evaluatorPath(name))
          .query({ version: '1.0.0' })
          .expect(200);
        const oldVersion = oldBody as GetEvaluatorResponse;
        expect(oldVersion.evaluator.description).to.eql('Initial tone evaluator');
        expect(oldVersion.evaluator.versions).to.eql(['1.0.1', '1.0.0']);
      });

      it('rejects an update with no changes', async () => {
        await adminClient.put(evaluatorPath(name)).send({}).expect(400);
      });

      it('refuses an edit made from a version that has since been superseded', async () => {
        const { body } = await adminClient
          .put(evaluatorPath(name))
          .send({ description: 'Stale tone evaluator', base_version: '1.0.0' })
          .expect(409);
        expect(body.message).to.contain('changed to version 1.0.1');

        const { body: latestBody } = await adminClient.get(evaluatorPath(name)).expect(200);
        expect((latestBody as GetEvaluatorResponse).evaluator.version).to.eql('1.0.1');
      });

      it('lists the latest persisted version alongside built-ins', async () => {
        const { body } = await adminClient.get(EVALS_EVALUATORS_URL).expect(200);
        const response = body as ListEvaluatorsResponse;
        const found = response.evaluators.find((evaluator) => evaluator.name === name);

        expect(found?.version).to.eql('1.0.1');
        expect(found?.origin).to.eql('user_defined');
      });

      it('rejects update and delete without manage_evals', async () => {
        await viewerClient
          .put(evaluatorPath(name))
          .send({ description: 'Not allowed' })
          .expect(403);
        await viewerClient.delete(evaluatorPath(name)).expect(403);
      });

      it('deletes one pinned version while preserving the definition', async () => {
        const { body } = await adminClient
          .delete(evaluatorPath(name))
          .query({ version: '1.0.0' })
          .expect(200);
        expect((body as DeleteEvaluatorResponse).deleted).to.eql(1);

        await adminClient.get(evaluatorPath(name)).query({ version: '1.0.0' }).expect(404);
        const { body: latestBody } = await adminClient.get(evaluatorPath(name)).expect(200);
        expect((latestBody as GetEvaluatorResponse).evaluator.version).to.eql('1.0.1');
      });

      it('deletes every remaining version', async () => {
        const { body } = await adminClient.delete(evaluatorPath(name)).expect(200);
        expect((body as DeleteEvaluatorResponse).deleted).to.eql(1);
        await adminClient.get(evaluatorPath(name)).expect(404);
        exists = false;
      });
    });

    describe('score direction', () => {
      const name = `ftr-direction-${suffix}`;
      const mixedJudge: LlmJudgeConfig = {
        ...judge,
        output: {
          scores: [
            { name: 'grounded', type: 'number' },
            { name: 'hallucination', type: 'number', direction: 'minimize' },
          ],
        },
      };

      after(async () => {
        await adminClient.delete(evaluatorPath(name)).catch(() => {
          // best-effort cleanup
        });
      });

      it('rejects a direction outside maximize, minimize, and neutral', async () => {
        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({
            name: `bad-direction-${suffix}`,
            description: 'Invalid evaluator',
            judge: {
              ...judge,
              output: { scores: [{ name: 'tone', type: 'number', direction: 'upward' }] },
            },
          })
          .expect(400);
      });

      it('stores a direction per score', async () => {
        const { body } = await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({ name, description: 'Mixed-direction evaluator', judge: mixedJudge })
          .expect(200);

        expect((body as CreateEvaluatorResponse).evaluator.judge).to.eql(mixedJudge);
      });

      it('writes no version when a score without a direction is saved as maximize', async () => {
        const { body } = await adminClient
          .put(evaluatorPath(name))
          .send({
            judge: {
              ...mixedJudge,
              output: {
                scores: [
                  { name: 'grounded', type: 'number', direction: 'maximize' },
                  { name: 'hallucination', type: 'number', direction: 'minimize' },
                ],
              },
            },
          })
          .expect(200);

        expect((body as UpdateEvaluatorResponse).evaluator.version).to.eql('1.0.0');
      });

      it('takes a major when a score changes direction', async () => {
        const { body } = await adminClient
          .put(evaluatorPath(name))
          .send({
            judge: {
              ...mixedJudge,
              output: {
                scores: [
                  { name: 'grounded', type: 'number', direction: 'neutral' },
                  { name: 'hallucination', type: 'number', direction: 'minimize' },
                ],
              },
            },
          })
          .expect(200);

        expect((body as UpdateEvaluatorResponse).evaluator.version).to.eql('2.0.0');
      });
    });

    describe('spaces', () => {
      const spaceId = `evals-evaluators-${suffix}`;
      const inSpace = (path: string) => `/s/${spaceId}${path}`;
      const name = `ftr-space-tone-${suffix}`;
      let defaultExists = false;
      let spaceExists = false;

      before(async () => {
        await spaces.create({ id: spaceId, name: 'Evals Evaluators Space', disabledFeatures: [] });
      });

      after(async () => {
        if (defaultExists) {
          await adminClient.delete(evaluatorPath(name)).catch(() => {
            // best-effort cleanup
          });
        }
        if (spaceExists) {
          await adminClient.delete(inSpace(evaluatorPath(name))).catch(() => {
            // best-effort cleanup
          });
        }
        await spaces.delete(spaceId);
      });

      it('keeps evaluator definitions isolated by space', async () => {
        await adminClient
          .post(inSpace(EVALS_EVALUATORS_URL))
          .send({ name, description: 'Space evaluator', judge })
          .expect(200);
        spaceExists = true;

        await adminClient.get(inSpace(evaluatorPath(name))).expect(200);
        await adminClient.get(evaluatorPath(name)).expect(404);
      });

      it('allows the same evaluator name to exist independently in another space', async () => {
        await adminClient
          .post(EVALS_EVALUATORS_URL)
          .send({ name, description: 'Default evaluator', judge })
          .expect(200);
        defaultExists = true;

        const { body: defaultBody } = await adminClient.get(evaluatorPath(name)).expect(200);
        const { body: spaceBody } = await adminClient.get(inSpace(evaluatorPath(name))).expect(200);

        expect((defaultBody as GetEvaluatorResponse).evaluator.description).to.eql(
          'Default evaluator'
        );
        expect((spaceBody as GetEvaluatorResponse).evaluator.description).to.eql('Space evaluator');
      });
    });
  });
}
