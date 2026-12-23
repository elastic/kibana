/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JSONSchema7 } from 'json-schema';
import { parse } from 'yaml';
import {
  ALERTZERO_ACTION_CREATE_RULE_WORKFLOW,
  ALERTZERO_ACTION_CREATE_RULE_WORKFLOW_ID,
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_RULE_CREATION_WORKFLOW,
} from '..';
import { createWorkflowLiquidEngine } from '../../../../common/utils';
import { convertJsonSchemaToZod } from '../../../../spec/lib/build_fields_zod_validator';

interface YamlStep {
  name: string;
  type: string;
  if?: string;
  with?: Record<string, unknown>;
  'on-failure'?: { continue?: boolean };
}

interface YamlWorkflow {
  settings?: { timeout?: string };
  steps: YamlStep[];
  outputs?: Array<{ name: string }>;
  triggers?: Array<{
    inputs?: { properties?: Record<string, { type?: string; maxLength?: number }> };
  }>;
}

const worker = parse(ALERTZERO_RULE_CREATION_WORKFLOW.yaml) as YamlWorkflow;
const action = parse(ALERTZERO_ACTION_CREATE_RULE_WORKFLOW.yaml) as YamlWorkflow;

const stepByName = (name: string) => worker.steps.find((step) => step.name === name);
const inputsOf = (step: YamlStep | undefined) =>
  (step?.with?.inputs ?? {}) as Record<string, unknown>;
const hours = (timeout: unknown) => Number(String(timeout).replace(/h$/, ''));
const emit = stepByName('emit_result')?.with as Record<string, string>;
const flagOf = (step: string, key: string) =>
  String((stepByName(step)?.with as Record<string, string>)[key]);

const evaluate = (expression: string, context: Record<string, unknown>): unknown => {
  const trimmed = expression.trim();
  return createWorkflowLiquidEngine().evalValueSync(trimmed.slice(3, -2).trim(), context);
};

const draftContext = (structured: Record<string, unknown>) => ({
  steps: { draft_creation: { output: { structured_output: structured } } },
});

