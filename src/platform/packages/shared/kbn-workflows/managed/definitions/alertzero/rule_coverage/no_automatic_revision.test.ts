/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isMatch } from 'lodash';
import {
  ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
  ALERTZERO_COVERAGE_WORKER_WORKFLOW,
  ALERTZERO_RULE_CREATION_WORKFLOW,
} from '..';
import { allSteps, stepsOf } from '../worker_reports.test_helpers';

/**
 * Telemetry reads a proposal revision above 1 as an edit in chat, so the Rule Coverage
 * workflows must never revise a proposal themselves.
 */

const WORKFLOWS = [
  ['coverage_sweep.yaml', ALERTZERO_COVERAGE_WORKER_WORKFLOW],
  ['coverage_review.yaml', ALERTZERO_COVERAGE_REVIEW_WORKFLOW],
  ['coverage_rule_creation.yaml', ALERTZERO_RULE_CREATION_WORKFLOW],
] as const;

/** Child workflows outside this test that were read and do not revise a proposal. */
const CHECKED_CHILD_WORKFLOWS = [
  'system-alertzero-journal-note',
  'system-create-alertzero-proposal',
  'system-security-rule-abort-stale-proposals',
  'system-security-rule-preview',
];

/** A workflow may also start the workflows this test checks. */
const ALLOWED_CHILD_WORKFLOWS = [...CHECKED_CHILD_WORKFLOWS, ...WORKFLOWS.map(([, { id }]) => id)];

const CHILD_WORKFLOW_STEP_TYPES = ['workflow.execute', 'workflow.executeAsync'];
const OWN_STEP_TYPE = /^(alertzero|hunt|proposals)\./;
/** Steps from those plugins that cannot revise a proposal. */
const ALLOWED_OWN_STEP_TYPES = ['alertzero.reportWorkerOutcome', 'proposals.updateProposal'];
const PROPOSALS_API_PATH = '/internal/proposals';
const REVISE_TOOL_ID = 'platform.proposals.revise';
/** The skill that gives an agent the revise tool. */
const REVISE_SKILL_ID = 'proposal-management';
/** Elastic capabilities give an agent that skill without naming it. */
const ELASTIC_CAPABILITIES_OFF = {
  configuration_overrides: { enable_elastic_capabilities: false },
};
/** A tool selection of `*` gives an agent every tool, the revise tool included. */
const EVERY_TOOL = { configuration_overrides: { tools: [{ tool_ids: ['*'] }] } };

describe('Rule Coverage workflows never revise a proposal themselves', () => {
  describe.each(WORKFLOWS)('%s', (_file, definition) => {
    const steps = allSteps(stepsOf(definition));

    it('starts only child workflows that are known not to revise a proposal', () => {
      const children = steps
        .filter(({ type }) => CHILD_WORKFLOW_STEP_TYPES.includes(type ?? ''))
        .map((step) => String(step.with?.['workflow-id']));

      expect(children.filter((id) => !ALLOWED_CHILD_WORKFLOWS.includes(id))).toEqual([]);
    });

    it('uses only allowed AlertZero, Hunt and Proposals steps', () => {
      const ownTypes = steps
        .map(({ type }) => type ?? '')
        .filter((type) => OWN_STEP_TYPE.test(type));

      expect(ownTypes.filter((type) => !ALLOWED_OWN_STEP_TYPES.includes(type))).toEqual([]);
    });

    it('only reads from the Proposals API', () => {
      const writes = steps
        .filter(({ type }) => type === 'kibana.request')
        .filter((step) => String(step.with?.path ?? '').includes(PROPOSALS_API_PATH))
        .filter((step) => step.with?.method !== 'GET')
        .map(({ name }) => name);

      expect(writes).toEqual([]);
    });

    it('gives no agent step the revise tool or the skill that loads it', () => {
      const agentSteps = steps
        .filter(({ type }) => type === 'ai.agent')
        .map((step) => JSON.stringify(step));

      expect(
        agentSteps.filter((step) => step.includes(REVISE_TOOL_ID) || step.includes(REVISE_SKILL_ID))
      ).toEqual([]);
    });

    it('turns Elastic capabilities off on every agent step', () => {
      const stillOn = steps
        .filter(({ type }) => type === 'ai.agent')
        .filter((step) => !isMatch(step.with ?? {}, ELASTIC_CAPABILITIES_OFF))
        .map(({ name }) => name);

      expect(stillOn).toEqual([]);
    });

    it('gives no agent step every tool', () => {
      const withEveryTool = steps
        .filter(({ type }) => type === 'ai.agent')
        .filter((step) => isMatch(step.with ?? {}, EVERY_TOOL))
        .map(({ name }) => name);

      expect(withEveryTool).toEqual([]);
    });
  });
});
