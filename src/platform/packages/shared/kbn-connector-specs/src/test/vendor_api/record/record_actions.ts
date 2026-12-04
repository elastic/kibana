/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ContractCall,
  Emulator,
  GraphQLSpec,
  InvalidSchemaFailure,
  McpSpec,
  OpenApiDocument,
  RejectedResponse,
  Violation,
} from '@kbn/connector-emulate';
import { InvalidSchemaError, isGraphQLSpec, isMcpSpec } from '@kbn/connector-emulate';
import type { ActionDefinition, ConnectorSpec } from '../../../connector_spec';
import type { ContractContext, ContractContextOptions } from '../contract/create_contract_context';
import { createContractContext } from '../contract/create_contract_context';
import type { FieldUse } from '../contract/field_use';
import { createFieldUse, FIELD_USE_KINDS } from '../contract/field_use';
import type { ActionRun, LooseInput } from './check_input_strictness';
import { checkInputStrictness } from './check_input_strictness';
import type { ActionFixture, QueryOperation, VendorApiFixtures } from '../common/fixtures';
import { toResponseFixtures } from '../common/fixtures';
import type { GeneratedInputs, RejectedInput } from './generate_action_inputs';
import { generateActionInputs, toInputJsonSchema } from './generate_action_inputs';
import type { ManifestCall, ManifestOperation } from '../common/manifest';
import { matchesPathTemplate } from '../common/manifest';
import { matchedOperationOf, operationLabel } from '../common/matched_operation';
import { recordedActionsOf } from '../contract/recorded_actions';
import { byText, errorMessage } from '../common/values';

const SAFE_METHODS = new Set(['get', 'head', 'options']);

