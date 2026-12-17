/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW } from '..';
import { createWorkflowLiquidEngine } from '../../../../common/utils';

interface YamlStep {
  name: string;
  type: string;
  if?: string;
  expression?: string;
  with?: Record<string, unknown>;
  steps?: YamlStep[];
  cases?: Array<{ match: string; steps: YamlStep[] }>;
  default?: YamlStep[];
  'on-failure'?: { continue?: boolean };
}

interface YamlWorkflow {
  settings: { concurrency: { key: string; strategy: string; max: number } };
  consts: Record<string, unknown>;
  steps: YamlStep[];
}

const flatten = (steps: YamlStep[] = []): YamlStep[] =>
  steps.flatMap((step) => [
    step,
    ...flatten(step.steps),
    ...flatten(step.default),
    ...(step.cases ?? []).flatMap(({ steps: caseSteps }) => flatten(caseSteps)),
  ]);

const workflow = parse(ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW.yaml) as YamlWorkflow;
const allSteps = flatten(workflow.steps);
const { consts } = workflow;
const step = (name: string) => allSteps.find((s) => s.name === name)!;
const withOf = (name: string) => step(name).with as Record<string, unknown>;
const render = async (template: unknown, context: Record<string, unknown>) =>
  (await createWorkflowLiquidEngine().parseAndRender(String(template), context)).trim();
const resolveExpression = (expression: unknown, context: Record<string, unknown>): unknown =>
  createWorkflowLiquidEngine().evalValueSync(
    String(expression)
      .trim()
      .replace(/^\$?\{\{/, '')
      .replace(/\}\}$/, '')
      .trim(),
    context
  );

const enableAction = 'system-alertzero-action-enable-rule';
const installAction = 'system-alertzero-action-install-prebuilt-rule';
const editAction = 'system-alertzero-action-edit-rule';
const exceptionAction = 'system-alertzero-action-add-rule-exception';
const enable = {
  id: 'proposal-1',
  actionWorkflowId: enableAction,
  actionInput: { id: 'rule-1', expected_revision: 0 },
};
const install = {
  id: 'proposal-2',
  actionWorkflowId: installAction,
  actionInput: { rule_id: 'prebuilt-1', version: 3 },
};
const edit = {
  id: 'proposal-3',
  actionWorkflowId: editAction,
  actionInput: { id: 'rule-3', expected_revision: 0 },
};
const exception = {
  id: 'proposal-4',
  actionWorkflowId: exceptionAction,
  actionInput: { rule_id: 'rule-4', expected_revision: 0 },
};
const confirm = { id: 'proposal-5', actionWorkflowId: 'system-alertzero-confirm' };
const notFound = { error: { message: 'HTTP 404: Not Found' } };
const serverError = { error: { message: 'HTTP 500: Internal Server Error' } };
const found = (...rules: Array<Record<string, unknown>>) => ({ output: { data: rules } });
const reviewed = (...rules: Array<Record<string, unknown>>) => ({ output: { rules } });
const gapFooter = 'The gap stays pending, so a later review checks it again.';
const tuningFooter =
  'Rule Tuning reviews this rule again if the changed version still produces enough false positives.';

