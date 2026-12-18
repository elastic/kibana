/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import {
  ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW_ID,
  ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
} from '..';
import { createWorkflowLiquidEngine } from '../../../../common/utils';
import { buildFieldsZodValidator } from '../../../../spec/lib/build_fields_zod_validator';
import { normalizeFieldsToJsonSchema } from '../../../../spec/lib/field_conversion';
import { WorkflowSchema } from '../../../../spec/schema';

/**
 * Classifications the analysis may return. `failed` is deliberately absent: it is
 * an execution state, never a classification, and the review derives it from the
 * absence of a payload rather than reading it out of one.
 */
const CLASSIFICATIONS = ['false_positive', 'true_positive', 'inconclusive'] as const;

// Describes the raw `parse(yaml)` tree rather than the schema's output, for the
// reason `attack_discovery_workflows.test.ts` spells out: every nesting construct
// types its children as `BaseStepSchema`, which strips `with` and `on-failure`.
interface YamlStep {
  name: string;
  type: string;
  if?: string;
  with?: Record<string, unknown>;
  'on-failure'?: { continue?: boolean; retry?: Record<string, unknown> };
  'connector-id-by-feature'?: string | string[];
  'plugin-id'?: string;
  'aggregate-by'?: string;
  timeout?: string;
}

interface YamlWorkflow {
  steps: YamlStep[];
  tags?: string[];
  consts?: { supported_verdicts?: string[]; event_fields?: string[] };
  outputs?: {
    properties?: Record<string, { type?: string; maxLength?: number }>;
    required?: string[];
  };
  settings?: {
    timeout?: string;
    concurrency?: unknown;
    'on-failure'?: { retry?: { 'max-attempts'?: number } };
  };
  triggers?: Array<{
    type: string;
    inputs?: {
      properties?: Record<string, { type?: string; maxLength?: number }>;
      required?: string[];
      additionalProperties?: boolean;
    };
  }>;
}

const analysis = parse(ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW.yaml) as YamlWorkflow;
const review = parse(ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW.yaml) as YamlWorkflow;

const steps = analysis.steps;
const stepNames = steps.map((step) => step.name);
const stepIn = (name: string) => steps.find((step) => step.name === name);
const trigger = analysis.triggers?.[0];
const properties = trigger?.inputs?.properties ?? {};
const outputProperties = analysis.outputs?.properties ?? {};
const outputNames = Object.keys(outputProperties);