describe('Detection Rule Creation worker', () => {
  describe('proposal gate', () => {
    // The decision lives on the investigation as a proposal, and the gate workflow
    // runs the create action as the approver. The worker never gates or creates.
    it('has no approval gate and creates nothing itself', () => {
      const types = worker.steps.map(({ type }) => type);
      expect(types).not.toContain('waitForApproval');
      expect(types).not.toContain('waitForInput');
      expect(types).not.toContain('security.createRule');
    });

    it('returns the proposal id, so the review can report it', () => {
      expect(worker.outputs?.map(({ name }) => name)).toContain('proposal_id');
      expect(emit.proposal_id).toBe('{{ steps.propose_creation.output.proposalId }}');
    });

    it('proposes the drafted rule through the create action', () => {
      const proposal = stepByName('propose_creation');
      expect(proposal?.type).toBe('workflow.execute');
      expect(proposal?.with?.['workflow-id']).toBe(ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID);
      const inputs = inputsOf(proposal);
      expect(inputs.actionWorkflowId).toBe(ALERTZERO_ACTION_CREATE_RULE_WORKFLOW_ID);
      expect(inputs.actionInput).toBe('${{ steps.draft_creation.output.structured_output.rule }}');
      expect(inputs.autoApprove).toBe(false);
      // A failed or timed-out gate must not read as a decision.
      expect(proposal).not.toHaveProperty('on-failure');
    });

    // The action takes the drafted ES|QL request body whole and hands it to the API.
    it('hands the action an ES|QL body it passes through to the API', () => {
      const props = action.triggers?.[0]?.inputs?.properties as Record<
        string,
        {
          properties?: Record<string, Record<string, unknown>>;
          required?: string[];
          additionalProperties?: boolean;
        }
      >;
      expect(props.actionInput.properties?.type?.enum).toEqual(['esql']);
      expect(props.actionInput.properties?.language?.enum).toEqual(['esql']);
      // The engine requires a non-empty name and description, and an integer risk
      // score; the action mirrors that so a draft it would reject never reaches an
      // analyst. Nothing here is stricter than the engine itself.
      expect(props.actionInput.properties?.name?.minLength).toBe(1);
      expect(props.actionInput.properties?.description?.minLength).toBe(1);
      expect(props.actionInput.properties?.risk_score).toEqual(
        expect.objectContaining({ type: 'integer', minimum: 0, maximum: 100 })
      );
      expect(props.actionInput.additionalProperties).toBe(false);
      expect(props.actionInput.required).toEqual(
        expect.arrayContaining([
          'type',
          'language',
          'name',
          'description',
          'query',
          'severity',
          'risk_score',
        ])
      );
      const create = action.steps.find((step) => step.name === 'create_rule');
      expect(create?.type).toBe('security.createRule');
      const rule = create?.with?.rule as Record<string, unknown>;
      for (const field of Object.keys(props.actionInput.properties ?? {})) {
        expect(rule[field]).toBe(`\${{ inputs.actionInput.${field} }}`);
      }
    });

    // The approval closes the gap only if the rule runs, so the action creates
    // the rule enabled and the proposal tells the analyst that is what approving
    // does.
    it('creates the rule enabled and says so in the proposal', () => {
      const create = action.steps.find((step) => step.name === 'create_rule');
      expect((create?.with?.rule as Record<string, unknown>).enabled).toBe(true);
      expect(action.steps.map((step) => step.type)).not.toContain('security.enableRule');

      const comment = String(inputsOf(stepByName('propose_creation')).comment);
      expect(comment).toContain('creates and enables the rule');
      expect(comment).not.toContain('disabled');
    });

    // A draft is reviewable only with a query, a name, a description, an interval and an
    // attachment.
    // The create action requires a name and a description, so proposing a draft without
    // them would ask the analyst to approve a rule that can never be created.
    it('previews and attaches only a complete draft with an attachment', () => {
      const ready = flagOf('draft_ready', 'ok');
      const complete = {
        query: 'FROM x',
        name: 'Rare parent',
        description: 'Covers T1055',
        interval: '5m',
      };
      const attached = (rule: Partial<typeof complete>) =>
        draftContext({ attachment_id: 'a1', rule });
      const without = (field: keyof typeof complete) =>
        Object.fromEntries(Object.entries(complete).filter(([key]) => key !== field));

      expect(evaluate(ready, attached(complete))).toBe(true);

      // Empty is what the prompt returns for a gap it could not draft; absent is what a
      // model that dropped the field leaves behind. Neither is reviewable.
      expect(evaluate(ready, attached({ ...complete, query: '' }))).toBe(false);
      expect(evaluate(ready, attached({ ...complete, name: '' }))).toBe(false);
      expect(evaluate(ready, attached({ ...complete, description: '' }))).toBe(false);
      expect(evaluate(ready, attached(without('name')))).toBe(false);
      expect(evaluate(ready, attached(without('description')))).toBe(false);

      // An interval is date math only, so an empty one or a placeholder can never be
      // created.
      expect(evaluate(ready, attached({ ...complete, interval: '' }))).toBe(false);
      expect(evaluate(ready, attached(without('interval')))).toBe(false);
      expect(evaluate(ready, attached({ ...complete, interval: '<UNKNOWN>' }))).toBe(false);
      expect(evaluate(ready, attached({ ...complete, interval: 'unknown' }))).toBe(false);
      expect(evaluate(ready, attached({ ...complete, interval: 'Unknown' }))).toBe(false);

      expect(evaluate(ready, draftContext({ attachment_id: '', rule: complete }))).toBe(false);
      expect(evaluate(ready, draftContext({ rule: complete }))).toBe(false);

      for (const name of ['preview_creation', 'attach_draft', 'proposal_ready']) {
        expect(JSON.stringify(stepByName(name))).toContain('steps.draft_ready.output.ok == true');
      }
    });

    // The comment shows a few fields, but the action creates the whole body. A draft
    // the analyst cannot inspect on the investigation is not proposed.
    it.each([
      ['a ready draft that was attached', true, true, true],
      ['a ready draft that did not reach the investigation', true, false, false],
      ['a draft that was never ready', false, true, false],
    ])('decides whether to propose %s', (_scenario, ok, attached, expected) => {
      expect(stepByName('propose_creation')?.if).toBe(
        '${{ steps.proposal_ready.output.ok == true }}'
      );
      expect(
        evaluate(flagOf('proposal_ready', 'ok'), {
          steps: {
            draft_ready: { output: { ok } },
            attach_draft: attached ? { output: { attachment_id: 'rule-draft-run-1' } } : {},
          },
        })
      ).toBe(expected);
    });

    // The caller keeps one investigation per gap, so a re-review after an expired
    // proposal finds the earlier review's draft card there, and an analyst may have
    // removed it, which leaves an id that refuses every later write. Each review's
    // draft is its own card, named after the review's run, so neither case arises.
    it("gives each review's draft a card of its own, named after the run", () => {
      const attach = stepByName('attach_draft');

      expect(attach?.type).toBe('ai.attachment.add');
      expect(attach?.with?.id).toBe('rule-draft-{{ execution.id }}');
      expect(stepByName('resume_draft')).toBeUndefined();
      expect(stepByName('draft_attached')).toBeUndefined();
      expect(String(stepByName('proposal_ready')?.with?.ok)).not.toContain('(');
    });

    // NO_DATA comes back the same on every run. INVALID_OUTPUT, a tool error (no code)
    // or a missing code may not. The gap text is built by the workflow, so INCOHERENT and
    // NOT_SECURITY_RELEVANT are not expected; if the tool ever returns them, the gap is
    // retried.
    it.each([
      ['NO_DATA', true],
      ['INCOHERENT', false],
      ['NOT_SECURITY_RELEVANT', false],
      ['INVALID_OUTPUT', false],
      ['', false],
      [undefined, false],
    ])('treats rejection code %p as final: %p', (code, expected) => {
      expect(evaluate(flagOf('draft_ready', 'final'), draftContext({ rejection_code: code }))).toBe(
        expected
      );
    });

    it('asks the agent to copy the tool rejection code into a required field', () => {
      const draft = stepByName('draft_agent');
      const schema = draft?.with?.schema as JSONSchema7;
      expect(schema.required).toContain('rejection_code');
      expect((schema.properties?.rejection_code as JSONSchema7).enum).toEqual([
        '',
        'NO_DATA',
        'INCOHERENT',
        'NOT_SECURITY_RELEVANT',
        'INVALID_OUTPUT',
      ]);
      expect(draft?.with?.message).toContain('copy its rejectionCode exactly');
    });

    // The no-draft answer the prompt asks for has to satisfy the output schema, or
    // the agent step fails validation instead of handing draft_ready a draft to
    // reject. Empty strings in every field would not: several are enums, a number
    // or lists.
    it('asks for a no-draft answer the schema accepts and draft_ready rejects', () => {
      const schema = convertJsonSchemaToZod(stepByName('draft_agent')?.with?.schema as JSONSchema7);
      const noDraft = {
        attachment_id: '',
        reason: 'The data source does not exist.',
        rejection_code: 'NO_DATA',
        rule: {
          name: '',
          description: '',
          query: '',
          language: 'esql',
          type: 'esql',
          interval: '',
          from: '',
          to: '',
          severity: 'low',
          risk_score: 0,
          threat: [],
          tags: [],
        },
      };

      expect(schema.safeParse(noDraft).success).toBe(true);
      expect(evaluate(flagOf('draft_ready', 'ok'), draftContext(noDraft))).toBe(false);

      const allEmpty = {
        ...noDraft,
        rule: { ...noDraft.rule, language: '', type: '', severity: '', risk_score: '' },
      };
      expect(schema.safeParse(allEmpty).success).toBe(false);
    });

    // The preview runs as the worker's service account, which reads only the default
    // security index patterns. A draft over other indices previews as zero matches
    // with only a warning, which the preview reports as no_matching_indices; the
    // comment has to say so rather than present 0 as a result.
    it('reports a draft whose indices the preview could not see instead of 0 matches', async () => {
      const comment = String(inputsOf(stepByName('propose_creation')).comment);
      const render = (preview: Record<string, unknown>) =>
        createWorkflowLiquidEngine().parseAndRenderSync(comment, {
          inputs: { preview_invocation_count: 3 },
          steps: {
            draft_creation: { output: { structured_output: { rule: {} } } },
            preview_creation: { output: preview },
          },
        });

      const skipped = render({ succeeded: false, no_matching_indices: true, error_text: 'w' });
      expect(skipped).toContain('no index the Rule Coverage worker can read matches');
      expect(skipped).not.toContain('expected matches');
      expect(skipped).not.toContain('Backtest errors');

      const unreadable = render({ succeeded: false, unreadable_indices: 'custom-xdr-*' });
      expect(unreadable).toContain('cannot read these drafted rule indices: `custom-xdr-*`');
      expect(unreadable).not.toContain('expected matches');

      const counted = render({ succeeded: true, is_aborted: false, alert_count: 4 });
      expect(counted).toContain('4 expected matches over 3 simulated runs');

      const capped = render({
        succeeded: true,
        is_aborted: false,
        alert_count: 300,
        alert_limit_reached: true,
      });
      expect(capped).toContain('At least 300 expected matches over 3 simulated runs');
      expect(capped).toContain('maximum alerts per execution');
    });

    // A backtest that errored is inconclusive. The proposal says so and points to the
    // investigation, where the error is posted, unless that post failed.
    it('calls a backtest that errored inconclusive and points to the investigation', () => {
      const comment = String(inputsOf(stepByName('propose_creation')).comment);
      const render = (posted: Record<string, unknown>) =>
        createWorkflowLiquidEngine().parseAndRenderSync(comment, {
          steps: {
            draft_creation: { output: { structured_output: { rule: {} } } },
            preview_creation: { output: { succeeded: false, error_text: 'boom; ' } },
            post_backtest_error: posted,
          },
        });

      const errored = render({});
      expect(errored).toContain('Inconclusive: the backtest could not run');
      expect(errored).toContain('The error is in the investigation.');
      expect(errored).not.toContain('boom');
      expect(render({ error: { message: 'failed' } })).not.toContain('in the investigation');
    });

    // The error is posted to the investigation only when the proposal has no explanation
    // of its own for the failed backtest, in a block the error cannot close.
    it('posts the backtest error to the investigation, in a block it cannot close', () => {
      const post = stepByName('post_backtest_error');
      expect(post?.['on-failure']).toEqual({ continue: true });

      const posts = (preview: Record<string, unknown>) =>
        evaluate(String(post?.if), {
          steps: { draft_ready: { output: { ok: true } }, preview_creation: { output: preview } },
        });
      expect(posts({ error_text: 'boom; ' })).toBe(true);
      expect(posts({ error_text: 'boom; ', no_matching_indices: true })).toBe(false);
      expect(posts({ error_text: 'boom; ', unreadable_indices: 'custom-*' })).toBe(false);

      const message = createWorkflowLiquidEngine().parseAndRenderSync(String(post?.with?.message), {
        steps: {
          draft_creation: { output: { structured_output: { rule: {} } } },
          preview_creation: { output: { error_text: 'a; ~~~ b; ' } },
        },
      });
      expect(message).toContain('a; ~ ~ ~ b\n~~~');
    });

    // The draft carries no index list, so the sources the preview checks for `read`
    // come from the query's FROM clause, whatever its case, spacing or METADATA.
    it.each([
      [
        'FROM logs-acme.repro-*,custom-xdr-* METADATA _id | WHERE x',
        ['logs-acme.repro-*', 'custom-xdr-*'],
      ],
      ['from logs-*, remote1:logs-*\n| where from_port > 1', ['logs-*', 'remote1:logs-*']],
      ['FROM "logs-*", """custom-xdr-*""" METADATA _id', ['logs-*', 'custom-xdr-*']],
      ['FROM custom-xdr-*', ['custom-xdr-*']],
      ['', []],
    ])('hands the preview the indices of %j', (query, expected) => {
      const csv = createWorkflowLiquidEngine().parseAndRenderSync(
        flagOf('probe_indices', 'csv'),
        draftContext({ rule: { query } })
      );
      expect(
        evaluate(String(inputsOf(stepByName('preview_creation')).indices), {
          steps: { probe_indices: { output: { csv } } },
        })
      ).toEqual(expected);
    });

    // The preview informs the analyst; it does not gate the proposal.
    it('proposes the draft whatever the preview returned', () => {
      expect(stepByName('propose_creation')?.if).not.toContain('preview_creation');
      expect(String(inputsOf(stepByName('propose_creation')).comment)).toContain(
        'steps.preview_creation.output.alert_count'
      );
    });

    // The worker parks in WAITING_FOR_CHILD while the gate holds the decision, and the
    // engine's default 6h workflow timeout would cancel it under the analyst. What it
    // has to outlive is the deadline its own proposal gets, not the gate workflow's
    // `settings.timeout` — that is a sentinel meaning "never" (`52w`), so comparing
    // against it would only assert that this timeout is longer than a year.
    it('outlives the decision deadline its own proposal gets', () => {
      // This proposal passes no `expiresIn`, so it takes the gate's 72h default. A
      // caller that starts passing its own deadline has to be checked against the
      // ceiling here.
      const proposal = stepByName('propose_creation');
      expect(proposal?.with?.['workflow-id']).toBe(ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID);
      expect(inputsOf(proposal).expiresIn).toBeUndefined();

      expect(String(worker.settings?.timeout)).toMatch(/^\d+h$/);
      expect(hours(worker.settings?.timeout)).toBeGreaterThan(72);
    });
  });

  describe('drafting modes', () => {
    const runs = (mode: string | undefined) => (name: string) =>
      Boolean(
        evaluate(String(stepByName(name)?.if), {
          inputs: mode === undefined ? {} : { drafting_mode: mode },
        })
      );

    it.each([
      ['the agent by default', undefined, true],
      ['the agent', 'agent', true],
      ['the direct step', 'direct', false],
    ])('runs %s', (_name, mode, agent) => {
      expect(runs(mode)('draft_agent')).toBe(agent);
      expect(runs(mode)('draft_direct')).toBe(!agent);
    });

    it('hands the steps below the draft of whichever mode ran, in the agent shape', () => {
      const copy = stepByName('draft_creation')?.with as {
        structured_output: string;
        metadata: { usage: string };
      };
      const rule = { name: 'n', query: 'FROM x' };
      const direct = {
        steps: { draft_direct: { output: { rule, rejection_code: '', usage: { llmCalls: 3 } } } },
      };
      const agent = {
        steps: {
          draft_agent: {
            output: { structured_output: { rule }, metadata: { usage: { inputTokens: 9 } } },
          },
        },
      };

      expect(evaluate(copy.structured_output, direct)).toMatchObject({ rule });
      expect(evaluate(copy.metadata.usage, direct)).toEqual({ llmCalls: 3 });
      expect(evaluate(copy.structured_output, agent)).toEqual({ rule });
      expect(evaluate(copy.metadata.usage, agent)).toEqual({ inputTokens: 9 });
    });

    it('needs no attachment from the direct step', () => {
      const ready = flagOf('draft_ready', 'ok');
      const rule = { query: 'FROM x', name: 'n', description: 'd', interval: '5m' };

      expect(
        evaluate(ready, { ...draftContext({ rule }), inputs: { drafting_mode: 'direct' } })
      ).toBe(true);
      expect(
        evaluate(ready, { ...draftContext({ rule }), inputs: { drafting_mode: 'agent' } })
      ).toBe(false);
    });

    it("passes Hunt's data to the direct step as a hint, and nothing without it", () => {
      const context = String(stepByName('draft_direct')?.with?.context);
      const render = (inputs: Record<string, unknown>) =>
        createWorkflowLiquidEngine().parseAndRenderSync(context, { inputs });

      const hinted = render({
        data_sources: ['logs-okta.system-*', 'logs-o365.audit-*'],
        validated_esql: 'FROM logs-okta.system-* | LIMIT 10',
      });
      expect(hinted).toContain(
        'Data sources a threat hunt named for this gap: logs-okta.system-*, logs-o365.audit-*. Prefer them'
      );
      expect(hinted).toContain('FROM logs-okta.system-* | LIMIT 10');
      expect(render({}).trim()).toBe('');
      expect(render({ data_sources: [] }).trim()).toBe('');
    });
  });

  describe('investigation', () => {
    // The caller opened the investigation for the gap and owns its lifecycle; the
    // worker only records the draft on it.
    it('proposes on the investigation the caller passed and opens none of its own', () => {
      const inputs = worker.triggers?.[0]?.inputs as { required?: string[] };
      expect(inputs.required).toContain('investigation_id');
      expect(worker.steps.map(({ type }) => type)).not.toContain('ai.conversation.create');
      expect(worker.steps.map(({ type }) => type)).not.toContain('ai.conversation.metadata.patch');
      expect(inputsOf(stepByName('propose_creation')).conversationId).toBe(
        '{{ inputs.investigation_id }}'
      );
      expect(stepByName('attach_draft')?.with?.conversation_id).toBe(
        '{{ inputs.investigation_id }}'
      );
    });

    it('copies the draft onto the investigation and renders it inline', () => {
      const attach = stepByName('attach_draft');
      expect(attach?.type).toBe('ai.attachment.add');
      expect(attach?.with?.type).toBe('security.rule');
      expect(attach?.with?.render_inline).toBe(true);
      expect(JSON.stringify(attach?.with?.data)).toContain(
        'steps.draft_creation.output.structured_output.rule | json'
      );
      expect(attach?.['on-failure']?.continue).toBe(true);
    });
  });

  describe('outputs', () => {
    it('derives created and reviewed from the gate, so an expired gate reads as neither', () => {
      expect(emit.created).toContain("steps.propose_creation.output.status == 'succeeded'");
      expect(emit.reviewed).toContain("steps.propose_creation.output.decision == 'approved'");
      expect(emit.reviewed).toContain("steps.propose_creation.output.decision == 'dismissed'");
      expect(emit.decision).toBe('{{ steps.propose_creation.output.decision }}');
    });

    it('declares every output the coverage review reads', () => {
      expect(worker.outputs?.map(({ name }) => name)).toEqual(
        expect.arrayContaining([
          'created',
          'reviewed',
          'decision',
          'rule_name',
          'skip_reason',
          'no_rule',
          'proposed',
        ])
      );
    });

    // Only a rejection a retry would not change reports no_rule. A model mistake, a tool
    // error or a draft that could not be copied to the investigation can pass on the
    // next sweep.
    it.each([
      ['a draft the tool rejected for good', { ok: false, final: true }, true],
      ['an unusable draft a retry could fix', { ok: false, final: false }, false],
      ['a complete draft', { ok: true, final: false }, false],
    ])('reports no_rule for %s', (_scenario, ready, expected) => {
      const expression = emit.no_rule.trim().slice(3, -2).trim();
      expect(
        createWorkflowLiquidEngine().evalValueSync(expression, {
          steps: { draft_ready: { output: ready } },
        })
      ).toBe(expected);
    });

    // An expired proposal was proposed. A draft that never reached the gate was not, so
    // the caller can close its investigation and retry on the next sweep.
    it.each([
      ['a draft that reached the gate', true, true],
      ['a draft that never reached the gate', false, false],
    ])('reports proposed for %s', (_scenario, ok, expected) => {
      const expression = emit.proposed.trim().slice(3, -2).trim();
      expect(
        createWorkflowLiquidEngine().evalValueSync(expression, {
          steps: { proposal_ready: { output: { ok } } },
        })
      ).toBe(expected);
    });

    // The model's reason lives in the structured output, not only in its conversation,
    // so a gap that keeps coming back can be explained from the run alone.
    it.each([
      [
        'the model reason for a draft it could not build',
        { ok: false },
        { reason: 'No Kubernetes audit data stream exists.' },
        null,
        'No Kubernetes audit data stream exists.',
      ],
      [
        'a fallback for an incomplete draft without a reason',
        { ok: false },
        { reason: '' },
        null,
        'The draft is incomplete: it needs a query, a name, a description, an interval and an attachment.',
      ],
      [
        'the attachment error for a draft that could not be copied',
        { ok: true },
        { reason: '' },
        { attach_draft: { error: { message: 'boom' } } },
        'The draft could not be attached to the investigation: boom',
      ],
      [
        'nothing for a proposed draft',
        { ok: true },
        { reason: '' },
        { attach_draft: { output: { attachment_id: 'rule-draft-run-1' } } },
        '',
      ],
    ])('reports %s as skip_reason', (_scenario, ready, structured, writers, expected) => {
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(emit.skip_reason, {
        steps: {
          draft_ready: { output: ready },
          draft_creation: { output: { structured_output: structured } },
          ...writers,
        },
      });
      expect(rendered).toBe(expected);
    });
  });

  describe('inputs', () => {
    it('limits the length of every string input', () => {
      const props = worker.triggers?.[0]?.inputs?.properties;
      expect(Object.keys(props ?? {}).length).toBeGreaterThan(0);
      const uncapped = Object.entries(props ?? {})
        .filter(([, schema]) => schema.type === 'string' && !schema.maxLength)
        .map(([name]) => name);
      expect(uncapped).toEqual([]);
    });
  });
});