describe('abort_stale_proposals', () => {
  it('is billable, like every Detection Watch rule workflow', () => {
    expect(ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW.billable).toBe(true);
  });

  // The sweeps don't wait for it, so a slow run must not overlap the next one.
  it('runs once at a time per caller', async () => {
    const { concurrency } = (workflow as unknown as { settings: Record<string, unknown> })
      .settings as {
      concurrency: { key: string; strategy: string; max: number };
    };

    expect(
      await render(concurrency.key, {
        inputs: { action_workflow_ids: [editAction, exceptionAction] },
      })
    ).toBe(`rule-abort-stale-proposals-${editAction},${exceptionAction}`);
    expect(concurrency.strategy).toBe('drop');
    expect(concurrency.max).toBe(1);
  });

  // The action checks the rule again at approval, so one page is enough.
  it("lists one page of the caller's pending proposals", async () => {
    const query = withOf('list_pending_proposals').query as Record<string, unknown>;

    expect(
      await render(query.actionWorkflowIds, {
        inputs: { action_workflow_ids: [enableAction, installAction] },
      })
    ).toBe(`${enableAction},${installAction}`);
    expect(query).toEqual({
      status: 'pending',
      origin: 'alertzero',
      actionWorkflowIds: expect.any(String),
      includeActionMetadata: 'false',
      size: 100,
    });
  });

  // A Kibana without the list's action filter returns every proposal.
  it.each([
    [
      'a list with other proposals',
      { output: { proposals: [enable, edit, install, confirm] } },
      [enable, install],
    ],
    ['a failed list', serverError, []],
  ])("keeps only the caller's proposals from %s", (_, list, expected) => {
    expect(
      resolveExpression(withOf('resolve_proposals').proposals, {
        consts,
        inputs: { action_workflow_ids: [enableAction, installAction] },
        steps: { list_pending_proposals: list },
      })
    ).toEqual(expected);
  });

  it('never stops the caller', () => {
    const names = [
      'list_pending_proposals',
      'find_rules_by_id',
      'find_installed_rules',
      'review_prebuilt_rules',
      'fetch_missing_rule',
      'abort_proposal',
      'note_abort',
    ];

    for (const name of names) {
      expect(step(name)['on-failure']).toEqual({ continue: true });
    }
  });

  // After the best-effort pass, so whatever could be checked was aborted first.
  it.each([
    ['the proposal list failed', 'list_pending_proposals', true],
    ['the rule lookup failed', 'find_rules_by_id', true],
    ['the installed rules lookup failed', 'find_installed_rules', true],
    ['the package review failed', 'review_prebuilt_rules', true],
    ['every lookup worked or was skipped', undefined, false],
  ])('fails the run only when %s', (_, failed, expected) => {
    const steps = failed ? { [failed]: serverError } : {};

    expect(resolveExpression(step('fail_on_lookup_error').if, { steps })).toBe(expected);
    expect(workflow.steps.at(-1)?.name).toBe('fail_on_lookup_error');
  });

  describe('batched lookups', () => {
    const filters = async (proposals: unknown[]) => {
      const lookups = withOf('resolve_lookups') as Record<string, string>;
      const context = {
        consts,
        steps: { resolve_proposals: { output: { proposals } } },
      };
      return {
        rule_filter: await render(lookups.rule_filter, context),
        install_filter: await render(lookups.install_filter, context),
        package_filter: await render(lookups.package_filter, context),
      };
    };

    // A quote would end the KQL string early, so it is dropped from the id.
    it('finds every rule-backed target by id and every install target by rule_id', async () => {
      const quoted = {
        ...enable,
        actionInput: { id: 'rule-2"', expected_revision: 0 },
      };

      expect(await filters([enable, quoted, edit, exception, install])).toEqual({
        rule_filter:
          'alert.id: "alert:rule-1" or alert.id: "alert:rule-2" or alert.id: "alert:rule-3" or alert.id: "alert:rule-4"',
        install_filter: 'alert.attributes.params.ruleId: "prebuilt-1"',
        package_filter: 'security-rule.rule_id: "prebuilt-1"',
      });
    });

    it('skips each lookup that has no targets', async () => {
      const output = await filters([confirm]);

      for (const name of ['find_rules_by_id', 'find_installed_rules', 'review_prebuilt_rules']) {
        expect(
          resolveExpression(step(name).if, {
            steps: { resolve_lookups: { output } },
          })
        ).toBe(false);
      }
    });

    it('fetches one page of as many rules as it lists proposals', () => {
      const size = (withOf('list_pending_proposals').query as { size: number }).size;

      for (const name of ['find_rules_by_id', 'find_installed_rules']) {
        expect(String(withOf(name).path)).toContain(`per_page=${size}&`);
      }
      expect((withOf('review_prebuilt_rules').body as { per_page: number }).per_page).toBe(size);
    });
  });

  // Builds what the loop sees for one proposal, from the batched lookups. The match runs
  // without `foreach`: the engine doesn't resolve it inside a quoted `where_exp`.
  const loopContext = (
    item: Record<string, unknown>,
    steps: Record<string, unknown> = {}
  ): Record<string, unknown> => {
    const id = createWorkflowLiquidEngine().parseAndRenderSync(
      String(withOf('resolve_target').id),
      { foreach: { item } }
    );
    const targeted = { ...steps, resolve_target: { output: { id } } };
    const rule = resolveExpression(withOf('match_rule').rule, { consts, steps: targeted });
    return {
      consts,
      foreach: { item },
      steps: { ...targeted, match_rule: { output: { rule } } },
    };
  };

  it.each([
    ['an edit', edit, 'rule-3'],
    ['an exception', exception, 'rule-4'],
  ])('matches %s proposal to its rule', (_, item, id) => {
    const context = loopContext(item, {
      find_rules_by_id: found({ id: 'other' }, { id }),
    });

    expect(
      (context.steps as Record<string, { output: { rule: unknown } }>).match_rule.output.rule
    ).toEqual({ id });
  });

  it.each([
    ['missing from the batch', enable, found(), true],
    ['in the batch', enable, found({ id: 'rule-1' }), false],
    ['after a failed batch read', enable, serverError, false],
    ['an install proposal', install, found(), false],
  ])('reads a rule on its own only when it is %s', (_, item, batch, expected) => {
    expect(
      resolveExpression(
        step('fetch_missing_rule').if,
        loopContext(item, { find_rules_by_id: batch })
      )
    ).toBe(expected);
  });

  it.each([
    [enableAction, 'enable'],
    [installAction, 'install'],
    [editAction, 'tuning'],
    [exceptionAction, 'tuning'],
    ['system-alertzero-confirm', ''],
  ])('checks %s with the %s case', async (action, expected) => {
    const check = step('check_by_action');

    expect(
      await render(check.expression, {
        consts,
        foreach: { item: { actionWorkflowId: action } },
      })
    ).toBe(expected);
    expect((check.cases ?? []).map(({ match }) => match)).toEqual(['enable', 'install', 'tuning']);
  });

  const deletedRule =
    "The rule was deleted after this proposal was created, so it can't be enabled.";
  const ruleA = {
    id: 'rule-1',
    name: 'Rule A',
    updated_by: 'jane',
    enabled: false,
  };

  it.each([
    ['a deleted rule', found(), notFound, deletedRule],
    ['a missing rule that reads fine on its own', found(), { output: {} }, ''],
    ['a missing rule whose read failed', found(), serverError, ''],
    ['a failed batch read', serverError, undefined, ''],
    [
      'an edited rule',
      found({ id: 'other' }, { ...ruleA, revision: 1 }),
      undefined,
      'The rule "Rule A" was changed by "jane" after this proposal was created, so it can\'t be enabled.',
    ],
    ['an unchanged rule', found({ ...ruleA, revision: 0 }), undefined, ''],
    // Enabling bumps the revision. The action succeeds with a note on approval.
    ['a rule enabled by hand', found({ ...ruleA, revision: 1, enabled: true }), undefined, ''],
  ])('handles an enable proposal for %s', async (_, batch, missing, expected) => {
    const context = loopContext(enable, {
      find_rules_by_id: batch,
      fetch_missing_rule: missing,
    });

    expect(await render(withOf('resolve_enable_reason').reason, context)).toBe(expected);
  });

  it('leaves an enable proposal without a revision alone', async () => {
    const item = { ...enable, actionInput: { id: 'rule-1' } };
    const context = loopContext(item, {
      find_rules_by_id: found({ ...ruleA, revision: 3 }),
    });

    expect(await render(withOf('resolve_enable_reason').reason, context)).toBe('');
  });

  it.each([
    [
      'a rule installed since',
      found({ rule_id: 'prebuilt-1', name: 'Rule B' }),
      reviewed(),
      'The rule "Rule B" was installed after this proposal was created.',
    ],
    ['a failed rule lookup', serverError, reviewed(), ''],
    ['a rule still at its version', found(), reviewed({ rule_id: 'prebuilt-1', version: 3 }), ''],
    [
      'a newer package version',
      found(),
      reviewed({ rule_id: 'x', version: 9 }, { rule_id: 'prebuilt-1', name: 'Rule B', version: 4 }),
      'The rule "Rule B" is now at version 4, but this proposal was for version 3.',
    ],
    // Machine learning rules are hidden without machine learning privileges.
    ['a rule missing from the review', found(), reviewed(), ''],
    ['a failed review', found(), serverError, ''],
  ])('handles an install proposal for %s', async (_, installed, packaged, expected) => {
    const context = loopContext(install, {
      find_installed_rules: installed,
      review_prebuilt_rules: packaged,
    });

    expect(await render(withOf('resolve_install_reason').reason, context)).toBe(expected);
  });

  const removed =
    'The prebuilt rule prebuilt-1 is no longer available to install. It may have been removed from the prebuilt rules package.';

  // Only a type the review never hides proves the rule left the package, as in the action.
  it.each([
    ['a removed query rule', 'query', found(), reviewed(), removed],
    ['a missing machine learning rule', 'machine_learning', found(), reviewed(), ''],
    ['a missing rule of unknown type', '', found(), reviewed(), ''],
    ['a missing rule after a failed rule lookup', 'query', serverError, reviewed(), ''],
    ['a missing rule after a failed review', 'query', found(), serverError, ''],
  ])('handles an install proposal for %s', async (_, type, installed, packaged, expected) => {
    const context = loopContext(
      { ...install, actionInput: { ...install.actionInput, type } },
      { find_installed_rules: installed, review_prebuilt_rules: packaged }
    );

    expect(await render(withOf('resolve_install_reason').reason, context)).toBe(expected);
  });

  const tuningDeleted =
    "The rule was deleted after this proposal was created, so this tuning can't be applied.";
  const ruleC = { id: 'rule-3', updated_by: 'jane', enabled: true };

  it.each([
    // A deleted rule has nothing left to review, so it gets no footer.
    ['a deleted rule', found(), notFound, tuningDeleted, ''],
    ['a failed batch read', serverError, undefined, '', ''],
    [
      'an edited rule, enabled or not',
      found({ ...ruleC, revision: 1 }),
      undefined,
      'The rule was changed by "jane" after this proposal was created, so this tuning can\'t be applied.',
      tuningFooter,
    ],
    ['an unchanged rule', found({ ...ruleC, revision: 0 }), undefined, '', ''],
  ])('handles a tuning proposal for %s', async (_, batch, missing, expected, footer) => {
    const context = loopContext(edit, {
      find_rules_by_id: batch,
      fetch_missing_rule: missing,
    });
    const resolved = withOf('resolve_tuning_reason');

    expect(await render(resolved.reason, context)).toBe(expected);
    expect(await render(resolved.footer, context)).toBe(footer);
  });

  it("looks up an exception proposal's rule by rule_id", async () => {
    const path = await render(withOf('fetch_missing_rule').path, {
      ...loopContext(exception),
      workflow: { spaceId: 'default' },
    });

    expect(path).toBe('/s/default/api/detection_engine/rules?id=rule-4');
  });

  // Other cases' steps can still hold output from an earlier proposal in the loop.
  it.each([
    [enable, 'enable reason', gapFooter],
    [install, 'install reason', gapFooter],
    [edit, 'tuning reason', 'tuning footer'],
    [exception, 'tuning reason', 'tuning footer'],
    [confirm, '', ''],
  ])('reads only the case that ran for %s', async (item, reason, footer) => {
    const context = {
      consts,
      foreach: { item },
      steps: {
        resolve_enable_reason: { output: { reason: 'enable reason' } },
        resolve_install_reason: { output: { reason: 'install reason' } },
        resolve_tuning_reason: { output: { reason: 'tuning reason', footer: 'tuning footer' } },
      },
    };
    const resolved = withOf('resolve_abort');

    expect(await render(resolved.reason, context)).toBe(reason);
    expect(await render(resolved.footer, context)).toBe(footer);
  });

  describe('an aborted proposal', () => {
    const context = (reason: string, aborted: unknown, conversationId?: string, footer = '') => ({
      inputs: { author_name: 'Rule Coverage worker' },
      foreach: { item: { id: 'proposal-1', conversationId } },
      steps: {
        resolve_abort: { output: { reason, footer } },
        abort_proposal: aborted,
      },
    });

    it('is aborted with the reason, and only when there is one', async () => {
      // The step that also cancels the gate parked on the proposal.
      expect(step('abort_proposal').type).toBe('proposals.abortProposal');
      expect(
        await render(withOf('abort_proposal').rationale, context(deletedRule, undefined))
      ).toBe(deletedRule);
      expect(resolveExpression(step('abort_proposal').if, context(deletedRule, undefined))).toBe(
        true
      );
      expect(resolveExpression(step('abort_proposal').if, context('', undefined))).toBe(false);
    });

    it.each([
      ['the proposal was aborted', deletedRule, { output: {} }, 'conversation-1', true],
      ['nothing is stale', '', undefined, 'conversation-1', false],
      ['the abort failed', deletedRule, serverError, 'conversation-1', false],
      ['the proposal has no conversation', deletedRule, { output: {} }, undefined, false],
    ])('tells the investigation only when %s', (_, reason, aborted, conversationId, expected) => {
      expect(
        resolveExpression(step('note_abort').if, context(reason, aborted, conversationId))
      ).toBe(expected);
    });

    it.each([
      ['with', gapFooter, `**Proposal aborted.** ${deletedRule}\n\n${gapFooter}`],
      ['without', '', `**Proposal aborted.** ${deletedRule}`],
    ])('says why, %s what happens next', async (_, footer, expected) => {
      const note = withOf('note_abort');
      const rendered = context(deletedRule, { output: {} }, 'conversation-1', footer);

      expect(await render(note.message, rendered)).toBe(expected);
      expect(await render(note.author_name, rendered)).toBe('Rule Coverage worker');
      expect(note.conversation_id).toBe('{{ foreach.item.conversationId }}');
    });
  });
});