describe('Attack Discovery FP/TP analysis workflow', () => {
  it('registers under its expected id', () => {
    expect(ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW.id).toBe(
      ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW_ID
    );
  });

  // The review calls it via `workflow.execute`, which resolves nothing if the
  // definition was never installed.
  it('installs with the Attack Discovery chain so the review can execute it', () => {
    expect(ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS).toContain(
      ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW_ID
    );
  });

  // Managed install only runs lightweight validation, where `steps` is
  // `z.array(z.unknown())`, so an authoring error here would otherwise surface at
  // execution time rather than in CI.
  it('passes strict workflow schema validation', () => {
    const result = WorkflowSchema.safeParse(
      parse(ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW.yaml)
    );

    expect(result.success ? null : result.error.issues).toBeNull();
  });

  // Launched by the review, never on a schedule of its own.
  it('owns no trigger but the manual one', () => {
    expect((analysis.triggers ?? []).map(({ type }) => type)).toEqual(['manual']);
  });

  describe('the input contract', () => {
    // The whole input surface. Space comes from `workflow.spaceId`, this attempt's
    // identity from `execution.id`, and everything about the attack from the loaded
    // document — so no caller can hand this workflow a stale copy of any of them.
    it('takes exactly the attack and the Investigation', () => {
      expect(Object.keys(properties).sort()).toEqual(['attack_discovery_id', 'investigation_id']);
    });

    it('requires the attack and accepts a run with no Investigation', () => {
      expect(trigger?.inputs?.required).toEqual(['attack_discovery_id']);
    });

    it('rejects anything else the caller sends', () => {
      expect(trigger?.inputs?.additionalProperties).toBe(false);
    });

    // Unbounded string input is an unbounded-input exposure, and the review's own
    // inputs are all bounded for the same reason.
    it.each(['attack_discovery_id', 'investigation_id'] as const)('bounds %s', (name) => {
      expect(properties[name]?.maxLength).toBeGreaterThan(0);
    });

    // A value that passed validation at the review's trigger must not fail here.
    it('bounds the attack id to the same length the review takes', () => {
      expect(properties.attack_discovery_id?.maxLength).toBe(
        review.triggers?.[0]?.inputs?.properties?.attack_discovery_id?.maxLength
      );
    });
  });

  describe('the output contract', () => {
    // The analyst-facing payload, matching the `security.attack_discovery.verdict`
    // attachment the review writes it into.
    it.each(['verdict', 'summary_markdown', 'rationale_markdown'] as const)('emits %s', (name) => {
      expect(outputNames).toContain(name);
    });

    it('declares a type for every output', () => {
      expect(Object.values(outputProperties).filter(({ type }) => type == null)).toEqual([]);
    });

    // The two halves of the attachment. Declaring them `required` is what makes a
    // partial payload fail output validation instead of completing the run.
    it.each(['verdict', 'summary_markdown'] as const)('requires %s', (name) => {
      expect(analysis.outputs?.required).toContain(name);
    });

    // Optional by the attachment's own schema, and the analysis is allowed to have
    // no reasoning to record.
    it('leaves the rationale optional', () => {
      expect(analysis.outputs?.required).not.toContain('rationale_markdown');
    });

    // The caps the `security.attack_discovery.verdict` attachment enforces. They
    // are declarable only in this JSON Schema form: the legacy `- name:` array
    // conversion copies type, description and default and drops the rest, so a cap
    // written there would be silently ignored.
    it.each([
      ['summary_markdown', 8000],
      ['rationale_markdown', 50000],
    ] as const)('caps %s at the length the attachment accepts', (name, cap) => {
      expect(outputProperties[name]?.maxLength).toBe(cap);
    });

    // `failed` is an execution state, never a classification: a timeout, a
    // permission failure, an unavailable required source or a tool error fails the
    // run, and the REVIEW maps that absence onto the attachment's `failed` verdict.
    it('never emits failed as a classification', () => {
      expect(JSON.stringify(stepIn('emit_result')?.with)).not.toContain('failed');
    });

    // The prompt says "query failed", so the prompt text is the wrong place to
    // scan for the classification. The enum the model is allowed to return is.
    it('does not let the model return the review-derived failed state', () => {
      const schema = stepIn('analyze')?.with?.schema as {
        properties?: { verdict?: { enum?: string[] } };
      };

      expect(schema?.properties?.verdict?.enum).not.toContain('failed');
    });

    // The only terminal step, so the failure path cannot reach it: a failed run
    // never emits a payload at all, which is what keeps `failed` out of the enum.
    it('terminalizes as completed', () => {
      expect(stepIn('emit_result')?.type).toBe('workflow.output');
    });

    // `${{ }}`, not `{{ }}`: the rationale is optional and `{{ }}` stringifies an
    // absent value to `""`, which the attachment's renderer would show as an empty
    // `## Rationale` section.
    it('keeps an absent rationale absent rather than empty', () => {
      expect(stepIn('emit_result')?.with?.rationale_markdown).toBe(
        "${{ steps.keep_model_writeup.output.rows | where: 'keep', true | map: 'rationale_markdown' | first }}"
      );
    });

    // Read back off the loaded document, not echoed from input, so the caller can
    // confirm the payload describes the attack it asked about. `_id` IS
    // `kibana.alert.uuid` for a persisted discovery, so the two are the same value.
    it('echoes the attack id from the document it loaded', async () => {
      await expect(
        createWorkflowLiquidEngine().parseAndRender(
          String(stepIn('emit_result')?.with?.attack_discovery_id),
          {
            steps: {
              load_attack_discovery: { output: { hits: { hits: [{ _id: 'attack-hash-1' }] } } },
            },
          }
        )
      ).resolves.toBe('attack-hash-1');
    });

    it('does not echo the attack id back from its input', () => {
      expect(String(stepIn('emit_result')?.with?.attack_discovery_id)).not.toContain('inputs.');
    });

    // Distinct attempts are distinguishable by their execution id alone, so no
    // attempt counter has to be carried.
    it('records which attempt produced the payload', () => {
      expect(stepIn('emit_result')?.with?.analysis_execution_id).toBe('{{ execution.id }}');
    });
  });

  // `workflow.output` validates the emitted values against the declared outputs
  // and FAILS the run when they do not match, so these run the declaration
  // through the engine's own validator rather than asserting on the YAML. What
  // this protects is the review: it cannot tell a partial payload from a complete
  // one, so it would pair a real verdict with the "analysis failed" summary it
  // substitutes for the missing half.
  describe('runtime validation of the emitted payload', () => {
    const validate = (payload: Record<string, unknown>) =>
      buildFieldsZodValidator(normalizeFieldsToJsonSchema(analysis.outputs)).safeParse(payload)
        .success;

    const complete = {
      verdict: 'inconclusive',
      summary_markdown: 'A summary',
      rationale_markdown: 'Some reasoning',
    };

    it('accepts a complete payload', () => {
      expect(validate(complete)).toBe(true);
    });

    it.each(['verdict', 'summary_markdown'] as const)('rejects a payload missing %s', (name) => {
      const { [name]: _omitted, ...partial } = complete;

      expect(validate(partial)).toBe(false);
    });

    // `emit_result` reads the rationale with `${{ }}`, which resolves an absent
    // value to `undefined` rather than `""`, so this is the shape a real run with
    // no rationale emits.
    it('accepts a payload with no rationale', () => {
      expect(validate({ ...complete, rationale_markdown: undefined })).toBe(true);
    });

    // An oversized value would otherwise complete the child and then fail
    // `attach_verdict`, which continues on failure — leaving `apply_verdict` to
    // close or escalate the attack with none of the evidence that justified it.
    it.each([
      ['summary_markdown', 8000],
      ['rationale_markdown', 50000],
    ] as const)('rejects a %s longer than the attachment accepts', (name, cap) => {
      expect(validate({ ...complete, [name]: 'x'.repeat(cap + 1) })).toBe(false);
    });

    it.each([
      ['summary_markdown', 8000],
      ['rationale_markdown', 50000],
    ] as const)('accepts a %s exactly at the cap', (name, cap) => {
      expect(validate({ ...complete, [name]: 'x'.repeat(cap) })).toBe(true);
    });
  });

  // The contract boundary that outlives the placeholder: it checks what `analyze`
  // produced, so whatever #19282 puts in its place is held to the same payload.
  describe('the payload guard', () => {
    const guard = stepIn('require_supported_verdict');

    // Evaluates the real expressions in order, exactly as the engine does: the
    // `data.set` computes validity, then the guard's `if` decides the branch.
    const guards = (verdict: unknown, summaryMarkdown: unknown): unknown => {
      const liquid = createWorkflowLiquidEngine();
      const evaluate = (expression: unknown, context: Record<string, unknown>): unknown =>
        liquid.evalValueSync(
          String(expression)
            .replace(/^\$\{\{/, '')
            .replace(/\}\}$/, '')
            .trim(),
          context
        );

      const payloadValid = evaluate(stepIn('check_payload')?.with?.payload_valid, {
        consts: analysis.consts,
        steps: {
          analyze: {
            output: { content: { verdict, summary_markdown: summaryMarkdown } },
          },
        },
      });

      return evaluate(guard?.if, {
        steps: { check_payload: { output: { payload_valid: payloadValid } } },
      });
    };

    // Failing rather than emitting: an unsupported verdict would otherwise reach
    // the review's switch, whose default arm does nothing at all.
    it('fails the run rather than emitting a payload it cannot stand behind', () => {
      expect(guard?.type).toBe('workflow.fail');
    });

    it.each(CLASSIFICATIONS)('stays out of the way for %s', (verdict) => {
      expect(guards(verdict, 'A summary')).toBe(false);
    });

    // The enum the declared output cannot carry, because the editor type-checks
    // `workflow.output` `with:` source text against it.
    it('fires on failed, which is an execution state rather than a classification', () => {
      expect(guards('failed', 'A summary')).toBe(true);
    });

    it('fires on a verdict outside the supported set', () => {
      expect(guards('false-positive', 'A summary')).toBe(true);
    });

    // `{{ }}` stringifies an absent value to `""`, which `required` accepts, so
    // the declared output alone would let this through.
    it('fires on an empty verdict', () => {
      expect(guards('', 'A summary')).toBe(true);
    });

    it('fires on an empty summary', () => {
      expect(guards('inconclusive', '')).toBe(true);
    });

    it('fires when the analysis produced nothing at all', () => {
      expect(guards(undefined, undefined)).toBe(true);
    });

    it('runs before the payload is emitted', () => {
      expect(stepNames.indexOf('require_supported_verdict')).toBeLessThan(
        stepNames.indexOf('emit_result')
      );
    });

    it('enforces exactly the classifications the analysis may return', () => {
      expect(analysis.consts?.supported_verdicts).toEqual([...CLASSIFICATIONS]);
    });

    // Emitting it would let an analysis claim an execution state as a
    // classification and be believed.
    it('does not let the analysis return the review-derived failed state', () => {
      expect(analysis.consts?.supported_verdicts).not.toContain('failed');
    });
  });

  describe('the authoritative loads', () => {
    const loadAttack = stepIn('load_attack_discovery');

    // Every attempt reads the document fresh, so a retry cannot analyse a copy that
    // went stale between attempts.
    it('loads the Attack Discovery rather than receiving it', () => {
      expect(loadAttack?.type).toBe('elasticsearch.search');
    });

    it('reads it from the space-scoped ad-hoc discovery index', () => {
      expect(loadAttack?.with?.index).toBe(
        '.adhoc.alerts-security.attack.discovery.alerts-{{ workflow.spaceId }}'
      );
    });

    // A missing privilege must fail the search. `ignore_unavailable` would turn
    // that 403 into zero hits and `require_attack_discovery` would report not-found.
    it('fails the run when the discovery search is not authorized', () => {
      expect(loadAttack?.with?.ignore_unavailable).toBeUndefined();
    });

    // The persisted document is indexed UNDER `kibana.alert.uuid`, so `_id` is the
    // same value and needs no mapping to be queryable.
    it('reads it by the id it was given', () => {
      expect(loadAttack?.with?.query).toEqual({
        ids: { values: ['{{ inputs.attack_discovery_id }}'] },
      });
    });

    it('loads the Investigation rather than trusting that it exists', () => {
      expect(stepIn('load_investigation')?.type).toBe('ai.conversation.metadata.read');
    });

    // A test can start from the attack alone. The review still passes the id when
    // it opened a conversation, and that read stays a required source.
    it.each([
      ['reads the Investigation when the caller names one', 'inv-1', true],
      ['skips the Investigation when the caller names none', undefined, false],
      ['skips the Investigation when the caller names a blank one', '', false],
    ] as const)('%s', (_label, investigationId, reads) => {
      const condition = String(stepIn('load_investigation')?.if)
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();

      expect(
        createWorkflowLiquidEngine().evalValueSync(condition, {
          inputs: { investigation_id: investigationId },
        })
      ).toBe(reads);
    });

    // A metadata READ of the Investigation, and a model call that uses no
    // conversation. Posting to the Investigation, or running `ai.agent` against it,
    // wakes the Investigation agent.
    it('does not post to the Investigation', () => {
      expect(
        steps
          .filter((step) => step.type.startsWith('ai.') && step.name !== 'load_investigation')
          .map((step) => step.name)
      ).toEqual(['analyze']);
    });

    // A required source, so a failure fails the run. Guessing a classification from
    // an attack nobody could read is what the failure contract forbids.
    it.each(['load_attack_discovery', 'load_investigation'] as const)(
      'fails the run when %s fails',
      (name) => {
        expect(stepIn(name)?.['on-failure']).toBeUndefined();
      }
    );

    it('loads both before analysing', () => {
      expect(
        Math.max(
          stepNames.indexOf('load_attack_discovery'),
          stepNames.indexOf('load_investigation')
        )
      ).toBeLessThan(stepNames.indexOf('analyze'));
    });
  });

  // A search that returns nothing SUCCEEDS, so the search step cannot catch this on
  // its own: an id naming no document is an unavailable required source dressed up
  // as an empty result.
  describe('the missing-attack guard', () => {
    const guard = stepIn('require_attack_discovery');

    // Evaluates the condition exactly as the engine will, so each assertion reads
    // the branch a real execution takes rather than the template source.
    const guards = (hitCount: number): unknown =>
      createWorkflowLiquidEngine().evalValueSync(
        String(guard?.if)
          .replace(/^\$\{\{/, '')
          .replace(/\}\}$/, '')
          .trim(),
        { steps: { load_attack_discovery: { output: { hits: { total: { value: hitCount } } } } } }
      );

    it('fails the run rather than analysing nothing', () => {
      expect(guard?.type).toBe('workflow.fail');
    });

    it('triggers on an empty result', () => {
      expect(guards(0)).toBe(true);
    });

    it('stays out of the way when the attack was found', () => {
      expect(guards(1)).toBe(false);
    });

    it('runs before anything reads the document', () => {
      expect(stepNames.indexOf('require_attack_discovery')).toBeLessThan(
        stepNames.indexOf('analyze')
      );
    });
  });

  describe('the failure contract', () => {
    // The built-in retries #19214 expects to have run before the review records a
    // failure. They live here rather than at the review's call site so a transient
    // failure is retried without the review knowing this workflow's internals.
    it('retries before giving up', () => {
      expect(analysis.settings?.['on-failure']?.retry?.['max-attempts']).toBeGreaterThan(1);
    });

    it('bounds how long an analysis may run', () => {
      expect(analysis.settings?.timeout).toBe('10m');
    });

    // A dropped run hands its synchronous caller an empty output, which the review
    // cannot tell apart from an exhausted-retry failure and would record as
    // `failed`. The review's own per-attack `drop max 1` already serializes this.
    it('leaves serialization to the review rather than dropping runs', () => {
      expect(analysis.settings?.concurrency).toBeUndefined();
    });
  });

  describe('the analysis body', () => {
    const analyze = stepIn('analyze');

    it('is not a console stub', () => {
      expect(steps.filter((step) => step.type === 'console')).toEqual([]);
    });

    it('gathers the cited alerts before the model runs', () => {
      expect(stepNames.indexOf('require_cited_alerts')).toBeLessThan(stepNames.indexOf('analyze'));
    });

    it('fails the run when a cited alert is missing', () => {
      expect(stepIn('require_cited_alerts')?.type).toBe('workflow.fail');
    });

    // A missing privilege must fail the search. `ignore_unavailable` would turn
    // that 403 into zero hits and `require_cited_alerts` would report missing alerts.
    it('fails the run when the alerts search is not authorized', () => {
      expect(stepIn('load_alerts')?.with?.ignore_unavailable).toBeUndefined();
    });

    it.each([
      'load_attack_discovery',
      'load_alerts',
      'load_entities',
      'load_events_by_host_id',
      'load_events_by_host_name',
    ] as const)('projects %s so the template payload stays inside the gateway cap', (name) => {
      const source = stepIn(name)?.with?._source;

      // The event searches read one shared list from `consts.event_fields`.
      expect(
        source === '${{ consts.event_fields }}' ? analysis.consts?.event_fields : source
      ).toEqual(expect.any(Array));
    });

    it('returns the entity fields the entity_role check reads', () => {
      expect(stepIn('load_entities')?.with?._source).toEqual(
        expect.arrayContaining([
          'entity.sub_type',
          'entity.name',
          'asset.environment',
          'asset.name',
          'asset.model',
          'asset.owner',
          'asset.vendor',
        ])
      );
    });

    it('keeps the alert fields the workflow expressions read', () => {
      expect(stepIn('load_alerts')?.with?._source).toEqual(
        expect.arrayContaining(['host.id', 'user.name', 'kibana.alert.original_time'])
      );
      expect(stepIn('load_attack_discovery')?.with?._source).toEqual(
        expect.arrayContaining(['@timestamp', 'kibana.alert.attack_discovery.alert_ids'])
      );
    });

    it.each(['load_entities', 'load_events_by_host_id', 'load_events_by_host_name'] as const)(
      'continues when optional source %s fails',
      (name) => {
        expect(stepIn(name)?.['on-failure']?.continue).toBe(true);
      }
    );

    // The evidence is gathered before this step, so it needs no tools. An `ai.agent`
    // with none still makes a research call and then a structured-answer call over
    // the same context; `ai.prompt` makes one.
    it('analyses with a single structured model call', () => {
      expect(analyze?.type).toBe('ai.prompt');
      expect(analyze?.with?.schema).toEqual(expect.objectContaining({ type: 'object' }));
    });

    it('does not point the model at the Investigation', () => {
      expect(JSON.stringify(analyze?.with)).not.toContain('investigation_id');
    });

    it('attributes its tokens to the FP/TP analysis under the AlertZero parent', () => {
      expect(analyze?.['plugin-id']).toBe('alertzero_fp_tp_analysis');
      expect(analyze?.['aggregate-by']).toBe('alertzero_parent');
    });

    it('sends the pinned EIS template when the connector requires one', () => {
      expect(analyze?.with?.template_id).toBe('.attack-discovery-fp-tp');
      expect(analyze?.with?.template_version).toBe(1);
    });

    it('reads the structured reply from the prompt output', () => {
      const reads = JSON.stringify(steps.slice(stepNames.indexOf('analyze') + 1));

      expect(reads).toContain('steps.analyze.output.content.');
      expect(reads).not.toContain('structured_output');
    });

    it('prefers a saved template-row model, then the AlertZero frontier feature', () => {
      expect(analyze?.['connector-id-by-feature']).toEqual([
        'alertzero_template_models',
        'alertzero_frontier',
      ]);
    });

    it('finishes the model call inside the workflow timeout', () => {
      expect(analyze?.timeout).toBe('8m');
    });

    // The eval suite's verdict_rules.test.ts locks this block to FP_TP_VERDICT_RULES.
    it('keeps the managed verdict rules', () => {
      const message = String(analyze?.with?.prompt);
      const [, rules = ''] =
        /Choose the verdict by the first rule that matches:\n([\s\S]*?)\n\s*\n/.exec(message) ?? [];

      expect(rules.replace(/\s+/g, ' ').trim()).toBe(
        `
        1. inconclusive — world checks both support and contradict; or you cannot cite
           an id from the hits below.
        2. false_positive — at least one world check contradicts, none supports, and
           both the entity store and the raw events have hits. Missing evidence cannot
           clear an alert: if either source is empty or its query failed, the verdict
           is inconclusive.
        3. true_positive — process_parent or network_destination supports and no world
           check contradicts. An empty or failed entity store does not block this.
           entity_role and alert_linkage corroborate but are never enough on their own.
        4. inconclusive — anything else: every world check is skipped or neutral, or
           only entity_role or alert_linkage supports.
        `
          .replace(/\s+/g, ' ')
          .trim()
      );
    });

    describe('the writing instructions', () => {
      const message = (): string => String(analyze?.with?.prompt).replace(/\s+/g, ' ');

      it('limits the summary to three sentences with no heading', () => {
        expect(message()).toContain('at most three sentences, no heading');
      });

      it('has the summary say which findings backed the attack, which found nothing, and why', () => {
        expect(message()).toContain(
          'which findings backed the attack, which could not be checked or found nothing, and why that adds up to the verdict'
        );
      });

      it('asks an inconclusive summary for one line on what would settle it', () => {
        expect(message()).toContain('what would settle it');
        expect(message()).toContain('A forensic run on HOST-1 would settle it.');
      });

      it('puts the findings that decided the verdict first in the rationale', () => {
        expect(message()).toContain('the findings that decided the verdict first');
      });

      it('keeps check names, result words, and full ids out of the text analysts read', () => {
        expect(message()).toContain(
          'Use plain words in summary_markdown and rationale_markdown. Do not use check names'
        );
        expect(message()).toContain('full ids');
      });

      it('does not repeat a banned word when describing what was not checked', () => {
        expect(message()).not.toContain('which were skipped or found nothing');
      });

      it('names the empty sources in plain words', () => {
        expect(message()).toContain(
          '"host and user records" for the entity store, "endpoint events" for the raw events'
        );
      });

      it('no longer asks the summary to quote the id it rests on', () => {
        expect(message()).not.toContain('the id it rests on');
      });
    });

    it('asks for the answer through the structured-response tool, the only tool it has', () => {
      expect(String(analyze?.with?.prompt).replace(/\s+/g, ' ')).toContain(
        'You have no search or lookup tools; use only the evidence below, and answer by calling the structured-response tool.'
      );
    });

    it('tells the model a truncated entity or event list cannot clear the attack', () => {
      expect(String(analyze?.with?.prompt)).toContain(
        'A truncated entity or raw-event list is missing evidence and cannot clear an attack.'
      );
    });

    it('judges every network destination instead of one callout', () => {
      expect(String(analyze?.with?.prompt)).toContain(
        'One known-good callout does not cancel the rest.'
      );
    });

    it('does not treat a management role as a contradiction by itself', () => {
      expect(String(analyze?.with?.prompt)).toContain(
        'A management server, MDM, jump box, or service account is neutral, not contradicts'
      );
    });

    it('weighs the process parent with the cited alert severity', () => {
      expect(String(analyze?.with?.prompt)).toContain(
        'A risk score or severity on a cited alert weighs how strong that parent is.'
      );
    });

    describe('the process_parent check', () => {
      const processParentCheck = (): string => {
        const message = String(analyze?.with?.prompt);
        const [, check = ''] =
          /\n\s*(3\. process_parent[\s\S]*?)(?=\n\s*4\. network_destination)/.exec(message) ?? [];
        return check.replace(/\s+/g, ' ').trim();
      };

      it('says the parent name is caller-controlled, by masquerading or PID spoofing', () => {
        expect(processParentCheck()).toContain(
          'process.parent.name is caller-controlled: a renamed or copied binary can carry any name (masquerading, T1036.005), and parent PID spoofing (T1134.004) can make a genuine process the recorded parent.'
        );
      });

      it('treats a management-style parent as neutral when the real parent pid is set', () => {
        expect(processParentCheck()).toContain(
          'process.parent.Ext.real.pid is set only when the process that created the child differs from the recorded parent, so a management-style parent is neutral whenever it is set.'
        );
      });

      it('contradicts only when the parent is shown to be genuine', () => {
        expect(processParentCheck()).toContain(
          'contradicts only when the same event also shows the parent is genuine: its executable is at the vendor install path and its code signature is trusted.'
        );
      });

      it('treats a name without that evidence as neutral', () => {
        expect(processParentCheck()).toContain(
          'A management-looking name alone, with no executable, an unexpected path, or an unsigned or untrusted signature, is neutral.'
        );
      });

      it('treats a management-style parent the attack or the events call spoofed as neutral', () => {
        expect(processParentCheck()).toContain(
          'A management-style parent that the Attack Discovery or an event calls spoofed or masquerading is neutral.'
        );
      });

      it('keeps an office program or browser as support whatever the attack says', () => {
        expect(processParentCheck()).toContain(
          'An office program or browser supports, whatever the Attack Discovery says about it.'
        );
      });
    });

    it('accepts a path of pivots as alert linkage', () => {
      expect(String(analyze?.with?.prompt)).toContain(
        'Report the strongest pivot; it does not decide the verdict.'
      );
    });

    it('allows agent.id and source.ip on the alert-link claim', () => {
      const schema = analyze?.with?.schema as {
        properties: {
          claims: {
            properties: { alert_link: { properties: { field: { enum: string[] } } } };
          };
        };
      };

      expect((analyze?.with?.schema as { required: string[] }).required).not.toContain('claims');

      expect(schema.properties.claims.properties.alert_link.properties.field.enum).toEqual([
        'user.name',
        'user.id',
        'host.id',
        'host.name',
        'process.entity_id',
        'process.pid',
        'agent.id',
        'source.ip',
      ]);
    });
  });

  describe('the raw-event window', () => {
    const render = (field: 'events_from' | 'events_to', context: Record<string, unknown>): string =>
      createWorkflowLiquidEngine().parseAndRenderSync(
        String(stepIn('count_alerts')?.with?.[field]),
        context
      );

    const alertsContext = (
      earliest: string | undefined,
      latest: string | undefined,
      discoveryAt: string
    ) => ({
      steps: {
        load_alerts: {
          output: {
            aggregations: {
              earliest_original_time: { value_as_string: earliest },
              latest_original_time: { value_as_string: latest },
            },
          },
        },
        load_attack_discovery: {
          output: { hits: { hits: [{ _source: { '@timestamp': discoveryAt } }] } },
        },
      },
    });

    it('returns the earliest cited alert original time as the window start', () => {
      expect(
        render(
          'events_from',
          alertsContext(
            '2026-10-14T03:22:00.000Z',
            '2026-10-14T17:42:00.000Z',
            '2026-10-14T21:00:02.000Z'
          )
        )
      ).toBe('2026-10-14T03:22:00.000Z');
    });

    it('returns the latest cited alert original time as the window end', () => {
      expect(
        render(
          'events_to',
          alertsContext(
            '2026-10-14T03:22:00.000Z',
            '2026-10-14T17:42:00.000Z',
            '2026-10-14T21:00:02.000Z'
          )
        )
      ).toBe('2026-10-14T17:42:00.000Z');
    });

    it('returns the discovery timestamp when the alerts have no original time', () => {
      expect(
        render('events_from', alertsContext(undefined, undefined, '2026-10-14T21:00:02.000Z'))
      ).toBe('2026-10-14T21:00:02.000Z');
    });

    it('searches endpoint events on the clusters named by the space data view', () => {
      expect(stepIn('resolve_endpoint_event_index')?.type).toBe(
        'alertzero.resolveRemoteIndexTargets'
      );
      expect(stepIn('resolve_endpoint_event_index')?.with?.patterns).toEqual([
        '{{ consts.endpoint_events_index }}',
      ]);
      expect(stepIn('resolve_endpoint_event_index')?.['on-failure']?.continue).toBe(true);
      for (const name of ['load_events_by_host_id', 'load_events_by_host_name'] as const) {
        expect(stepIn(name)?.with?.index).toBe(
          '${{ steps.resolve_endpoint_event_index.output.index | default: consts.endpoint_events_index }}'
        );
        expect(stepIn(name)?.with?.ignore_unavailable).toBe(true);
        expect(stepIn(name)?.with?.allow_partial_search_results).toBe(true);
      }
    });

    it('retries the local endpoint pattern when a remote search fails', () => {
      expect(stepIn('load_events_by_host_id_local')?.if).toBe(
        '${{ steps.load_events_by_host_id.error != null }}'
      );
      expect(stepIn('load_events_by_host_name_local')?.if).toBe(
        '${{ steps.load_events_by_host_name.error != null }}'
      );
      expect(stepIn('load_events_by_host_id_local')?.with?.index).toBe(
        '{{ consts.endpoint_events_index }}'
      );
      expect(stepIn('load_events_by_host_name_local')?.['on-failure']?.continue).toBe(true);
    });

    it('searches host.id when the cited alerts have one', () => {
      expect(stepIn('load_events_by_host_id')?.if).toBe(
        '${{ (steps.count_alerts.output.host_ids | size) > 0 }}'
      );
    });

    it('searches host.name only when the cited alerts have no host.id', () => {
      expect(stepIn('load_events_by_host_name')?.if).toBe(
        '${{ (steps.count_alerts.output.host_ids | size) == 0 }}'
      );
    });

    it('applies the alert window as date math on the host.id search', () => {
      expect(JSON.stringify(stepIn('load_events_by_host_id')?.with?.query)).toContain(
        '{{ steps.count_alerts.output.events_from }}||-2h'
      );
    });

    it('applies the alert window as date math on the host.name search', () => {
      expect(JSON.stringify(stepIn('load_events_by_host_name')?.with?.query)).toContain(
        '{{ steps.count_alerts.output.events_to }}||+2h'
      );
    });

    it('tells the model the window follows the cited alerts', () => {
      expect(String(stepIn('analyze')?.with?.prompt)).toContain(
        'Raw events from 2 hours before the earliest cited alert to 2 hours after the latest'
      );
    });

    const hitsExpression = String(stepIn('load_events')?.with?.hits)
      .replace(/^\$\{\{/, '')
      .replace(/\}\}$/, '')
      .trim();

    it('returns the host.id hits when that search ran', () => {
      expect(
        createWorkflowLiquidEngine().evalValueSync(hitsExpression, {
          steps: {
            load_events_by_host_id: { output: { hits: { total: { value: 3 }, hits: [] } } },
            load_events_by_host_name: { output: { hits: { total: { value: 9 }, hits: [] } } },
          },
        })
      ).toEqual({ total: { value: 3 }, hits: [] });
    });

    it('returns the local host.id hits when the remote search failed', () => {
      expect(
        createWorkflowLiquidEngine().evalValueSync(hitsExpression, {
          steps: {
            load_events_by_host_id_local: { output: { hits: { total: { value: 4 }, hits: [] } } },
            load_events_by_host_name: { output: { hits: { total: { value: 9 }, hits: [] } } },
          },
        })
      ).toEqual({ total: { value: 4 }, hits: [] });
    });

    it('returns the host.name hits when the host.id search was skipped', () => {
      expect(
        createWorkflowLiquidEngine().evalValueSync(hitsExpression, {
          steps: {
            load_events_by_host_name: { output: { hits: { total: { value: 2 }, hits: [] } } },
          },
        })
      ).toEqual({ total: { value: 2 }, hits: [] });
    });

    const eventsFailedExpression = String(stepIn('source_status')?.with?.events_failed)
      .replace(/^\$\{\{/, '')
      .replace(/\}\}$/, '')
      .trim();
    const searchFailed = { message: 'search failed' };

    const eventsFailed = (stepOutputs: Record<string, unknown>): unknown =>
      createWorkflowLiquidEngine().evalValueSync(eventsFailedExpression, { steps: stepOutputs });

    it('is false when the local retry succeeds', () => {
      expect(
        eventsFailed({
          load_events_by_host_id: { error: searchFailed },
          load_events_by_host_id_local: { output: { hits: { total: { value: 1 } } } },
        })
      ).toBe(false);
    });

    it('is true when the primary search and the local retry both fail', () => {
      expect(
        eventsFailed({
          load_events_by_host_id: { error: searchFailed },
          load_events_by_host_id_local: { error: searchFailed },
        })
      ).toBe(true);
    });

    it('is false when the host searches were skipped', () => {
      expect(eventsFailed({})).toBe(false);
    });

    describe('events_degraded', () => {
      const eventsDegradedExpression = String(stepIn('source_status')?.with?.events_degraded)
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();
      const eventsDegraded = (stepOutputs: Record<string, unknown>): unknown =>
        createWorkflowLiquidEngine().evalValueSync(eventsDegradedExpression, {
          steps: stepOutputs,
        });
      const clusters = (counts: { skipped?: number; partial?: number; failed?: number }) => ({
        total: 2,
        successful: 1,
        skipped: 0,
        partial: 0,
        failed: 0,
        ...counts,
      });
      const returned = (counts?: { skipped?: number; partial?: number; failed?: number }) => ({
        output: {
          hits: { total: { value: 1 } },
          ...(counts ? { _clusters: clusters(counts) } : {}),
        },
      });

      it('is false when no host search ran', () => {
        expect(eventsDegraded({})).toBe(false);
      });

      it('is false for a local-only search with no cluster summary', () => {
        expect(eventsDegraded({ load_events_by_host_id: returned() })).toBe(false);
      });

      it('is false when every cluster answered', () => {
        expect(eventsDegraded({ load_events_by_host_id: returned({}) })).toBe(false);
      });

      it.each(['skipped', 'partial', 'failed'] as const)(
        'is true when a remote was %s in the host.id search',
        (state) => {
          expect(eventsDegraded({ load_events_by_host_id: returned({ [state]: 1 }) })).toBe(true);
        }
      );

      const eventSearches = [
        'load_events_by_host_id',
        'load_events_by_host_id_local',
        'load_events_by_host_name',
        'load_events_by_host_name_local',
      ] as const;

      it.each(eventSearches)('is true when the %s search returned with failed shards', (search) => {
        expect(
          eventsDegraded({
            ...resolved([]),
            [search]: { output: { hits: { total: { value: 1 } }, _shards: { failed: 1 } } },
          })
        ).toBe(true);
      });

      it.each(eventSearches)('is true when the %s search timed out', (search) => {
        expect(
          eventsDegraded({
            ...resolved([]),
            [search]: { output: { hits: { total: { value: 1 } }, timed_out: true } },
          })
        ).toBe(true);
      });

      it('is false when every shard answered and no search timed out', () => {
        expect(
          eventsDegraded({
            ...resolved([]),
            load_events_by_host_id: {
              output: { hits: { total: { value: 1 } }, timed_out: false, _shards: { failed: 0 } },
            },
          })
        ).toBe(false);
      });

      it('is true when a remote was skipped in the host.name search', () => {
        expect(eventsDegraded({ load_events_by_host_name: returned({ skipped: 1 }) })).toBe(true);
      });

      const resolved = (clusterAliases: string[], incomplete = false) => ({
        resolve_endpoint_event_index: {
          output: { index: 'logs-endpoint.events.*', clusters: clusterAliases, incomplete },
        },
      });

      it('is true when the local retry answered a failed search that included a remote, while events_failed stays false', () => {
        const outputs = {
          ...resolved(['remote_a']),
          load_events_by_host_id: { error: searchFailed },
          load_events_by_host_id_local: returned(),
        };

        expect(eventsDegraded(outputs)).toBe(true);
        expect(eventsFailed(outputs)).toBe(false);
      });

      it.each(['load_events_by_host_id', 'load_events_by_host_name'] as const)(
        'is false when a local-only %s search failed and its retry answered',
        (search) => {
          expect(
            eventsDegraded({
              ...resolved([]),
              [search]: { error: searchFailed },
              [`${search}_local`]: returned(),
            })
          ).toBe(false);
        }
      );

      it('is true when a local-only search and its retry both fail', () => {
        expect(
          eventsDegraded({
            ...resolved([]),
            load_events_by_host_id: { error: searchFailed },
            load_events_by_host_id_local: { error: searchFailed },
          })
        ).toBe(true);
      });

      it('is true when the resolver could not use the data view in full', () => {
        expect(eventsDegraded({ ...resolved([], true), load_events_by_host_id: returned() })).toBe(
          true
        );
      });

      it('is true when the resolver step failed', () => {
        expect(
          eventsDegraded({
            resolve_endpoint_event_index: { error: searchFailed },
            load_events_by_host_id: returned(),
          })
        ).toBe(true);
      });

      it('is false for a complete local-only read', () => {
        expect(eventsDegraded({ ...resolved([]), load_events_by_host_id: returned() })).toBe(false);
      });

      it('is true when the combined search and the local retry both fail', () => {
        expect(
          eventsDegraded({
            load_events_by_host_name: { error: searchFailed },
            load_events_by_host_name_local: { error: searchFailed },
          })
        ).toBe(true);
      });
    });

    it('returns the parent path and signature the process_parent check needs', () => {
      expect(analysis.consts?.event_fields).toEqual(
        expect.arrayContaining([
          'process.parent.name',
          'process.parent.executable',
          'process.parent.code_signature.status',
          'process.parent.code_signature.subject_name',
          'process.parent.Ext.real.pid',
        ])
      );
    });

    it('reads the same field list in all four event searches', () => {
      const eventSearches = [
        'load_events_by_host_id',
        'load_events_by_host_id_local',
        'load_events_by_host_name',
        'load_events_by_host_name_local',
      ];

      for (const name of eventSearches) {
        expect(stepIn(name)?.with?._source).toBe('${{ consts.event_fields }}');
      }
      expect(analysis.consts?.event_fields).toEqual(
        expect.arrayContaining(['@timestamp', 'host.id', 'process.parent.name', 'destination.ip'])
      );
    });
  });

  // An alert built from an event on a columnar index mode (`logsdb_columnar`) stores a
  // flat `_source` (`{ 'host.id': ... }`), so the keys must not be read from nested
  // `_source` paths: the entity and raw-event lookups would silently match nothing.
  describe('the host and user keys the lookups match on', () => {
    type KeyField = 'host_ids' | 'host_names' | 'user_names';
    const KEY_FIELDS: KeyField[] = ['host_ids', 'host_names', 'user_names'];

    const expressionFor = (field: KeyField): string =>
      String(stepIn('count_alerts')?.with?.[field])
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();

    const evaluate = (
      field: KeyField,
      aggregations: Record<string, unknown>,
      hits: unknown[] = []
    ) =>
      createWorkflowLiquidEngine().evalValueSync(expressionFor(field), {
        steps: { load_alerts: { output: { aggregations, hits: { hits } } } },
      });

    const aggregations = {
      host_ids: {
        buckets: [
          { key: 'host-1', doc_count: 3 },
          { key: 'host-2', doc_count: 1 },
        ],
      },
      host_names: { buckets: [{ key: 'WIN-1', doc_count: 4 }] },
      user_names: { buckets: [{ key: 'alice', doc_count: 4 }] },
    };

    it('collects the keys with terms aggregations over the cited alerts', () => {
      const requested = stepIn('load_alerts')?.with?.aggregations as Record<
        string,
        { terms?: { field: string; size: number } }
      >;

      expect(requested.host_ids.terms?.field).toBe('host.id');
      expect(requested.host_names.terms?.field).toBe('host.name');
      expect(requested.user_names.terms?.field).toBe('user.name');
    });

    it('sizes the aggregations to cover every alert the search can return', () => {
      const requested = stepIn('load_alerts')?.with?.aggregations as Record<
        string,
        { terms?: { size: number } }
      >;
      const pageSize = Number(stepIn('load_alerts')?.with?.size);

      KEY_FIELDS.forEach((field) => {
        expect(requested[field].terms?.size).toBeGreaterThanOrEqual(pageSize);
      });
    });

    it.each(KEY_FIELDS)('returns the aggregation bucket keys for %s', (field) => {
      expect(evaluate(field, aggregations)).toEqual(
        (aggregations[field].buckets as Array<{ key: string }>).map(({ key }) => key)
      );
    });

    it.each(KEY_FIELDS)('returns an empty list for %s when no cited alert has it', (field) => {
      expect(evaluate(field, { [field]: { buckets: [] } })).toEqual([]);
    });

    it.each(KEY_FIELDS)('returns %s regardless of the shape of the alert _source', (field) => {
      const flat = [
        { _source: { 'host.id': 'host-1', 'host.name': 'WIN-1', 'user.name': 'alice' } },
      ];
      const nested = [
        { _source: { host: { id: 'host-1', name: 'WIN-1' }, user: { name: 'alice' } } },
      ];

      expect(evaluate(field, aggregations, flat)).toEqual(evaluate(field, aggregations, nested));
      expect(evaluate(field, aggregations, flat)).not.toEqual([]);
    });

    it.each(KEY_FIELDS)('does not read a _source path from the alert hits for %s', (field) => {
      expect(String(stepIn('count_alerts')?.with?.[field])).not.toContain('_source');
    });

    describe('detecting an incomplete key list', () => {
      const keysTruncated = (
        otherDocCount: Record<KeyField, number>,
        hostIdKeys: string[] = ['host-1'],
        hostNameKeys: string[] = []
      ): unknown => {
        const expression = String(stepIn('count_alerts')?.with?.keys_truncated)
          .replace(/^\$\{\{/, '')
          .replace(/\}\}$/, '')
          .trim();
        const aggregation = (field: KeyField) => ({
          buckets: {
            host_ids: hostIdKeys,
            host_names: hostNameKeys,
            user_names: [] as string[],
          }[field].map((key) => ({ key })),
          sum_other_doc_count: otherDocCount[field],
        });

        return createWorkflowLiquidEngine().evalValueSync(expression, {
          steps: {
            load_alerts: {
              output: {
                aggregations: {
                  host_ids: aggregation('host_ids'),
                  host_names: aggregation('host_names'),
                  user_names: aggregation('user_names'),
                },
              },
            },
          },
        });
      };
      const complete = { host_ids: 0, host_names: 0, user_names: 0 };

      it('is false when every bucket list is complete', () => {
        expect(keysTruncated(complete)).toBe(false);
      });

      it.each(['host_ids', 'user_names'] as const)(
        'is true when %s has values beyond its buckets',
        (field) => {
          expect(keysTruncated({ ...complete, [field]: 3 })).toBe(true);
        }
      );

      it('ignores incomplete host names while host ids are present', () => {
        expect(keysTruncated({ ...complete, host_names: 3 })).toBe(false);
      });

      it('counts incomplete host names when there are no host ids and events match on names', () => {
        expect(keysTruncated({ ...complete, host_names: 3 }, [])).toBe(true);
      });

      it('is false when there are no host ids and the host names are complete', () => {
        expect(keysTruncated(complete, [], ['WIN-1', 'WIN-2'])).toBe(false);
      });
    });
  });

  describe('the truncation clear', () => {
    const contextFor = (
      events: number | undefined,
      entities: number | undefined,
      verdict: string,
      summary: string
    ) => ({
      steps: {
        ...(events === undefined
          ? {}
          : { load_events: { output: { hits: { total: { value: events } } } } }),
        ...(entities === undefined
          ? {}
          : { load_entities: { output: { hits: { total: { value: entities } } } } }),
        analyze: { output: { content: { verdict, summary_markdown: summary } } },
      },
    });

    const render = (
      field: string,
      events: number | undefined,
      entities: number | undefined,
      verdict: string,
      summary: string
    ): string =>
      createWorkflowLiquidEngine().parseAndRenderSync(
        String(stepIn('block_truncated_clear')?.with?.[field]),
        contextFor(events, entities, verdict, summary)
      );

    const evaluate = (
      events: number | undefined,
      entities: number | undefined,
      verdict: string
    ): unknown => {
      const expression = String(stepIn('block_truncated_clear')?.with?.downgraded)
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();

      return createWorkflowLiquidEngine().evalValueSync(
        expression,
        contextFor(events, entities, verdict, 'Cleared.')
      );
    };

    it('returns inconclusive when a truncated event page would clear the attack', () => {
      expect(render('verdict', 51, 10, 'false_positive', 'Cleared.')).toBe('inconclusive');
    });

    it('returns inconclusive when a truncated entity page would clear the attack', () => {
      expect(render('verdict', 10, 51, 'false_positive', 'Cleared.')).toBe('inconclusive');
    });

    it('keeps false_positive when every matched event and entity is shown', () => {
      expect(render('verdict', 50, 50, 'false_positive', 'Cleared.')).toBe('false_positive');
    });

    it('keeps true_positive when the event page is truncated', () => {
      expect(render('verdict', 51, 10, 'true_positive', 'Escalate.')).toBe('true_positive');
    });

    it('keeps true_positive when the entity page is truncated', () => {
      expect(render('verdict', 10, 51, 'true_positive', 'Escalate.')).toBe('true_positive');
    });

    it('keeps false_positive when the entity query failed', () => {
      expect(
        createWorkflowLiquidEngine().parseAndRenderSync(
          String(stepIn('block_truncated_clear')?.with?.verdict),
          {
            steps: {
              load_events: { output: { hits: { total: { value: 10 } } } },
              load_entities: { error: { message: 'failed' } },
              analyze: {
                output: {
                  content: { verdict: 'false_positive', summary_markdown: 'Cleared.' },
                },
              },
            },
          }
        )
      ).toBe('false_positive');
    });

    it('marks a truncated clear as downgraded', () => {
      expect(evaluate(10, 51, 'false_positive')).toBe(true);
    });

    it('does not mark a complete clear as downgraded', () => {
      expect(evaluate(50, 50, 'false_positive')).toBe(false);
    });

    describe('when the raw events may be incomplete', () => {
      const incompleteContext = (verdict: string, degraded: boolean) => ({
        steps: {
          load_events: { output: { hits: { total: { value: 3 } } } },
          load_entities: { output: { hits: { total: { value: 3 } } } },
          source_status: { output: { events_failed: false, events_degraded: degraded } },
          analyze: { output: { content: { verdict, summary_markdown: 'Model text.' } } },
        },
      });
      const renderIncomplete = (field: string, verdict: string, degraded: boolean): string =>
        createWorkflowLiquidEngine().parseAndRenderSync(
          String(stepIn('block_truncated_clear')?.with?.[field]),
          incompleteContext(verdict, degraded)
        );

      it('returns inconclusive instead of false_positive', () => {
        expect(renderIncomplete('verdict', 'false_positive', true)).toBe('inconclusive');
      });

      it('says why in the summary', () => {
        expect(renderIncomplete('summary_markdown', 'false_positive', true)).toBe(
          'Some endpoint events could not be read, so this cannot be cleared as a false positive. Running the analysis again once the events can be read should settle it.'
        );
      });

      it('marks the clear as downgraded', () => {
        const expression = String(stepIn('block_truncated_clear')?.with?.downgraded)
          .replace(/^\$\{\{/, '')
          .replace(/\}\}$/, '')
          .trim();

        expect(
          createWorkflowLiquidEngine().evalValueSync(
            expression,
            incompleteContext('false_positive', true)
          )
        ).toBe(true);
      });

      it('keeps true_positive', () => {
        expect(renderIncomplete('verdict', 'true_positive', true)).toBe('true_positive');
        expect(renderIncomplete('summary_markdown', 'true_positive', true)).toBe('Model text.');
      });

      it('keeps an inconclusive verdict and its summary', () => {
        expect(renderIncomplete('verdict', 'inconclusive', true)).toBe('inconclusive');
        expect(renderIncomplete('summary_markdown', 'inconclusive', true)).toBe('Model text.');
      });

      it('keeps false_positive when the events were read in full', () => {
        expect(renderIncomplete('verdict', 'false_positive', false)).toBe('false_positive');
        expect(renderIncomplete('summary_markdown', 'false_positive', false)).toBe('Model text.');
      });

      it('names truncation first when both apply', () => {
        expect(
          createWorkflowLiquidEngine().parseAndRenderSync(
            String(stepIn('block_truncated_clear')?.with?.summary_markdown),
            {
              steps: {
                ...incompleteContext('false_positive', true).steps,
                load_events: { output: { hits: { total: { value: 51 } } } },
              },
            }
          )
        ).toBe(
          'Only part of the related host, user, and event data could be reviewed, so this cannot be cleared as a false positive.'
        );
      });
    });

    it('replaces the summary when truncation blocks a clear', () => {
      expect(render('summary_markdown', 51, 10, 'false_positive', 'Cleared.')).toBe(
        'Only part of the related host, user, and event data could be reviewed, so this cannot be cleared as a false positive.'
      );
    });

    it('keeps the model summary when the clear stands', () => {
      expect(render('summary_markdown', 50, 50, 'false_positive', 'Cleared.')).toBe('Cleared.');
    });

    describe('when the host or user key list is incomplete', () => {
      const renderWithKeys = (field: string, verdict: string, keysTruncated: boolean): string =>
        createWorkflowLiquidEngine().parseAndRenderSync(
          String(stepIn('block_truncated_clear')?.with?.[field]),
          {
            steps: {
              ...contextFor(10, 10, verdict, 'Cleared.').steps,
              count_alerts: { output: { keys_truncated: keysTruncated } },
            },
          }
        );

      it('returns inconclusive when the incomplete lookup would clear the attack', () => {
        expect(renderWithKeys('verdict', 'false_positive', true)).toBe('inconclusive');
      });

      it('replaces the summary when the incomplete lookup blocks a clear', () => {
        expect(renderWithKeys('summary_markdown', 'false_positive', true)).toBe(
          'Only part of the related host, user, and event data could be reviewed, so this cannot be cleared as a false positive.'
        );
      });

      it('keeps true_positive', () => {
        expect(renderWithKeys('verdict', 'true_positive', true)).toBe('true_positive');
      });

      it('keeps false_positive when the key lists are complete', () => {
        expect(renderWithKeys('verdict', 'false_positive', false)).toBe('false_positive');
      });
    });

    it('runs after the payload guard and before emit', () => {
      expect(
        stepNames.slice(
          stepNames.indexOf('require_supported_verdict'),
          stepNames.indexOf('emit_result') + 1
        )
      ).toEqual([
        'require_supported_verdict',
        'block_truncated_clear',
        'check_claim_grounding',
        'block_ungrounded_claims',
        'keep_model_writeup',
        'emit_result',
      ]);
    });

    const writeup = (keep: boolean, rationale: string | undefined) => ({
      steps: {
        keep_model_writeup: {
          output: {
            rows: [
              {
                keep,
                ...(rationale === undefined ? {} : { rationale_markdown: rationale }),
                checks: [{ name: 'process_parent', result: 'contradicts' }],
                claims: { world: [{ id: 'event-1' }] },
              },
            ],
          },
        },
      },
    });

    const emitted = (field: string, keep: boolean, rationale?: string): unknown => {
      const expression = String(stepIn('emit_result')?.with?.[field])
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();

      return createWorkflowLiquidEngine().evalValueSync(expression, writeup(keep, rationale));
    };

    it('emits the model rationale when the clear stands', () => {
      expect(emitted('rationale_markdown', true, 'Parent is a scheduler.')).toBe(
        'Parent is a scheduler.'
      );
    });

    it('omits the rationale when the clear was downgraded', () => {
      expect(emitted('rationale_markdown', false, 'Parent is a scheduler.')).toBeUndefined();
    });

    it('omits checks when the clear was downgraded', () => {
      expect(emitted('checks', false, 'Parent is a scheduler.')).toBeUndefined();
    });

    it('omits claims when the clear was downgraded', () => {
      expect(emitted('claims', false, 'Parent is a scheduler.')).toBeUndefined();
    });

    it('omits the payload rationale on the same path as the attachment', () => {
      const payload = stepIn('emit_result')?.with?.payload as { rationale_markdown?: string };

      expect(payload.rationale_markdown).toBe(stepIn('emit_result')?.with?.rationale_markdown);
    });
  });

  describe('ungrounded world claims', () => {
    const engine = createWorkflowLiquidEngine();

    const groundingContext = ({
      world,
      eventIds,
      entityIds,
      verdict,
    }: {
      world?: Array<{ source: string; id: string }>;
      eventIds: string[];
      entityIds: string[];
      verdict: string;
    }) => ({
      consts: { no_rows: [] as unknown[] },
      steps: {
        analyze: {
          output: {
            content: {
              ...(world === undefined ? {} : { claims: { world } }),
            },
          },
        },
        load_events: {
          output: { hits: { hits: eventIds.map((id) => ({ _id: id })) } },
        },
        load_entities: {
          output: {
            hits: { hits: entityIds.map((id) => ({ _source: { entity: { id } } })) },
          },
        },
        block_truncated_clear: {
          output: { verdict, summary_markdown: 'Model summary.' },
        },
      },
    });

    const downgraded = (context: Record<string, unknown>): string =>
      engine.parseAndRenderSync(String(stepIn('check_claim_grounding')?.with?.downgraded), context);

    it('returns false when the cited raw-event id is in the hits', () => {
      expect(
        downgraded(
          groundingContext({
            world: [{ source: 'raw_event', id: 'event-1' }],
            eventIds: ['event-1'],
            entityIds: [],
            verdict: 'true_positive',
          })
        )
      ).toBe('false');
    });

    it('returns true when a true positive cites a raw-event id that was not returned', () => {
      expect(
        downgraded(
          groundingContext({
            world: [{ source: 'raw_event', id: 'copied-from-the-alert' }],
            eventIds: [],
            entityIds: [],
            verdict: 'true_positive',
          })
        )
      ).toBe('true');
    });

    const realEntityContext = (citedId: string, verdict: string) => {
      const context = groundingContext({
        world: [{ source: 'entity_store', id: citedId }],
        eventIds: ['event-1'],
        entityIds: [],
        verdict,
      });
      (context.steps.load_entities.output.hits as { hits: unknown[] }).hits = [
        { _id: 'cc6e7258465a02d8e5f9389f2e020dc4', _source: { entity: { id: 'host:host-1' } } },
      ];
      return context;
    };

    it('returns false when a true positive cites an entity hit by its entity.id', () => {
      expect(downgraded(realEntityContext('host:host-1', 'true_positive'))).toBe('false');
    });

    it('returns false when a true positive cites an entity hit by its document _id', () => {
      expect(
        downgraded(realEntityContext('cc6e7258465a02d8e5f9389f2e020dc4', 'true_positive'))
      ).toBe('false');
    });

    it('returns true when a true positive cites an entity id that matches neither', () => {
      expect(downgraded(realEntityContext('host:invented', 'true_positive'))).toBe('true');
    });

    it('returns true when a false positive cites an entity id that was not returned', () => {
      expect(
        downgraded(
          groundingContext({
            world: [{ source: 'entity_store', id: 'missing-entity' }],
            eventIds: ['event-1'],
            entityIds: ['entity-1'],
            verdict: 'false_positive',
          })
        )
      ).toBe('true');
    });

    it('returns false when the model cited no world claims', () => {
      expect(
        downgraded(
          groundingContext({
            eventIds: [],
            entityIds: [],
            verdict: 'true_positive',
          })
        )
      ).toBe('false');
    });

    it('returns false when the verdict is already inconclusive', () => {
      expect(
        downgraded(
          groundingContext({
            world: [{ source: 'raw_event', id: 'copied-from-the-alert' }],
            eventIds: [],
            entityIds: [],
            verdict: 'inconclusive',
          })
        )
      ).toBe('false');
    });

    it('returns inconclusive when the grounding check downgrades the verdict', () => {
      expect(
        engine.parseAndRenderSync(String(stepIn('block_ungrounded_claims')?.with?.verdict), {
          steps: {
            check_claim_grounding: { output: { downgraded: 'true' } },
            block_truncated_clear: { output: { verdict: 'true_positive' } },
          },
        })
      ).toBe('inconclusive');
    });

    it('returns the ungrounded summary when the grounding check downgrades the verdict', () => {
      expect(
        engine.parseAndRenderSync(
          String(stepIn('block_ungrounded_claims')?.with?.summary_markdown),
          {
            steps: {
              check_claim_grounding: { output: { downgraded: 'true' } },
              block_truncated_clear: { output: { summary_markdown: 'Model summary.' } },
            },
          }
        )
      ).toBe(
        'The analysis pointed to evidence that was not among the data reviewed, so it cannot be classified. Running the analysis again may settle it.'
      );
    });

    it('returns the model summary when every cited id was returned', () => {
      expect(
        engine.parseAndRenderSync(
          String(stepIn('block_ungrounded_claims')?.with?.summary_markdown),
          {
            steps: {
              check_claim_grounding: { output: { downgraded: 'false' } },
              block_truncated_clear: { output: { summary_markdown: 'Model summary.' } },
            },
          }
        )
      ).toBe('Model summary.');
    });
  });
});
