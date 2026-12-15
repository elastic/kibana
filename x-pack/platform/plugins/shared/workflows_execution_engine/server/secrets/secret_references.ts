/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stripNestedStepContentForComparison, visitNestedSteps } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows';
import {
  findReferencedSecretNames,
  usesSecrets,
  usesSecretsAsTheyAre,
} from './find_referenced_secret_names';
import type { WorkflowTemplatingEngine } from '../templating_engine';

/**
 * The types of the steps that may use secrets. Allowing another one is one line here, as long as
 * `ConnectorStepImpl` runs it, which is the case of every connector step. Any other kind of step
 * must also render its input with the secrets.
 */
export const STEP_TYPES_THAT_CAN_USE_SECRETS: readonly string[] = ['http'];

export const canStepUseSecrets = (stepType: string): boolean =>
  STEP_TYPES_THAT_CAN_USE_SECRETS.includes(stepType);

export interface SecretReferences {
  /** The names referenced in the inputs of the steps that may use secrets. */
  readonly names: string[];
  /** Where secrets are referenced and may not be, to tell the user. */
  readonly misplaced: string[];
  /** The steps that transform a secret instead of using it as it is. */
  readonly transformed: string[];
}

/**
 * Finds the secrets a workflow references: the ones in the `with` of an allowed step, the places
 * that reference one without being allowed to (another type of step, any other field of a step,
 * a section like `consts`), and the steps that transform a secret instead of using it as it is.
 */
export const findSecretReferences = ({
  definition,
  templatingEngine,
}: {
  definition: WorkflowYaml;
  templatingEngine: WorkflowTemplatingEngine;
}): SecretReferences => {
  const names = new Set<string>();
  const misplaced: string[] = [];
  const transformed: string[] = [];
  const find = (template: unknown) => findReferencedSecretNames({ template, templatingEngine });
  const hasSecrets = (template: unknown) => usesSecrets({ template, templatingEngine });

  const { steps, settings, ...sections } = definition;
  const onFailure = settings?.['on-failure'];

  visitNestedSteps([...steps, ...(onFailure?.fallback ?? [])], ({ step, name }) => {
    // A container step is looked at without the steps inside it, which are visited on their own.
    const { with: input, ...otherFields }: Record<string, unknown> =
      stripNestedStepContentForComparison(step);
    if (hasSecrets(input)) {
      if (!canStepUseSecrets(step.type)) {
        misplaced.push(`step "${name}" (${step.type})`);
      } else if (!usesSecretsAsTheyAre({ template: input, templatingEngine })) {
        transformed.push(`step "${name}"`);
      } else {
        find(input).forEach((secretName) => names.add(secretName));
      }
    }
    if (hasSecrets(otherFields)) {
      misplaced.push(`step "${name}", outside its inputs`);
    }
  });

  // The fallback steps of the workflow were visited with the other steps.
  const settingsOutsideSteps = settings && {
    ...settings,
    'on-failure': onFailure && { ...onFailure, fallback: undefined },
  };
  Object.entries({ ...sections, settings: settingsOutsideSteps }).forEach(([section, value]) => {
    if (hasSecrets(value)) {
      misplaced.push(`"${section}"`);
    }
  });

  return { names: [...names], misplaced, transformed };
};
