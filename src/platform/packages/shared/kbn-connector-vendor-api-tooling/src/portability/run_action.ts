/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { PortConfig } from './connector_config';
import type { SampledObject, SampleMode } from './placeholders';
import { Placeholders, sample } from './placeholders';
import type { HandlerRun } from './run_handler';
import { runHandler } from './run_handler';
import type { DeclarativeSchema } from './schema_to_declarative';
import type { TemplateContext } from './templatize';

export interface ActionRunOptions {
  /** The action's input, as `toDeclarative` gives it. */
  readonly input: DeclarativeSchema;
  /** The config values to run with, and the placeholder tokens they hold. */
  readonly config: Pick<PortConfig, 'values' | 'tokens'>;
  readonly mode: SampleMode;
  readonly authType: string;
  /** Make string placeholders of digits, for handlers that check the shape of what they get. */
  readonly digits: boolean;
  /** See `HandlerRunOptions`. */
  readonly runStart?: number;
}

// Input placeholders are counted from here, so they differ from the config's.
const FIRST_INPUT_PLACEHOLDER = 1000;

/**
 * Runs an action's handler once, with placeholders for its input, and gives what maps them back to
 * templates. Each run makes the same placeholders, in the same order, after the config's.
 */
export const runAction = async (
  { handler }: ConnectorSpec['actions'][string],
  { input, config, mode, authType, digits, runStart }: ActionRunOptions
): Promise<{ run: HandlerRun; context: TemplateContext; input: unknown }> => {
  const placeholders = new Placeholders();
  placeholders.counter = FIRST_INPUT_PLACEHOLDER;
  placeholders.digits = digits;
  for (const [token, templatePath] of config.tokens) {
    placeholders.byToken.set(token, templatePath);
  }
  const objects: SampledObject[] = [];
  const value = sample(input, 'input', placeholders, mode, objects);
  const given = structuredClone(value);
  const run = await runHandler(handler as never, {
    input: value,
    config: structuredClone(config.values),
    authType,
    runStart,
  });
  return { run, context: { placeholders, objects }, input: given };
};
