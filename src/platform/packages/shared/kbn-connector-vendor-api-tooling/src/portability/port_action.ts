/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { isActionSupportedForAuthType } from '@kbn/connector-specs';
import type { PortConfig } from './connector_config';
import { classifyReason } from './classify_reason';
import { fail, NotPortable } from './not_portable';
import type { SampledObject } from './placeholders';
import { Placeholders, sample } from './placeholders';
import type { HandlerRun } from './run_handler';
import { runHandler } from './run_handler';
import type { DeclarativeSchema } from './schema_to_declarative';
import { toDeclarative, toJsonSchema } from './schema_to_declarative';
import type { AuthRewrite } from './secret_auth';
import { withoutSecretAuth } from './secret_auth';
import type { DeclarativeRequest } from './to_request';
import { toRequest } from './to_request';
import type { ResponseMapping } from './to_response';
import { toResponse } from './to_response';

export interface DeclarativeAction {
  description?: string;
  isTool?: boolean;
  scope: string;
  input: DeclarativeSchema;
  request: DeclarativeRequest;
}

/** An action the declarative format can express. */
export interface PortedAction {
  readonly declarative: DeclarativeAction;
  /** What the declarative input can't keep of Kibana's checks. */
  readonly loosened: string[];
  /** The handler returns something other than the response data. */
  readonly reshaped: boolean;
  /** The auth types under which the handler applies auth itself. */
  readonly ownAuth: string[];
  /** The config URL field the request starts from. */
  readonly baseUrlField: string | undefined;
  /** The api_key_query or api_key_header auth the handler's own auth stands for. */
  readonly authRewrite: AuthRewrite | undefined;
  /** What the handler says when it refuses one of the connector's auth types. */
  readonly authRefusal: string | undefined;
}

type AnyAction = ConnectorSpec['actions'][string];

const dropInput = (input: DeclarativeSchema, inputPath: string): void => {
  const segments = inputPath.split('.').slice(1);
  let parent: DeclarativeSchema | undefined = input;
  for (const segment of segments.slice(0, -1)) {
    parent = parent?.properties?.[segment];
  }
  const last = segments[segments.length - 1];
  if (parent?.properties?.[last]) {
    delete parent.properties[last];
    parent.required = parent.required?.filter((name) => name !== last);
    if (parent.required?.length === 0) {
      delete parent.required;
    }
  }
};

const collectBooleans = (schema: DeclarativeSchema, templatePath: string, out: string[]): void => {
  if (schema.type === 'boolean') {
    out.push(templatePath);
  }
  Object.entries(schema.properties ?? {}).forEach(([key, nested]) =>
    collectBooleans(nested, `${templatePath}.${key}`, out)
  );
};

/**
 * Runs an action's handler with placeholder inputs, as every auth type, once with every input, once
 * with only the required ones and once per boolean with that one false, and builds the declarative
 * action from what it requests.
 */
