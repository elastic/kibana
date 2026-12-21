/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getIfGuardStepId } from './if_guard_step_id';
import { convertToWorkflowGraph } from '../graph/build_execution_graph/build_execution_graph';
import type { WorkflowYaml } from '../spec/schema';

describe('getIfGuardStepId', () => {
  it('names the if zone the graph builder wraps around a step with an `if:` guard', () => {
    const graph = convertToWorkflowGraph({
      steps: [{ name: 'gated', type: 'console', if: 'false', with: { message: 'hi' } }],
    } as unknown as WorkflowYaml);

    const guardStepIds = graph
      .nodes()
      .map((nodeId) => graph.node(nodeId).stepId)
      .filter((stepId) => stepId !== 'gated');

    expect(guardStepIds.length).toBeGreaterThan(0);
    expect(new Set(guardStepIds)).toEqual(new Set([getIfGuardStepId('gated')]));
  });
});
