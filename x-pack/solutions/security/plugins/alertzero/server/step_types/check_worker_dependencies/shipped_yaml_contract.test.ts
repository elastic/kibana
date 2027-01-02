/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { createWorkflowLiquidEngine } from '@kbn/workflows';
import { getManagedWorkflowDefinitions } from '@kbn/workflows/managed';
import { ALERTZERO_MANAGED_WORKFLOW_OWNER_ID } from '../../../common/constants';
import { CHECK_WORKER_DEPENDENCIES_STEP_ID } from '../../../common/step_types/check_worker_dependencies';
import { WORKER_REQUIRED_DEPENDENCIES } from '../../managed_workflows/worker_dependencies';
import { ReportWorkerOutcomeStepId } from '../../../common/step_types';
import type { YamlStep } from '../report_worker_outcome/shipped_yaml_contract.test_helpers';
import { getManagedYaml } from '../report_worker_outcome/shipped_yaml_contract.test_helpers';

/**
 * The guard lives in each dependent Worker's top-level per-space workflow and nowhere else: a
 * child that carried it would record a second failed run per tick, and the step refuses to run
 * outside a Worker's own top-level execution.
 */

const topLevelSteps = (workflowId: string): YamlStep[] =>
  (parse(getManagedYaml(workflowId)) as { steps: YamlStep[] }).steps;

const liquid = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
const guardPasses = (step: YamlStep, missing: string[]): boolean =>
  liquid.evalValueSync(step.if?.trim().slice(3, -2).trim() ?? 'true', {
    steps: { check_worker_dependencies: { output: { missing } } },
  }) === true;

const workersWithDependencies = Object.keys(WORKER_REQUIRED_DEPENDENCIES);

describe('shipped Worker dependency guard', () => {
  describe.each(workersWithDependencies)('%s', (workerId) => {
    const steps = topLevelSteps(workerId);
    const [check, report, fail] = steps;

    it('starts with the three guard steps, which report blocked and fail only when something is missing', () => {
      expect([check, report, fail].map(({ name, type }) => [name, type])).toEqual([
        ['check_worker_dependencies', CHECK_WORKER_DEPENDENCIES_STEP_ID],
        ['report_worker_blocked', ReportWorkerOutcomeStepId],
        ['fail_dependency_missing', 'workflow.fail'],
      ]);
      expect(check.with).toEqual({ worker_id: workerId });
      expect(report.with).toEqual({
        event: 'worker_run_completed',
        run_outcome: 'blocked_precondition',
        degraded_reason: 'dependency_unavailable',
      });
      // A failed best-effort report must not stop the run from failing on the dependency.
      expect(report['on-failure']).toEqual({ continue: true });
      expect(fail.with?.message).toBe('{{ steps.check_worker_dependencies.output.message }}');
      for (const step of [report, fail]) {
        expect([guardPasses(step, ['context_engine']), guardPasses(step, [])]).toEqual([
          true,
          false,
        ]);
      }
    });
  });

  it('is in no workflow other than the top-level one of a Worker with registered dependencies', () => {
    const withGuard = getManagedWorkflowDefinitions()
      .filter(({ pluginId }) => pluginId === ALERTZERO_MANAGED_WORKFLOW_OWNER_ID)
      .map(({ id }) => id)
      .filter((id) => getManagedYaml(id).includes(CHECK_WORKER_DEPENDENCIES_STEP_ID));

    expect(withGuard.sort()).toEqual([...workersWithDependencies].sort());
  });
});
