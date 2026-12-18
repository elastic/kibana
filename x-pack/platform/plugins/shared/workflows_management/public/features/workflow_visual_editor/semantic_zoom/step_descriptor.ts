/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step, WorkflowYaml } from '@kbn/workflows';
import { getBuiltInStepDefinition, visitStepChildSlots } from '@kbn/workflows';
import { hashString } from './hash_string';

const MAX_DESCRIPTION_LENGTH = 120;
const MAX_VALUE_LENGTH = 80;
const MAX_PARAMS = 8;

export interface StepDescriptor {
  readonly stepName: string;
  /** Stable for the same text, so an unedited step is never tagged twice. */
  readonly key: string;
  /** One line the model reads for the step. */
  readonly text: string;
}

const readable = (name: string): string => name.replace(/[_\-.]+/g, ' ').trim();

const describeParams = (step: Step): string => {
  const params = (step as { with?: unknown }).with;
  if (params === null || typeof params !== 'object' || Array.isArray(params)) return '';
  return Object.entries(params as Record<string, unknown>)
    .slice(0, MAX_PARAMS)
    .map(([key, value]) =>
      (typeof value === 'string' || typeof value === 'number') &&
      String(value).length <= MAX_VALUE_LENGTH
        ? `${key}=${value}`
        : key
    )
    .join(', ');
};

export const describeStep = (step: Step, parent?: Step): StepDescriptor => {
  const catalogDescription = getBuiltInStepDefinition(step.type)?.description ?? '';
  const parts = [
    readable(step.name),
    `type ${step.type}`,
    catalogDescription && catalogDescription.slice(0, MAX_DESCRIPTION_LENGTH),
    describeParams(step) && `with ${describeParams(step)}`,
    parent && `inside ${parent.type} ${readable(parent.name)}`,
  ].filter(Boolean);
  const text = parts.join(' | ');
  return { stepName: step.name, key: hashString(text), text };
};

/** A descriptor for every step in the workflow, at any depth, in document order. */
export const describeWorkflowSteps = (workflow: WorkflowYaml | undefined): StepDescriptor[] => {
  const descriptors: StepDescriptor[] = [];
  const walk = (steps: ReadonlyArray<Step>, parent?: Step): void => {
    for (const step of steps) {
      descriptors.push(describeStep(step, parent));
      visitStepChildSlots(step, (_slot, children) => walk(children, step));
    }
  };
  walk((workflow?.steps ?? []) as ReadonlyArray<Step>);
  return descriptors;
};
