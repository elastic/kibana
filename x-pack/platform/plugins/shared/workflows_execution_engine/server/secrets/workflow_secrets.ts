/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDocument } from 'yaml';
import type { KibanaRequest } from '@kbn/core/server';
import {
  SECRET_NAME_MAX_LENGTH,
  SecretsUnavailableError,
  SecretValidationError,
} from '@kbn/secrets';
import type {
  ResolvedSecrets,
  SecretsPluginStart,
  SecretsResolver,
} from '@kbn/secrets-plugin/server';
import type { EsWorkflowExecution, WorkflowRepository } from '@kbn/workflows';
import { findSecretUses, STEP_TYPES_THAT_CAN_USE_SECRETS } from '@kbn/workflows-yaml';
import type { SecretUse, SecretUsePlace, SecretUseProblem } from '@kbn/workflows-yaml';
import { findReferencedSecrets, usesSecrets } from './referenced_secrets';
import { createSecretScrubber } from './secret_scrubber';
import type { SecretScrubber } from './secret_scrubber';
import { WORKFLOW_SERVICE_ACCOUNT_TYPE } from '../service_account_execution';

/** The values of the secrets a workflow references, for one task run. They are never stored. */
export interface WorkflowSecrets {
  readonly values: ReadonlyMap<string, string>;
  /** Removes these values from anything the run stores or logs. */
  readonly scrubber: SecretScrubber;
}

/**
 * Thrown when a run cannot get the secrets its workflow references. The message names secrets and
 * never contains a value, and it is shown to the user as the reason the run failed.
 */
export class WorkflowSecretsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkflowSecretsError';
  }
}

// The id of this plugin in kibana.jsonc. Core records it as the `plugin_id` of the workloads of the
// service accounts of a plugin, and a plugin cannot read its own id at run time.
const PLUGIN_ID = 'workflowsExecutionEngine';

// A name comes from the workflow as written, so it can be of any length until it is validated.
const shorten = (name: string): string =>
  name.length > SECRET_NAME_MAX_LENGTH ? `${name.slice(0, SECRET_NAME_MAX_LENGTH)}…` : name;

const quote = (names: readonly string[]): string =>
  names.map((name) => `"${shorten(name)}"`).join(', ');

