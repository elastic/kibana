/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SECURITY_ALERT_ANALYSIS_WORKFLOW } from '.';
import {
  compareWorkflowSteps,
  formatStepParityReport,
  type RewrittenStep,
} from './workflow_step_parity.test_helpers';

interface AlertAnalysisCopy {
  /** Shown in the test name. */
  label: string;
  /** Returns the YAML of the copy. */
  getYaml: () => string;
  /** The steps of the original that the copy removes. The reviewer approves this list. */
  approvedRemoved: string[];
  /** The steps that the copy rewrites. The reviewer approves this list. */
  approvedRewritten: RewrittenStep[];
}

/**
 * Every copy of the alert analysis workflow registers itself here. The test makes each copy a
 * removal that a reviewer can check: every step that a copy keeps is identical to the original,
 * the copy adds no step, and the removed and rewritten steps match the approved lists.
 *
 * PR 2 (AlertZero Alert Triage copy) and PR 3 (workflow library copy) add their entry.
 */
const ALERT_ANALYSIS_COPIES: AlertAnalysisCopy[] = [];

describe('alert analysis workflow copies', () => {
  it('reports no difference between the original and itself', () => {
    const { yaml } = SECURITY_ALERT_ANALYSIS_WORKFLOW;
    const report = compareWorkflowSteps(yaml, yaml);
    expect({ ...report, identicalCount: undefined }).toEqual({
      removed: [],
      rewritten: [],
      added: [],
      moved: [],
      reordered: [],
      identicalCount: undefined,
    });
  });

  ALERT_ANALYSIS_COPIES.forEach(({ label, getYaml, approvedRemoved, approvedRewritten }) => {
    it(`${label} only removes or rewrites the approved steps of the original`, () => {
      const report = compareWorkflowSteps(SECURITY_ALERT_ANALYSIS_WORKFLOW.yaml, getYaml());
      const message = formatStepParityReport(report);

      expect({ added: report.added, message }).toEqual({ added: [], message });
      expect({ moved: report.moved, message }).toEqual({ moved: [], message });
      expect({ reordered: report.reordered, message }).toEqual({ reordered: [], message });
      expect({ removed: [...report.removed].sort(), message }).toEqual({
        removed: [...approvedRemoved].sort(),
        message,
      });
      expect({ rewritten: report.rewritten, message }).toEqual({
        rewritten: approvedRewritten,
        message,
      });
    });
  });
});