interface BrokenAuthType {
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

export interface RecordActionsOptions extends Omit<
  ContractContextOptions,
  'specs' | 'fixtures' | 'recordings' | 'trackFields'
> {
  /** The vendor specs by source name, as in the manifest's `sources`. */
  readonly specs: Readonly<Record<string, OpenApiDocument | GraphQLSpec | McpSpec>>;
  readonly fixtures?: VendorApiFixtures;
  /** Records which response fields each action reads, copies and returns. */
  readonly trackFields?: boolean;
}

/** `FieldUse` with sorted lists, as stored in reports. */
export interface RecordedFieldUse {
  readonly read: readonly string[];
  readonly copied: readonly string[];
  readonly returned: readonly string[];
  /** Fields of the JSON request bodies it sent, and query parameters as `?name`; left out when none. */
  readonly sent?: readonly string[];
  /** GraphQL only: the fields its queries select; left out when none. */
  readonly selected?: readonly string[];
  /** GraphQL only: the fields its queries select under an alias, as `path=field`; left out when none. */
  readonly aliased?: readonly string[];
  /** GraphQL only: the enum values and strings its queries send as arguments; left out when none. */
  readonly values?: readonly string[];
  /** GraphQL only: the arguments each selection of a field sent; left out when none. */
  readonly occurrences?: readonly string[];
}

// Recorded even when empty; the other kinds are left out then.
const ALWAYS_RECORDED: ReadonlySet<string> = new Set(['read', 'copied', 'returned']);

/** A field use with its sets as sorted lists, leaving out the empty optional kinds. */
export const toRecordedFieldUse = (use: FieldUse): RecordedFieldUse => {
  const recorded: Partial<Record<keyof FieldUse, string[]>> = {};
  for (const kind of FIELD_USE_KINDS) {
    if (use[kind].size > 0 || ALWAYS_RECORDED.has(kind)) {
      recorded[kind] = [...use[kind]].sort();
    }
  }
  return { read: [], copied: [], returned: [], ...recorded };
};

interface RequestedPath {
  /** Lowercase. */
  readonly method: string;
  readonly path: string;
}

/** Something about an action's run that needs a look before its recording can be trusted. */
export type RecordingFinding =
  | {
      readonly kind: 'no-input';
      readonly action: string;
      readonly rejected: readonly RejectedInput[];
    }
  | { readonly kind: 'handler-error'; readonly action: string; readonly message: string }
  /** The action threw before sending a request under every auth type it was run with. */
  | {
      readonly kind: 'no-auth-type';
      readonly action: string;
      readonly errors: Readonly<Record<string, string>>;
    }
  /** The contract context can't be built for the auth type, so no action ran with it. */
  | { readonly kind: 'auth-type-error'; readonly authType: string; readonly message: string }
  | {
      readonly kind: 'request-violation';
      readonly action: string;
      readonly request: string;
      /** The operation the emulator matched the request to, when it matched one. */
      readonly operation?: ManifestOperation;
      readonly violations: readonly Violation[];
    }
  /** The OAuth scopes the auth type requests don't cover an operation the action calls. */
  | {
      readonly kind: 'insufficient-scope';
      readonly action: string;
      readonly authType: string;
      readonly operation: string;
      readonly violations: readonly Violation[];
    }
  /** A `read` scoped action sent a request that may change state and isn't a listed query. */
  | { readonly kind: 'read-scope'; readonly action: string; readonly request: string }
  /** A fixture query the action never called, or listed for an action that isn't `read`. */
  | { readonly kind: 'unused-query'; readonly action: string; readonly operation: string }
  | {
      readonly kind: 'rejected-response';
      readonly action: string;
      readonly operation: string;
      readonly violations: readonly Violation[];
    }
  /** An input accepts values the vendor field it feeds rejects. */
  | { readonly kind: 'loose-input'; readonly action: string; readonly loose: LooseInput }
  /** A `looseInputs` entry no gap needs: the input is no looser than the vendor field it feeds. */
  | { readonly kind: 'unused-loose-input'; readonly action: string; readonly input: string };

export interface ActionsRecording {
  /** Per action, the operations its runs matched, sorted by source, path and method. */
  readonly operations: Record<string, ManifestCall[]>;
  /** Per action, the requests that matched no operation, sorted by path and method. */
  readonly unmatched: Record<string, RequestedPath[]>;
  /** Per source, the types GraphQL requests name, sorted, which its snapshot has to keep. */
  readonly namedTypes: Record<string, string[]>;
  /** Per source, the root fields GraphQL requests' documents mention, likewise. */
  readonly namedRootFields: Record<string, string[]>;
  readonly findings: RecordingFinding[];
  /**
   * With `invalidSchemas: 'skip'`: the operations the mock left out, as their schemas are broken,
   * so requests to them match nothing.
   */
  readonly invalidOperations: Emulator['invalidOperations'];
  /**
   * With `trackFields`: per action, what it did with the responses of each operation, by
   * `source METHOD /path`.
   */
  readonly fieldUse?: Record<string, Record<string, RecordedFieldUse>>;
  /**
   * With `trackFields`: actions that only worked without tracking (it wraps response bodies in
   * proxies, which e.g. `structuredClone` refuses), so their field use is incomplete.
   */
  readonly untracked?: string[];
}

const toRequestedPath = ({ request }: ContractCall): RequestedPath => {
  const [method, url] = request.split(' ');
  return { method: method.toLowerCase(), path: new URL(url).pathname };
};

const uniqueSorted = <T>(items: readonly T[], keyOf: (item: T) => string): T[] =>
  [...new Map(items.map((item) => [keyOf(item), item])).entries()]
    .sort(([a], [b]) => byText(a, b))
    .map(([, item]) => item);

const isOperation = (
  { source, method, path }: { source?: string; method: string; path: string },
  matched: ContractCall['matched']
): boolean => {
  const operation = matchedOperationOf(matched);
  return (
    operation !== undefined &&
    (source === undefined || source === operation.source) &&
    method.toLowerCase() === operation.method &&
    path === operation.path
  );
};

const isNamedOperation = (
  { source, name }: { source?: string; name: string },
  matched: ContractCall['matched']
): boolean =>
  matched !== undefined &&
  'name' in matched &&
  (source === undefined || source === matched.source) &&
  name === matched.name;

// GraphQL and MCP go over POST whatever they do, so a call counts as read-only by what it called:
// a query or a tool annotated as read-only. Messages such as MCP's `initialize` call nothing.
const isSafeCall = (call: ContractCall): boolean =>
  call.protocolMessage === true ||
  ((call.matched !== undefined && 'name' in call.matched) || call.source !== undefined
    ? call.readOnly === true
    : SAFE_METHODS.has(toRequestedPath(call).method));

const isUnmatched = ({ matched, operation, status }: ContractCall): boolean =>
  matched === undefined && operation === undefined && (status === 404 || status === 405);

// Requests that match no operation, such as those listed in "unmatched", are compared by path.
const isQueryCall = (query: QueryOperation, call: ContractCall): boolean => {
  if ('name' in query) {
    return isNamedOperation(query, call.matched);
  }
  if (!isUnmatched(call)) {
    return isOperation(query, call.matched);
  }
  const { method, path } = toRequestedPath(call);
  return (
    query.source === undefined &&
    query.method.toLowerCase() === method &&
    matchesPathTemplate(query.path, path)
  );
};

// Required properties only, so optional settings such as custom base URLs keep their defaults.
export const sampleConfig = async ({ schema }: ConnectorSpec): Promise<Record<string, unknown>> => {
  if (!schema) {
    return {};
  }
  const {
    inputs: [config],
  } = await generateActionInputs({ input: schema });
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

const runInput = async (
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
  const { invalidOperations } = context.mock;
  let { mock } = context;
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
      mock = plain.mock;
      ran = true;
    } else {
      // Once it fails without tracking too, that run's error is the action's own, and the one
      // worth reporting: the tracked run may have failed on the proxies instead.
      error = errorMessage(trackFields ? plainError : trackedError);
    }
  }
  const calls = mock.calls.filter(({ token }) => !token);
  return {
    worked: ran || calls.length > 0,
    ...(error === undefined ? {} : { error }),
    calls,
    untracked,
    invalidOperations,
    rejectedResponses: mock.rejectedResponses,
  };
};