export const portAction = async (
  action: AnyAction,
  config: PortConfig,
  staticHeaders: Record<string, string>,
  authTypes: readonly string[]
): Promise<PortedAction> => {
  const loosened: string[] = [];
  const rawInput = toJsonSchema(action.input);
  const input = toDeclarative(rawInput, rawInput, 'input', loosened);
  if (input.type !== 'object') {
    fail("its input isn't an object", 'input_constraint');
  }
  if (input.additionalProperties === undefined) {
    input.additionalProperties = false;
  }
  // Each run makes the same placeholders, in the same order, after the config's.
  const runOnce = async (
    mode: { requiredOnly: boolean; falseAt?: string },
    authType: string
  ): Promise<{
    run: HandlerRun;
    context: { placeholders: Placeholders; objects: SampledObject[] };
  }> => {
    const placeholders = new Placeholders();
    placeholders.counter = 1000;
    for (const [token, templatePath] of config.tokens) {
      placeholders.byToken.set(token, templatePath);
    }
    const objects: SampledObject[] = [];
    const value = sample(input, 'input', placeholders, mode, objects);
    const run = await runHandler(action.handler as never, {
      input: value,
      config: structuredClone(config.values),
      authType,
    });
    return { run, context: { placeholders, objects } };
  };
  // The auth types the action supports, under which the handler leaves auth to the auth type or
  // applies it itself. A handler that refuses an auth type with a message, as Rootly's REST actions
  // do an alert source secret, doesn't take the action down while another auth type works.
  const supported = authTypes.filter((type) => isActionSupportedForAuthType(action, type));
  const candidates = supported.length > 0 ? supported : authTypes;
  const accepted: string[] = [];
  const ownAuth: string[] = [];
  let refusal: NotPortable | undefined;
  for (const candidate of candidates) {
    try {
      accepted.push(candidate);
      if ((await runOnce({ requiredOnly: false }, candidate)).run.ownAuth) {
        ownAuth.push(candidate);
      }
    } catch (error) {
      if (
        !(error instanceof NotPortable) ||
        classifyReason(error.message) !== 'auth_check_message'
      ) {
        throw error;
      }
      accepted.pop();
      refusal ??= error;
    }
  }
  if (accepted.length === 0 && refusal) {
    throw refusal;
  }
  const clean = accepted.find((type) => !ownAuth.includes(type));
  const authType = clean ?? accepted[0];
  let authRewrite: AuthRewrite | undefined;
  if (clean === undefined) {
    authRewrite = withoutSecretAuth(
      (await runOnce({ requiredOnly: false }, authType)).run.call
    )?.auth;
    if (!authRewrite) {
      fail(
        `it applies auth itself, from the secrets, for every auth type (${accepted.join(', ')})`,
        'custom_auth'
      );
    }
  }
  const runAs = async (mode: { requiredOnly: boolean; falseAt?: string }) => {
    const result = await runOnce(mode, authType);
    if (authRewrite) {
      const rewritten = withoutSecretAuth(result.run.call);
      if (!rewritten || JSON.stringify(rewritten.auth) !== JSON.stringify(authRewrite)) {
        return fail('it applies auth itself, differently for some inputs', 'custom_auth');
      }
      result.run = { ...result.run, call: rewritten.call };
    }
    return result;
  };
  const full = await runAs({ requiredOnly: false });
  const minimal = await runAs({ requiredOnly: true });
  const booleanPaths: string[] = [];
  collectBooleans(input, 'input', booleanPaths);
  // One run per boolean, with only that one false. The runs make the same placeholders, in the
  // same order.
  const flipped: Array<{ booleanPath: string; run: HandlerRun }> = [];
  for (const booleanPath of booleanPaths) {
    flipped.push({
      booleanPath,
      run: (await runAs({ requiredOnly: false, falseAt: booleanPath })).run,
    });
  }
  config.currentBaseField = undefined;
  const { request, dropped } = toRequest(
    { full: full.run, minimal: minimal.run, flipped },
    full.context,
    config
  );
  const baseUrlField = config.currentBaseField;
  for (const [header, value] of Object.entries(staticHeaders)) {
    request.headers ??= {};
    const names = Object.keys(request.headers).map((existing) => existing.toLowerCase());
    if (!names.includes(header.toLowerCase())) {
      request.headers[header] = value;
    }
  }
  // Inputs replaced by their config field are left out of the input.
  for (const { input: inputPath } of dropped) {
    dropInput(input, inputPath);
  }
  const droppedPattern =
    dropped.map(({ input: inputPath }) => `${inputPath.replace(/\./g, '\\.')}\\??\\s`).join('|') ||
    '(?!)';
  if (new RegExp(droppedPattern).test(JSON.stringify(request))) {
    fail(
      'it sends an input that overrides a config field in the URL elsewhere too',
      'multiple_urls'
    );
  }
  const { response, reshaped }: { response?: ResponseMapping; reshaped: boolean } = toResponse(
    full.run.output
  );
  if (response) {
    request.response = { ...response };
  }
  const declarative: DeclarativeAction = {
    ...(action.description && { description: action.description }),
    ...(action.isTool !== undefined && { isTool: action.isTool }),
    scope: action.scope ?? 'read',
    input,
    request,
  };
  return {
    declarative,
    loosened: [
      ...loosened,
      ...dropped.map(
        ({ input: inputPath, config: configPath }) =>
          `${inputPath}: left out, the URL takes ${configPath}, which it overrides in Kibana`
      ),
    ],
    reshaped,
    ownAuth: authRewrite ? [] : ownAuth,
    baseUrlField,
    authRewrite,
    authRefusal: refusal?.message,
  };
};
