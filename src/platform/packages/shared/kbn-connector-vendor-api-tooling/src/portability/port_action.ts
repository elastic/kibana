/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp, isEqual, omitBy } from 'lodash';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { isActionSupportedForAuthType } from '@kbn/connector-specs';
import type { PortConfig } from './connector_config';
import { classifyReason } from './classify_reason';
import { normalizeCall } from './normalize_call';
import { fail, NotPortable } from './not_portable';
import type { EnumRuns } from './merge_runs';
import type { SampleMode } from './placeholders';
import { enumSampleOf } from './placeholders';
import { runAction } from './run_action';
import type { RecordedCall } from './recording_client';
import { OTHER_RUN_START } from './run_clock';
import type { HandlerRun } from './run_handler';
import type { DeclarativeSchema } from './schema_to_declarative';
import { toDeclarative, toJsonSchema } from './schema_to_declarative';
import type { AuthRewrite } from './secret_auth';
import { secretPrefix, withoutSecretAuth } from './secret_auth';
import { withStaticHeaders } from './static_headers';
import type { DeclarativeRequest, EnumRun } from './to_request';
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
  /** The handler's own fallbacks for inputs that are left out, which the declarative form loses. */
  readonly handlerDefaults: readonly string[];
}

type AnyAction = ConnectorSpec['actions'][string];

