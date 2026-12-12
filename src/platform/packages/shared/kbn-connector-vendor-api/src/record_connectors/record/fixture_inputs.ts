/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionDefinition, ConnectorSpec } from '@kbn/connector-specs';
import type { ContractCall, Emulator } from '../../emulator/fetch/emulator_types';
import type { InvalidSchemaFailure } from '../../emulator/protocols/openapi/assert_schemas_valid';
import type { RejectedResponse } from '../../emulator/engine/stored_responses';
import { InvalidSchemaError } from '../../emulator/protocols/openapi/assert_schemas_valid';
import { generateActionInputs } from './generate_action_inputs';
import type { ActionFixture, VendorApiFixtures } from '../../shared/common/fixtures';
import type { GeneratedInputs } from './generate_action_inputs';
import type { ContractContext } from '../contract/create_contract_context';
import { errorMessage } from '../../emulator/schema/error_message';

export interface BrokenAuthType {
  readonly message: string;
  /** The schemas the spec got wrong, when that is why the auth type couldn't be used. */
  readonly schemas?: readonly InvalidSchemaFailure[];
}

/** Why each auth type of a connector failed, when none of them could be used. */
export interface UnusableAuthType extends BrokenAuthType {
  readonly authType: string;
}

/**
 * Thrown when no auth type could record the connector's actions. It carries why each one failed,
 * so a drift issue can report the parts rather than parse them out of the message.
 */
export class NoUsableAuthTypeError extends Error {
  constructor(public readonly authTypes: readonly UnusableAuthType[]) {
    super(authTypes.map(({ authType, message }) => `Auth type ${authType}: ${message}`).join('\n'));
    this.name = 'NoUsableAuthTypeError';
  }
}

// Required properties only, so optional settings such as custom base URLs keep their defaults.
/** The config the fixtures set, from the first action that sets one. */
export const fixturesConfigOf = (
  fixtures: VendorApiFixtures
): Record<string, unknown> | undefined =>
  Object.values(fixtures).find((fixture) => fixture.config !== undefined)?.config;

/**
 * A config sampled from the connector's schema, with `override` merged in: the fixtures' config,
 * for a schema that refines a value beyond what can be sampled, such as a URL on the vendor's hosts.
 */
export const sampleConfig = async (
  { schema }: ConnectorSpec,
  override?: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  if (!schema) {
    return {};
  }
  const {
    inputs: [config],
  } = await generateActionInputs({ input: schema }, override);
  return (config as Record<string, unknown> | undefined) ?? {};
};

export const authTypeIdsOf = ({ auth }: ConnectorSpec): string[] =>
  auth?.types.length
    ? auth.types.map((definition) =>
        typeof definition === 'string' ? definition : definition.type
      )
    : ['none'];

// A list of overrides generates the inputs once per entry; inputs that come out the same run once.
export const generateFixtureInputs = async (
  definition: ActionDefinition,
  input: ActionFixture['input']
): Promise<GeneratedInputs> => {
  const overrides = Array.isArray(input) ? input : [input];
  const generated = await Promise.all(
    overrides.map((override) => generateActionInputs(definition, override))
  );
  const unique = new Map<string, unknown>();
  for (const candidate of generated.flatMap(({ inputs }) => inputs)) {
    unique.set(JSON.stringify(candidate), candidate);
  }
  return {
    inputs: [...unique.values()],
    rejected: generated.flatMap(({ rejected }) => rejected),
  };
};

/** One run of an action with one input under one auth type. */
type InputRun =
  | { readonly broken: BrokenAuthType }
  | {
      readonly broken?: undefined;
      /** It ran without throwing, or sent requests before it threw. */
      readonly worked: boolean;
      /** Why the run threw, when it did. */
      readonly error?: string;
      /** The vendor calls it made, without the token requests that authenticated it. */
      readonly calls: ContractCall[];
      /** It only ran without field tracking. */
      readonly untracked: boolean;
      readonly invalidOperations: Emulator['invalidOperations'];
      readonly rejectedResponses: readonly RejectedResponse[];
    };

export const runInput = async (
  contextFor: (tracked: boolean) => Promise<ContractContext>,
  action: string,
  input: unknown,
  trackFields: boolean
): Promise<InputRun> => {
  let context: ContractContext;
  try {
    context = await contextFor(trackFields);
  } catch (error) {
    // A spec whose schemas don't validate names each one; those parts are kept, so an issue can
    // table them without reading them back out of the message.
    return {
      broken: {
        message: errorMessage(error),
        ...(error instanceof InvalidSchemaError ? { schemas: error.failures } : {}),
      },
    };
  }
  const { invalidOperations } = context.emulator;
  let { emulator } = context;
  let ran = false;
  let untracked = false;
  let error: string | undefined;
  try {
    await context.runAction(action, input);
    ran = true;
  } catch (trackedError) {
    // Tracking wraps response bodies in proxies, which some handlers refuse (e.g.
    // `structuredClone`). A run that only fails with tracking is recorded without it, as an
    // untracked action.
    let plain: ContractContext | undefined;
    let plainError: unknown;
    if (trackFields) {
      try {
        plain = await contextFor(false);
        await plain.runAction(action, input);
      } catch (failure) {
        plain = undefined;
        plainError = failure;
      }
    }
    if (plain) {
      untracked = true;
      emulator = plain.emulator;
      ran = true;
    } else {
      // Once it fails without tracking too, that run's error is the action's own, and the one
      // worth reporting: the tracked run may have failed on the proxies instead.
      error = errorMessage(trackFields ? plainError : trackedError);
    }
  }
  const calls = emulator.calls.filter(({ token }) => !token);
  return {
    worked: ran || calls.length > 0,
    ...(error === undefined ? {} : { error }),
    calls,
    untracked,
    invalidOperations,
    rejectedResponses: emulator.rejectedResponses,
  };
};
