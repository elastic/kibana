/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isActionSupportedForAuthType } from '@kbn/connector-specs';
import type { ContractCall, Emulator } from '../../emulator/fetch/emulator_types';
import type { ProtocolSpec } from '../../emulator/fetch/protocol_spec';
import type { OpenApiDocument } from '../../emulator/schema/types';
import { isProtocolSpec } from '../../emulator/fetch/protocol_spec';
import type { ContractContextOptions } from '../contract/create_contract_context';
import { createContractContext } from '../contract/create_contract_context';
import type { FieldUse } from '../contract/field_use';
import { createFieldUse } from '../contract/field_use';
import type { ActionRun } from './check_input_strictness';
import type { VendorApiFixtures } from '../../shared/common/fixtures';
import { toResponseFixtures } from '../../shared/common/fixtures';
import type { ManifestCall } from '../../shared/common/manifest';
import { operationLabel } from '../../shared/common/matched_operation';
import { isTestAction, recordedActionsOf } from '../contract/recorded_actions';
import { byText } from '../../shared/common/values';
import {
  authTypeIdsOf,
  fixturesConfigOf,
  generateFixtureInputs,
  NoUsableAuthTypeError,
  runInput,
  sampleConfig,
} from './fixture_inputs';
import type { BrokenAuthType } from './fixture_inputs';
import type { RecordedFieldUse } from './recorded_field_use';
import { toRecordedFieldUse } from './recorded_field_use';
import type { RecordingFinding, RequestedPath } from './recording_findings';
import {
  findingsOfCalls,
  isUnmatched,
  scopeFindingsOf,
  toRequestedPath,
} from './recording_findings';

export interface RecordActionsOptions extends Omit<
  ContractContextOptions,
  'specs' | 'fixtures' | 'recordings' | 'trackFields'
> {
  /** The vendor specs by source name, as in the manifest's `sources`. */
  readonly specs: Readonly<Record<string, OpenApiDocument | ProtocolSpec>>;
  readonly fixtures?: VendorApiFixtures;
  /** Records which response fields each action reads, copies and returns. */
  readonly trackFields?: boolean;
}

export interface ActionsRecording {
  /** Per action, the operations its runs matched, sorted by source, path and method. */
  readonly operations: Record<string, ManifestCall[]>;
  /** Per action, the most distinct operations a single run of it matched. */
  readonly operationsPerRun: Record<string, number>;
  /** Per action, the requests that matched no operation, sorted by path and method. */
  readonly unmatched: Record<string, RequestedPath[]>;
  /** Per source, the types GraphQL requests name, sorted, which its snapshot has to keep. */
  readonly namedTypes: Record<string, string[]>;
  /** Per source, the root fields GraphQL requests' documents mention, likewise. */
  readonly namedRootFields: Record<string, string[]>;
  /** Per source, the properties requests named in an OData `$expand`, which its snapshot keeps. */
  readonly expanded: Record<string, string[]>;
  readonly findings: RecordingFinding[];
  /**
   * With `invalidSchemas: 'skip'`: the operations the emulator left out, as their schemas are broken,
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

const uniqueSorted = <T>(items: readonly T[], keyOf: (item: T) => string): T[] =>
  [...new Map(items.map((item) => [keyOf(item), item])).entries()]
    .sort(([a], [b]) => byText(a, b))
    .map(([, item]) => item);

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
// The properties an OData `$expand` query parameter names, as `alerts`, `a,b`, `a/b`, or
// `a($select=id;$expand=b)`, where options other than a nested `$expand` are left out.
const expandedNamesOf = (request: RequestInfo | URL): string[] => {
  const url =
    request instanceof URL ? request : new URL(typeof request === 'string' ? request : request.url);
  const expand = url.searchParams.get('$expand') ?? '';
  return (
    expand
      .replace(/\$(?!expand=)\w+=[^;)]*/g, '')
      .match(/\$?[A-Za-z_][\w.]*/g)
      ?.filter((name) => !name.startsWith('$')) ?? []
  );
};

/**
 * Runs every action of a connector against the contract emulator, with inputs generated from its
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
  // GraphQL, MCP and JSON-RPC calls have no parameters to compare with an input's rules.
  const openApiDocuments = Object.fromEntries(
    Object.entries(specs).flatMap(([source, spec]) =>
      isProtocolSpec(spec) ? [] : [[source, spec]]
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
  const connectorConfig = config ?? (await sampleConfig(connector, fixturesConfigOf(fixtures)));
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
  const operationsPerRun: ActionsRecording['operationsPerRun'] = {};
  const unmatched: ActionsRecording['unmatched'] = {};
  const namedTypes = new Map<string, Set<string>>();
  const namedRootFields = new Map<string, Set<string>>();
  const expanded = new Map<string, Set<string>>();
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
    for (const id of authTypes.filter(
      (candidate) =>
        !brokenAuthTypes.has(candidate) && isActionSupportedForAuthType(actions[action], candidate)
    )) {
      const errors: string[] = [];
      let worked = false;
      const contextFor = (tracked: boolean) =>
        createContractContext({
          ...contextOptions,
          onCall: (call, request) => {
            contextOptions.onCall?.(call, request);
            const source = call.matched?.source;
            if (source !== undefined && !call.token) {
              addNamed(expanded, source, expandedNamesOf(request));
            }
          },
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
          // A test whose requests the specs don't cover can't be judged by the emulator's answers.
          if (
            isTestAction(action) &&
            run.calls.length > 0 &&
            run.calls.every(({ operation }) => operation !== undefined)
          ) {
            findings.push({ kind: 'test-error', action, message: run.error });
          }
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
    operationsPerRun[action] = Math.max(0, ...runs.map((run) => manifestCallsOf(run.calls).length));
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
    operationsPerRun,
    unmatched,
    invalidOperations: [...invalidOperations.values()],
    namedTypes: toSortedRecord(namedTypes),
    namedRootFields: toSortedRecord(namedRootFields),
    expanded: toSortedRecord(expanded),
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