// Named by operation, so the runs of one action report each shortfall once.
const scopeFindingsOf = (
  action: string,
  authType: string,
  calls: readonly ContractCall[]
): RecordingFinding[] =>
  calls.flatMap(({ request, matched, scopeViolations: violations = [] }): RecordingFinding[] => {
    if (violations.length === 0) {
      return [];
    }
    const named = matchedOperationOf(matched);
    const operation = named ? operationLabel({ method: named.method, path: named.path }) : request;
    return [{ kind: 'insufficient-scope', action, authType, operation, violations }];
  });

/** What an action's calls, under every auth type, show about its fixture, scope and inputs. */
const findingsOfCalls = ({
  action,
  definition,
  fixture,
  calls,
  runs,
  documents,
}: {
  readonly action: string;
  readonly definition: ActionDefinition;
  readonly fixture: ActionFixture;
  readonly calls: readonly ContractCall[];
  readonly runs: readonly ActionRun[];
  readonly documents: Readonly<Record<string, OpenApiDocument>>;
}): RecordingFinding[] => {
  const findings: RecordingFinding[] = [];
  const isRead = definition.scope === 'read';
  const queries = fixture.queries ?? [];
  const usedQueries = new Set<QueryOperation>();
  for (const call of calls) {
    const { request, requestViolations, responseViolations, matched } = call;
    if (isRead && !isSafeCall(call)) {
      const query = queries.find((candidate) => isQueryCall(candidate, call));
      if (query) {
        usedQueries.add(query);
      } else {
        findings.push({ kind: 'read-scope', action, request });
      }
    }
    if (requestViolations.length > 0) {
      findings.push({
        kind: 'request-violation',
        action,
        request,
        ...(matched?.source !== undefined && 'method' in matched
          ? { operation: { source: matched.source, method: matched.method, path: matched.path } }
          : {}),
        violations: requestViolations,
      });
    }
    const named = matchedOperationOf(matched);
    if (
      named &&
      responseViolations.length > 0 &&
      fixture.responses?.some((response) => isOperation(response, matched))
    ) {
      const operation = operationLabel({ method: named.method, path: named.path });
      findings.push({
        kind: 'rejected-response',
        action,
        operation,
        violations: responseViolations,
      });
    }
  }
  for (const query of queries.filter((candidate) => !usedQueries.has(candidate))) {
    const operation =
      'name' in query ? query.name : operationLabel({ method: query.method, path: query.path });
    findings.push({ kind: 'unused-query', action, operation });
  }
  const strictness = checkInputStrictness({
    inputSchema: toInputJsonSchema(definition),
    runs,
    documents,
    allowed: fixture.looseInputs?.inputs,
  });
  for (const loose of strictness.loose) {
    findings.push({ kind: 'loose-input', action, loose });
  }
  for (const input of strictness.unusedAllowed) {
    findings.push({ kind: 'unused-loose-input', action, input });
  }
  return findings;
};

