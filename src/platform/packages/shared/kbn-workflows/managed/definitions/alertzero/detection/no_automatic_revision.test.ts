/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
  ALERTZERO_RULE_CREATION_WORKFLOW,
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
} from '..';
import { allSteps, stepsOf } from '../worker_reports.test_helpers';

/**
 * The dashboard reads `revision` above 1 on a decision these reviews report as an edit in chat,
 * which holds only while their workflows never revise a proposal themselves.
 */

const WORKFLOWS = [
  ['tuning_review.yaml', ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW],
  ['coverage_review.yaml', ALERTZERO_COVERAGE_REVIEW_WORKFLOW],
  ['coverage_rule_creation.yaml', ALERTZERO_RULE_CREATION_WORKFLOW],
] as const;

/** Child workflows checked to create or read proposals without revising one. */
const REVIEWED_CHILD_WORKFLOWS = [
  'system-alertzero-journal-note',
  'system-create-alertzero-proposal',
  'system-security-rule-creation',
  'system-security-rule-preview',
];

const OWN_STEP_TYPE = /^(alertzero|hunt|proposals)\./;
const ALLOWED_OWN_STEP_TYPES = ['alertzero.reportWorkerOutcome'];
const PROPOSALS_API_PATH = '/internal/proposals';
const REVISE_TOOL_ID = 'platform.proposals.revise';

describe('Detection Watch reviews never revise a proposal themselves', () => {
  describe.each(WORKFLOWS)('%s', (_file, definition) => {
    const steps = allSteps(stepsOf(definition));

    it('runs only child workflows checked not to revise', () => {
      const children = steps
        .filter(({ type }) => type === 'workflow.execute')
        .map((step) => String(step.with?.['workflow-id']));

      expect(children.filter((id) => !REVIEWED_CHILD_WORKFLOWS.includes(id))).toEqual([]);
    });

    it('uses no AlertZero, Hunt or Proposals step type that could revise', () => {
      const ownTypes = steps
        .map(({ type }) => type ?? '')
        .filter((type) => OWN_STEP_TYPE.test(type));

      expect(ownTypes.filter((type) => !ALLOWED_OWN_STEP_TYPES.includes(type))).toEqual([]);
    });

    it('sends no request to the Proposals API, which revises and reopens proposals', () => {
      const paths = steps
        .filter(({ type }) => type === 'kibana.request')
        .map((step) => String(step.with?.path ?? ''));

      expect(paths.filter((path) => path.includes(PROPOSALS_API_PATH))).toEqual([]);
    });

    it('gives no agent step the revise tool', () => {
      const agentSteps = steps
        .filter(({ type }) => type === 'ai.agent')
        .map((step) => JSON.stringify(step));

      expect(agentSteps.filter((step) => step.includes(REVISE_TOOL_ID))).toEqual([]);
    });
  });
});