// A User-Agent only identifies the client, so a time in it, as Censys sends, may be a fixed one.
const isSameRequest = (a: RecordedCall, b: RecordedCall): boolean => {
  const [first, second] = [a, b].map((call) => {
    const { headers, ...rest } = normalizeCall(call);
    return { ...rest, headers: omitBy(headers, (_value, name) => /^user-agent$/i.test(name)) };
  });
  return isEqual(first, second);
};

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
    // An object without properties would take any.
    if (segments.length > 1 && Object.keys(parent.properties).length === 0) {
      dropInput(input, inputPath.slice(0, inputPath.lastIndexOf('.')));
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

interface EnumInput {
  readonly templatePath: string;
  readonly values: readonly unknown[];
}

const collectEnums = (schema: DeclarativeSchema, templatePath: string, out: EnumInput[]): void => {
  if (schema.enum && schema.enum.length > 1) {
    out.push({ templatePath, values: schema.enum });
  }
  Object.entries(schema.properties ?? {}).forEach(([key, nested]) =>
    collectEnums(nested, `${templatePath}.${key}`, out)
  );
};

interface UnsentInput {
  readonly templatePath: string;
  readonly isRequired: boolean;
}

/**
 * The inputs, or fields of one, that a request has no template for, other than `dropped` ones and
 * those with one possible value, which the request holds as is.
 */
const collectUnsent = (
  schema: DeclarativeSchema,
  templatePath: string,
  request: string,
  dropped: readonly string[],
  isRequired = true
): UnsentInput[] => {
  const escaped = escapeRegExp(templatePath);
  if (
    new RegExp(`\\{\\{ ${escaped}[? ]`).test(request) ||
    dropped.includes(templatePath) ||
    schema.enum?.length === 1
  ) {
    return [];
  }
  const isPartlyUsed =
    request.includes(`{{ ${templatePath}.`) ||
    dropped.some((inputPath) => inputPath.startsWith(`${templatePath}.`));
  if (templatePath !== 'input' && !isPartlyUsed) {
    return [{ templatePath, isRequired }];
  }
  return Object.entries(schema.properties ?? {}).flatMap(([name, property]) =>
    collectUnsent(
      property,
      `${templatePath}.${name}`,
      request,
      dropped,
      isRequired && (schema.required ?? []).includes(name) && property.default === undefined
    )
  );
};

/** Whether the action's own schema compares an input with others, as a confirmation does. */
const isCrossChecked = (action: AnyAction, given: unknown, templatePath: string): boolean => {
  const [, ...segments] = templatePath.split('.');
  const { error } = action.input.safeParse(given);
  return (error?.issues ?? []).some(
    ({ code, path }) => code === 'custom' && path.join('.') === segments.join('.')
  );
};

/**
 * Runs an action's handler with placeholder inputs, as every auth type, once with every input, once
 * with only the required ones, once per boolean with that one false and once per other value of each
 * enum, and builds the declarative action from what it requests. An input the request doesn't hold is
 * changed in one more run, to tell what the handler uses it for.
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
  // Never with digits: a handler that tells what an input is from its shape would take them for one
  // kind, as Cloudflare's blockIp takes them for an ASN, and the port would only fit that kind.
  const runOnce = (mode: SampleMode, authType: string, runStart?: number) =>
    runAction(action, { input, config, mode, authType, digits: false, runStart });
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
    const { call } = (await runOnce({ requiredOnly: false }, authType)).run;
    authRewrite = withoutSecretAuth(call)?.auth;
    const prefix = secretPrefix(call);
    if (!authRewrite && prefix !== undefined) {
      fail(`it sends the secret after a fixed prefix (${prefix})`, 'auth_prefix');
    }
    if (!authRewrite) {
      fail(
        `it applies auth itself, from the secrets, for every auth type (${accepted.join(', ')})`,
        'custom_auth'
      );
    }
  }
  const runAs = async (mode: SampleMode, runStart?: number) => {
    const result = await runOnce(mode, authType, runStart);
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
  // The same two at another time, before anything changes the input they are made from.
  const later = await runAs({ requiredOnly: false }, OTHER_RUN_START);
  const laterMinimal = await runAs({ requiredOnly: true }, OTHER_RUN_START);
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
  const enumInputs: EnumInput[] = [];
  collectEnums(input, 'input', enumInputs);
  const enums: Array<EnumRuns<EnumRun>> = [];
  for (const { templatePath, values } of enumInputs) {
    const value = enumSampleOf(values);
    const others: Array<{ value: unknown; sent: EnumRun }> = [];
    for (const other of values.filter((candidate) => candidate !== value)) {
      const mode = { requiredOnly: false, enumAt: { templatePath, value: other } };
      others.push({ value: other, sent: await runAs(mode) });
    }
    enums.push({ templatePath, value, others });
  }
  config.currentBaseField = undefined;
  const {
    request: ported,
    dropped,
    handlerDefaults,
  } = toRequest(
    { full: full.run, minimal: minimal.run, minimalInput: minimal.input, flipped, enums },
    full.context,
    config
  );
  const baseUrlField = config.currentBaseField;
  const request = withStaticHeaders(ported, staticHeaders);
  // Before any input is left out, as the runs only make the same placeholders for the same input.
  const unsent = collectUnsent(
    input,
    'input',
    JSON.stringify(request),
    dropped.map(({ input: inputPath }) => inputPath)
  );
  for (const { templatePath, isRequired } of unsent) {
    const changed = await runAs({ requiredOnly: false, changedAt: templatePath });
    if (!isSameRequest(changed.run.call, full.run.call)) {
      fail(`it changes an input before sending it (${templatePath})`, 'template_filter');
    }
    if (isRequired && isCrossChecked(action, changed.input, templatePath)) {
      fail(`it only checks ${templatePath}, and never sends it`, 'input_constraint');
    }
    if (isRequired) {
      fail(`it only uses ${templatePath} after its request, on the response`, 'response_type');
    }
  }
  for (const { templatePath } of unsent) {
    dropInput(input, templatePath);
    loosened.push(
      `${templatePath}: left out, as it only changes what the handler does with the response`
    );
  }
  // Inputs replaced by their config field are left out of the input.
  for (const { input: inputPath } of dropped) {
    dropInput(input, inputPath);
  }
  const droppedPattern =
    dropped.map(({ input: inputPath }) => `${escapeRegExp(inputPath)}\\??\\s`).join('|') || '(?!)';
  if (new RegExp(droppedPattern).test(JSON.stringify(request))) {
    fail(
      'it sends an input that overrides a config field in the URL elsewhere too',
      'multiple_urls'
    );
  }
  // Last, so the code means that nothing else in the action keeps it from being portable.
  if (
    !isSameRequest(later.run.call, full.run.call) ||
    !isSameRequest(laterMinimal.run.call, minimal.run.call)
  ) {
    fail('it sends a value made from the current time', 'current_time');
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
    handlerDefaults: [...new Set(handlerDefaults)],
  };
};