const describeProblems = ({ missing, unreadable, invalid }: ResolvedSecrets): string[] => {
  const problems: string[] = [];
  if (invalid.length > 0) {
    problems.push(
      `Not valid secret names: ${quote(invalid)}. A secret name has at most ${SECRET_NAME_MAX_LENGTH} characters, starts with a lowercase letter or an underscore and contains only lowercase letters, digits and underscores.`
    );
  }
  if (missing.length > 0) {
    problems.push(
      `Secrets not found in this space: ${quote(missing)}. Create them, or check the spelling of the names.`
    );
  }
  if (unreadable.length > 0) {
    const names = unreadable.map(({ name }) => name);
    problems.push(
      `The value of ${quote(names)} cannot be read: it no longer decrypts. Enter it again.`
    );
  }
  return problems;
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

const MISUSE_MESSAGES: Readonly<Record<SecretUseProblem, string>> = {
  misplaced: `Secrets can only be used in the inputs of ${new Intl.ListFormat('en').format(
    STEP_TYPES_THAT_CAN_USE_SECRETS
  )} steps. They are used in`,
  anchored:
    'Secrets cannot be used in a value marked with a YAML anchor (&name), which an alias can repeat anywhere. They are used in',
  transformed:
    'Secrets can only be used as they are, without filters or other expressions, in a text with no {% %} tag. They are transformed in',
};

// The problems are reported in this order, whatever their order in the workflow.
const MISUSES: readonly SecretUseProblem[] = ['misplaced', 'anchored', 'transformed'];

const describeMisuse = (uses: readonly SecretUse[]): string[] => {
  const placesByProblem = new Map<SecretUseProblem, Set<string>>();
  uses.forEach(({ problem, place }) => {
    if (problem) {
      const places = placesByProblem.get(problem) ?? new Set<string>();
      placesByProblem.set(problem, places.add(describePlace(place)));
    }
  });
  return MISUSES.flatMap((problem) => {
    const places = placesByProblem.get(problem);
    return places ? [`${MISUSE_MESSAGES[problem]}: ${[...places].join('; ')}.`] : [];
  });
};

/**
 * Gets the value of every named secret before the first step runs, so that a run does not start
 * when it could not finish, and the scrubber knows every value from the start. Returns
 * `undefined` when there are no names. Throws `WorkflowSecretsError`, naming every problem at once.
 */
export const prepareWorkflowSecrets = async ({
  names,
  resolver,
  isGlobalWorkflow,
}: {
  names: readonly string[];
  resolver: SecretsResolver;
  /** Only called when there are names. */
  isGlobalWorkflow: () => Promise<boolean>;
}): Promise<WorkflowSecrets | undefined> => {
  if (names.length === 0) {
    return undefined;
  }
  // A secret belongs to one space, and a global workflow runs in whichever space invokes it.
  if (await isGlobalWorkflow()) {
    throw new WorkflowSecretsError(
      `Workflows shared across all spaces cannot use secrets (${quote(names)}), because each secret belongs to a single space.`
    );
  }

  const resolved = await resolver.resolve({ names }).catch((error: unknown) => {
    throw error instanceof SecretsUnavailableError || error instanceof SecretValidationError
      ? new WorkflowSecretsError(error.message)
      : error;
  });
  const problems = describeProblems(resolved);
  if (problems.length > 0) {
    throw new WorkflowSecretsError(problems.join(' '));
  }

  const scrubber = createSecretScrubber();
  resolved.values.forEach((value, name) => scrubber.add({ value, name }));
  return { values: resolved.values, scrubber };
};

/**
 * The secrets the workflow of a run references, read for this task run, or `undefined` when it
 * references none. Throws like `prepareWorkflowSecrets`.
 */
export const loadWorkflowSecrets = async ({
  execution: { id, workflowId, spaceId, workflowDefinition, yaml, isTestRun, context },
  request,
  secretsStart,
  workflowRepository,
}: {
  execution: Pick<
    EsWorkflowExecution,
    'id' | 'workflowId' | 'spaceId' | 'workflowDefinition' | 'yaml' | 'isTestRun' | 'context'
  >;
  request: KibanaRequest;
  /** Undefined when the secrets plugin is not enabled. */
  secretsStart: SecretsPluginStart | undefined;
  workflowRepository: Pick<WorkflowRepository, 'isGlobalWorkflowRealtime'>;
}): Promise<WorkflowSecrets | undefined> => {
  // When the secrets plugin is disabled, workflow runs behave identically to before secrets existed.
  if (!secretsStart) {
    return undefined;
  }
  // Almost every run of every workflow takes this exit, so it must cost nothing: finding names
  // means parsing the YAML and analyzing every template. The definition holds the decoded values,
  // so a YAML escape such as `\u0073ecrets` does not skip it.
  if (!usesSecrets(workflowDefinition)) {
    return undefined;
  }
  // The same rules as when the workflow is saved, on the YAML the definition was parsed from.
  const uses = findSecretUses(parseDocument(yaml));
  const misuse = describeMisuse(uses);
  if (misuse.length > 0) {
    throw new WorkflowSecretsError(misuse.join(' '));
  }
  const names = [...new Set(uses.flatMap((use) => use.names))];
  // Steps render the definition, but the rules read the YAML, and nothing keeps the two in sync.
  const rendered = findReferencedSecrets(workflowDefinition);
  const unchecked = rendered.names.filter((name) => !names.includes(name));
  if (unchecked.length > 0) {
    throw new WorkflowSecretsError(
      `The workflow of this run uses secrets that its YAML does not: ${quote(unchecked)}.`
    );
  }
  if (rendered.transformsSecrets) {
    throw new WorkflowSecretsError(
      'The workflow of this run transforms secrets that its YAML uses as they are.'
    );
  }
  if (names.length === 0) {
    return undefined;
  }
  // A breakpoint can replace the input of a step, which holds masks, and the step would run with
  // that input instead of the values.
  if (isTestRun && context?.debug?.enabled === true) {
    throw new WorkflowSecretsError(
      `Workflows that use secrets (${quote(names)}) cannot run in debug mode yet. Run them without debugging.`
    );
  }
  // The resolver reads the secrets of the space of the request. A request of another space, or one
  // that lost its space and fell back to the default one, would read the secrets of that space.
  if (request.spaceId !== spaceId) {
    throw new WorkflowSecretsError(
      `This run belongs to the space "${spaceId}", but runs in the space "${request.spaceId}", so it cannot use secrets.`
    );
  }
  return prepareWorkflowSecrets({
    names,
    resolver: secretsStart.getResolver({
      request,
      workload: {
        plugin_id: PLUGIN_ID,
        type: WORKFLOW_SERVICE_ACCOUNT_TYPE,
        id: workflowId,
        execution_id: id,
      },
    }),
    isGlobalWorkflow: () => workflowRepository.isGlobalWorkflowRealtime(workflowId),
  });
};
