/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { errorMessage } from '../emulator/schema/error_message';
import { classifyReason } from './classify_reason';
import type { PortConfig } from './connector_config';
import { configOf } from './connector_config';
import { NotPortable } from './not_portable';
import type { PortedAction } from './port_action';
import { portAction } from './port_action';
import type { PortabilityReasonCode } from './portability_codes';
import { Placeholders, sample } from './placeholders';
import { runHandler } from './run_handler';
import { toDeclarative, toJsonSchema } from './schema_to_declarative';

/** Why an action is left out, and its code when the porter decided it itself. */
export interface Skipped {
  readonly reason: string;
  readonly code?: PortabilityReasonCode;
}

export interface RecordedActions {
  readonly config: PortConfig;
  readonly actions: Record<string, PortedAction>;
  readonly skippedActions: Record<string, Skipped>;
}

type Actions = ConnectorSpec['actions'];

/** The host a handler sends an action to, with the config given, or undefined when it fails. */
const originOf = async (
  action: Actions[string],
  values: Record<string, unknown>,
  authType: string,
  digits: boolean
): Promise<string | undefined> => {
  try {
    const raw = toJsonSchema(action.input);
    const placeholders = new Placeholders();
    placeholders.counter = 1000;
    placeholders.digits = digits;
    const input = sample(
      toDeclarative(raw, raw, 'input', []),
      'input',
      placeholders,
      { requiredOnly: false },
      []
    );
    const { call } = await runHandler(action.handler as never, {
      input,
      config: structuredClone(values),
      authType,
    });
    return new URL(call.url).origin;
  } catch {
    return undefined;
  }
};

/**
 * A config field with a default that the host depends on, such as a region or a site: changing
 * it changes the host, or makes the handler fail.
 */
const findDerivedOrigin = async (
  actions: Actions,
  config: PortConfig,
  authType: string,
  digits: boolean
): Promise<void> => {
  const derived: string[] = [];
  for (const [field, variant] of Object.entries(config.variants)) {
    for (const action of Object.values(actions)) {
      const origin = await originOf(action, config.values, authType, digits);
      if (origin === undefined) {
        continue;
      }
      const changed = await originOf(
        action,
        { ...config.values, [field]: variant },
        authType,
        digits
      );
      if (changed !== origin) {
        derived.push(field);
        config.derivedOrigin = origin;
      }
      break;
    }
  }
  config.derivedFields = derived;
};

/** Records every action of a spec, with placeholders of one kind. */
export const recordActions = async (
  spec: ConnectorSpec,
  authTypes: readonly string[],
  staticHeaders: Record<string, string>,
  digits: boolean
): Promise<RecordedActions> => {
  const placeholders = new Placeholders();
  placeholders.digits = digits;
  const config = configOf(spec, placeholders);
  await findDerivedOrigin(spec.actions, config, authTypes[0], digits);
  const actions: Record<string, PortedAction> = {};
  const skippedActions: Record<string, Skipped> = {};
  for (const [name, action] of Object.entries(spec.actions)) {
    try {
      actions[name] = await portAction(action, config, staticHeaders, authTypes);
    } catch (error) {
      if (error instanceof NotPortable) {
        skippedActions[name] = { reason: error.message, code: error.code };
      } else {
        const failed = `the recording failed: ${errorMessage(error).split('\n')[0]}`;
        skippedActions[name] = { reason: failed, code: classifyReason(failed) };
      }
    }
  }
  return { config, actions, skippedActions };
};
