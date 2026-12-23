/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isStep, LoopStepTypes, visitStepChildSlots } from '@kbn/workflows';

const LOOP_STEP_TYPES: ReadonlySet<string> = new Set(LoopStepTypes);

/**
 * True when the step named `stepName` runs inside the body of a `foreach` or `while`, at any
 * depth: the engine accepts Break and Continue under any enclosing loop. With `includeOwnBody`,
 * a step that is itself a loop counts too, for a step inserted into its body.
 */
export const isInLoopBody = (
  steps: unknown,
  stepName: string,
  { includeOwnBody = false }: { includeOwnBody?: boolean } = {}
): boolean => {
  const visit = (list: unknown, insideLoop: boolean): boolean | undefined => {
    if (!Array.isArray(list)) return undefined;
    for (const step of list.filter(isStep)) {
      if (step.name === stepName) {
        return insideLoop || (includeOwnBody && LOOP_STEP_TYPES.has(step.type));
      }
      let found: boolean | undefined;
      visitStepChildSlots(step, ({ kind }, children) => {
        if (found !== undefined) return;
        found = visit(children, insideLoop || (LOOP_STEP_TYPES.has(step.type) && kind === 'steps'));
      });
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return visit(steps, false) ?? false;
};