/** The manifest entries of the operations an action's calls matched, once each. */
const manifestCallsOf = (calls: readonly ContractCall[]): ManifestCall[] =>
  uniqueSorted(
    calls.flatMap(({ matched }): ManifestCall[] => {
      if (matched?.source === undefined) {
        return [];
      }
      return 'method' in matched
        ? [{ source: matched.source, method: matched.method, path: matched.path }]
        : [{ source: matched.source, name: matched.name }];
    }),
    (call) =>
      'method' in call
        ? `${call.source} ${call.path} ${call.method}`
        : `${call.source} ${call.name}`
  );

/**
 * Runs every action of a connector against the contract mock, with inputs generated from its
 * schema, under each of its auth types, and records the vendor operations the runs call.
 * Handlers that throw, e.g. on a sampled response they can't use, still count for the requests
 * they made before.
 */
export const recordActions = async ({
  connector,
  specs,
  fixtures = {},
  config,
  authType,
  checkScopes = 'report',
  trackFields = false,
  ...contextOptions
}: RecordActionsOptions): Promise<ActionsRecording> => {
  // GraphQL and MCP calls have no parameters to compare with an input's rules.
  const openApiDocuments = Object.fromEntries(
    Object.entries(specs).flatMap(([source, spec]) =>
      isGraphQLSpec(spec) || isMcpSpec(spec) ? [] : [[source, spec]]
    )
  );
  const fieldUse = new Map<string, Map<string, FieldUse>>();
  const untracked = new Set<string>();
  const fieldUseOf = (
    action: string,
    operation: { readonly source?: string; readonly method: string; readonly path: string }
  ): FieldUse => {
    const byOperation = fieldUse.get(action) ?? new Map<string, FieldUse>();
    fieldUse.set(action, byOperation);
    const key = operationLabel(operation);
    const use = byOperation.get(key) ?? createFieldUse();
    byOperation.set(key, use);
    return use;
  };
  const connectorConfig = config ?? (await sampleConfig(connector));
  const validateConfig = async (candidate: Record<string, unknown>, subject: string) => {
    const result = await connector.schema?.safeParseAsync(candidate);
    if (result?.success === false) {
      throw new Error(`${subject} is invalid: ${result.error.message}`);
    }
  };
  await validateConfig(connectorConfig, 'The connector config');
  for (const [action, { config: overrides }] of Object.entries(fixtures)) {
    if (overrides) {
      await validateConfig({ ...connectorConfig, ...overrides }, `The config of ${action}`);
    }
  }
  const authTypes = authType === undefined ? authTypeIdsOf(connector) : [authType];
  const operations: ActionsRecording['operations'] = {};
  const unmatched: ActionsRecording['unmatched'] = {};
  const namedTypes = new Map<string, Set<string>>();
  const namedRootFields = new Map<string, Set<string>>();
  const addNamed = (names: Map<string, Set<string>>, source: string, items: readonly string[]) => {
    if (items.length > 0) {
      names.set(source, new Set([...(names.get(source) ?? []), ...items]));
    }
  };
  const toSortedRecord = (names: Map<string, Set<string>>): Record<string, string[]> =>
    Object.fromEntries([...names].map(([source, items]) => [source, [...items].sort()]));
  const findings: RecordingFinding[] = [];
  const invalidOperations = new Map<string, Emulator['invalidOperations'][number]>();
  const brokenAuthTypes = new Map<string, BrokenAuthType>();

  const actions = recordedActionsOf(connector);
  for (const action of Object.keys(actions).sort()) {
    const fixture = fixtures[action] ?? {};
    const { inputs, rejected } = await generateFixtureInputs(actions[action], fixture.input);
    if (inputs.length === 0) {
      findings.push({ kind: 'no-input', action, rejected });
    }
    const calls: ContractCall[] = [];
    // The input of each run with the calls it made, so an input can be compared with the vendor
    // field it feeds, including one the handler renames.
    const runs: ActionRun[] = [];
    // Per auth type under which every run threw without sending a request, the first error.
    const unavailable: Record<string, string> = {};
    const handlerErrors: Record<string, string[]> = {};
    const ran: string[] = [];
    for (const id of authTypes.filter((candidate) => !brokenAuthTypes.has(candidate))) {
      const errors: string[] = [];
      let worked = false;
      const contextFor = (tracked: boolean) =>
        createContractContext({
          ...contextOptions,
          checkScopes,
          connector,
          authType: id,
          config: { ...connectorConfig, ...fixture.config },
          specs,
          fixtures: toResponseFixtures(fixture.responses),
          ...(tracked ? { trackFields: (operation) => fieldUseOf(action, operation) } : {}),
        });
      for (const input of inputs) {
        const run = await runInput(contextFor, action, input, trackFields);
        if (run.broken) {
          brokenAuthTypes.set(id, run.broken);
          break;
        }
        for (const failure of run.invalidOperations) {
          invalidOperations.set(`${failure.operation} (${failure.location})`, failure);
        }
        if (run.untracked) {
          untracked.add(action);
        }
        if (run.error !== undefined) {
          errors.push(run.error);
        }
        worked ||= run.worked;
        calls.push(...run.calls);
        runs.push({ input, calls: run.calls });
        findings.push(...scopeFindingsOf(action, id, run.calls));
        if (ran.length === 0 && input === inputs[0]) {
          for (const { operation, violations } of run.rejectedResponses) {
            findings.push({ kind: 'rejected-response', action, operation, violations });
          }
        }
      }
      if (!brokenAuthTypes.has(id)) {
        ran.push(id);
        handlerErrors[id] = errors;
        if (!worked && errors.length > 0) {
          unavailable[id] = errors[0];
        }
      }
    }
    if (ran.length > 0 && ran.every((id) => id in unavailable)) {
      findings.push({ kind: 'no-auth-type', action, errors: unavailable });
    }
    // An action that refuses some auth types works under the others, so only those count.
    for (const id of ran.filter((candidate) => !(candidate in unavailable))) {
      for (const message of handlerErrors[id]) {
        findings.push({ kind: 'handler-error', action, message });
      }
    }

    findings.push(
      ...findingsOfCalls({
        action,
        definition: actions[action],
        fixture,
        calls,
        runs,
        documents: openApiDocuments,
      })
    );
    operations[action] = manifestCallsOf(calls);
    for (const call of calls) {
      // A request that executed nothing, such as GraphQL fields all behind `@skip`, has no matched
      // operation but still depends on the schema it names.
      const source = call.matched?.source ?? call.source;
      if (source !== undefined) {
        addNamed(namedTypes, source, call.namedTypes ?? []);
        addNamed(namedRootFields, source, call.namedRootFields ?? []);
      }
    }
    const notFound = calls.filter(isUnmatched).map(toRequestedPath);
    if (notFound.length > 0) {
      unmatched[action] = uniqueSorted(notFound, ({ method, path }) => `${path} ${method}`);
    }
  }
  if (brokenAuthTypes.size === authTypes.length && authTypes.length > 0) {
    throw new NoUsableAuthTypeError(
      [...brokenAuthTypes].map(([id, { message, schemas }]) => ({
        authType: id,
        message,
        ...(schemas ? { schemas } : {}),
      }))
    );
  }
  for (const [id, { message }] of brokenAuthTypes) {
    findings.push({ kind: 'auth-type-error', authType: id, message });
  }
  return {
    operations,
    unmatched,
    invalidOperations: [...invalidOperations.values()],
    namedTypes: toSortedRecord(namedTypes),
    namedRootFields: toSortedRecord(namedRootFields),
    ...(trackFields
      ? {
          fieldUse: Object.fromEntries(
            [...fieldUse].map(([action, byOperation]) => [
              action,
              Object.fromEntries(
                [...byOperation].map(([key, use]) => [key, toRecordedFieldUse(use)])
              ),
            ])
          ),
          untracked: [...untracked].sort(),
        }
      : {}),
    findings: [...new Map(findings.map((finding) => [JSON.stringify(finding), finding])).values()],
  };
};
