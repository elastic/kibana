/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Document } from 'yaml';
import { isNode, LineCounter, visit } from 'yaml';
import { getPathFromAncestors } from '@kbn/workflows/common/utils/yaml';
import { analyzeSecretsInText } from './secret_templates';
import { buildWorkflowLookup } from '../../yaml/build_workflow_lookup';
import type { StepInfo } from '../../yaml/build_workflow_lookup';

/**
 * The types of the steps that may use secrets, in their `with`. Allowing another one is one line
 * here, as long as the execution engine renders its input with the secrets, which is the case of
 * every connector step.
 */
export const STEP_TYPES_THAT_CAN_USE_SECRETS: readonly string[] = ['http'];

export const canStepUseSecrets = (stepType: string): boolean =>
  STEP_TYPES_THAT_CAN_USE_SECRETS.includes(stepType);

/** The keys from the root of the workflow to a value, as in the YAML document. */
export type WorkflowValuePath = ReadonlyArray<string | number>;

export type SecretUsePlace =
  /** The `with` of a step. */
  | { readonly kind: 'step-input'; readonly stepName: string; readonly stepType: string }
  /** Any other field of a step. */
  | { readonly kind: 'step-field'; readonly stepName: string; readonly stepType: string }
  /** A section of the workflow, such as `consts`. */
  | { readonly kind: 'section'; readonly section: string };

/**
 * Why a text may not use secrets: they are used in the wrong place, under a YAML anchor, or not as
 * they are.
 */
export type SecretUseProblem = 'misplaced' | 'anchored' | 'transformed';

/** A text of the workflow that uses secrets. */
export interface SecretUse {
  readonly path: WorkflowValuePath;
  /** Where the text is in the YAML source. */
  readonly range: { readonly start: number; readonly end: number };
  /** The names written as `secrets.<name>`. A computed name is not one. */
  readonly names: readonly string[];
  readonly place: SecretUsePlace;
  /** Undefined when the text may use these secrets. */
  readonly problem?: SecretUseProblem;
}

/** What each problem means, for the user. */
export const SECRET_USE_PROBLEM_MESSAGES: Readonly<Record<SecretUseProblem, string>> = {
  misplaced: `Secrets can only be used in the inputs of ${new Intl.ListFormat('en').format(
    STEP_TYPES_THAT_CAN_USE_SECRETS
  )} steps.`,
  anchored:
    'Secrets cannot be used in a value marked with a YAML anchor (&name), which an alias can repeat anywhere.',
  transformed:
    'Secrets can only be used as they are, without filters or other expressions, in a text with no {% %} tag.',
};

const describePlace = (place: SecretUsePlace): string => {
  switch (place.kind) {
    case 'step-input':
      return `step "${place.stepName}" (${place.stepType})`;
    case 'step-field':
      return `step "${place.stepName}", outside its inputs`;
    case 'section':
      return `"${place.section}"`;
  }
};

/** The problem of a use and where it is, for a message that is not shown at the use itself. */
export const describeSecretUseProblem = ({ problem, place }: SecretUse): string | undefined =>
  problem && `${SECRET_USE_PROBLEM_MESSAGES[problem]} Found in ${describePlace(place)}.`;

type StepsByPath = ReadonlyMap<string, StepInfo>;

const toKey = (path: WorkflowValuePath): string => JSON.stringify(path);

/** The innermost step that holds the value at a path, if any. */
const findStepHolding = (path: WorkflowValuePath, steps: StepsByPath): StepInfo | undefined => {
  for (let length = path.length - 1; length > 0; length--) {
    const step = steps.get(toKey(path.slice(0, length)));
    if (step) {
      return step;
    }
  }
  return undefined;
};

const placeText = ({
  path,
  isAnchored,
  transformsSecrets,
  steps,
}: {
  path: WorkflowValuePath;
  /** Whether the text is in a value marked with an anchor, `&name`. */
  isAnchored: boolean;
  /** Whether the text does anything with its secrets other than writing them out. */
  transformsSecrets: boolean;
  steps: StepsByPath;
}): Pick<SecretUse, 'place' | 'problem'> => {
  const step = findStepHolding(path, steps);
  if (!step) {
    return { place: { kind: 'section', section: String(path[0]) }, problem: 'misplaced' };
  }
  const { stepId: stepName, stepType } = step;
  if (path[step.path.length] !== 'with') {
    return { place: { kind: 'step-field', stepName, stepType }, problem: 'misplaced' };
  }
  const place: SecretUsePlace = { kind: 'step-input', stepName, stepType };
  if (!canStepUseSecrets(stepType)) {
    return { place, problem: 'misplaced' };
  }
  // An alias, `*name`, repeats the value of the anchor anywhere, where secrets may not be used.
  if (isAnchored) {
    return { place, problem: 'anchored' };
  }
  if (transformsSecrets) {
    return { place, problem: 'transformed' };
  }
  return { place };
};

/**
 * Finds every text of a workflow that uses secrets, and why it may not: a secret may only be used
 * in the `with` of a step that can use secrets, out of YAML anchors, and only as it is. The
 * document may be incomplete or not valid, as while it is written.
 */
export const findSecretUses = (document: Document): SecretUse[] => {
  const { steps } = buildWorkflowLookup(document, new LineCounter());
  const stepsByPath: StepsByPath = new Map(
    Object.values(steps).map((step) => [toKey(step.path), step])
  );
  const uses: SecretUse[] = [];
  visit(document, {
    Scalar(key, node, ancestors) {
      // Keys are not rendered.
      const secrets =
        key !== 'key' && typeof node.value === 'string'
          ? analyzeSecretsInText(node.value)
          : undefined;
      if (!secrets) {
        return;
      }
      const path = getPathFromAncestors(ancestors, node);
      const [start, end] = node.range ?? [0, 0];
      const isAnchored = [...ancestors, node].some(
        (ancestor) => isNode(ancestor) && ancestor.anchor !== undefined
      );
      uses.push({
        path,
        range: { start, end },
        names: secrets.names,
        ...placeText({
          path,
          isAnchored,
          transformsSecrets: secrets.transformsSecrets,
          steps: stepsByPath,
        }),
      });
    },
  });
  return uses;
};
