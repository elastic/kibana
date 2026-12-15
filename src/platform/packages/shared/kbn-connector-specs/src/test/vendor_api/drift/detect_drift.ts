/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { OpenApiDocument, OverlayDocument } from '@kbn/connector-emulate';
import type { ConnectorSpec } from '../../../connector_spec';
import type { SpecLoaders } from '../spec/spec_loaders';
import { createSpecLoadersOnce } from '../spec/spec_loaders';
import {
  MANIFEST,
  OVERLAY,
  SILENT_LOG,
  readOptional,
  snapshotFile,
} from '../spec/load_vendor_specs';
import { compareFields } from './compare_fields';
import type { DriftCoverage } from './drift_coverage';
import { driftCoverageOf } from './drift_coverage';
import { fieldTypesOf } from './refresh_issue/field_type';
import type { SnapshotDocuments } from './refresh_issue/field_type';
import { within } from './field_path';
import { graphQLRootFieldOf } from '../matched_operation';
import type { GraphQLFieldUse, GraphQLRootField } from './graphql_drift';
import {
  compareGraphQLFields,
  diffGraphQLSchemas,
  locateGraphQLRootField,
  resolveGraphQLFieldUse,
  usesCoordinate,
} from './graphql_drift';
import type { OperationLocation } from './locate_operation';
import { locateOperation, serverUrls } from './locate_operation';
import {
  deprecatedPropertyOf,
  isVerifiedByFieldUse,
  isVerifiedByRunning,
  namedComponentOf,
} from './oasdiff_text';
import type { FieldUse } from '../field_use';
import { createFieldUse, droppedByAll, FIELD_USE_KINDS, passesAlong } from '../field_use';
import type { RecordedFieldUse } from '../record/record_actions';
import { NoUsableAuthTypeError, toRecordedFieldUse } from '../record/record_actions';
import type { ManifestCall, ManifestSource, ProtocolFormat, VendorApiManifest } from '../manifest';
import { isNamedCall, isProtocolFormat, parseManifest, serializeManifest } from '../manifest';
import type { DriftProblem } from '../drift_problem';
import { otherProblem } from '../drift_problem';
import { parseSpecText } from '../spec/parse_spec_text';
import { diffProtocolSnapshots } from '../spec/protocol_sources';
import type { DiffSpecs, OasdiffEntry } from './run_oasdiff';
import { createOasdiff } from './run_oasdiff';
import type { NewerVersion } from './newer_version';
import { findNewerVersion, newerUrlOf } from './newer_version';
import { recordedActionsOf } from '../recorded_actions';
import { toStableJson } from '../stable_json';
import type { UpdateVendorApiResult, VendorApiLog } from '../record/update_vendor_api';
import { updateVendorApi } from '../record/update_vendor_api';
import { checkRecordedConnector } from '../response_checks/check_recorded_connector';
import {
  describeResponseFindings,
  isResponseProblem,
  responseFindingKey,
} from '../response_checks/check_response_handling';
import { errorMessage, isRecord } from '../values';

export type { OperationLocation } from './locate_operation';

export type ChangeKind = 'breaking' | 'deprecation' | 'non-breaking';

/** A change in the latest vendor spec to an operation the connector calls. */
export interface SpecChange {
  readonly kind: ChangeKind;
  /**
   * The rule: of `oasdiff`, e.g. `response-property-enum-value-added`; of `graphql`, e.g.
   * `FIELD_REMOVED`; or for MCP, e.g. `mcp-tool-removed`.
   */
  readonly id: string;
  readonly text: string;
  /**
   * For changes to an operation: `METHOD /path`, an MCP tool's name, or for GraphQL
   * `QUERY rootField`.
   */
  readonly operation?: string;
  /**
   * The type of the field the change is about, such as `string` or `boolean | string | Slot`, read
   * from the snapshot it is in: the committed one for a field that was removed, else the refreshed
   * one. Missing when the change isn't about a field or its path can't be followed.
   */
  readonly type?: string;
  /** What the type was in the committed snapshot, for a field that was there before. */
  readonly typeBefore?: string;
  /**
   * For keys added to an `allOf` part, such as the base type a chat extends, the path of the field
   * the part is of as the snapshot resolves it, '' for the body itself.
   */
  readonly owner?: string;
  /** GraphQL only: the schema coordinate that changed, e.g. `Item.name`. */
  readonly coordinate?: string;
}

export interface SourceDrift {
  /**
   * - `unchanged` / `changed`: the latest spec loaded and is the same as, or differs from, the
   *   snapshot.
   * - `unreachable`: the latest spec couldn't be fetched or loaded.
   * - `captured`: never fetched; it has no latest until someone captures it again with
   *   credentials.
   * - `not-compared`: it loaded, but another source of the connector didn't, and the actions are
   *   only recorded against all of them at once.
   */
  readonly status: 'unchanged' | 'changed' | 'unreachable' | 'captured' | 'not-compared';
  /**
   * Copied from the manifest: the source's URL names a fixed version or file, so `unchanged`
   * can't show a vendor change.
   */
  readonly pinned?: true;
  readonly error?: string;
  /** For changed sources; undefined when no `oasdiff` was available to classify them. */
  readonly changes?: readonly SpecChange[];
  /** The server URLs of the committed snapshot and of the latest spec, when it loaded. */
  readonly servers?: { readonly snapshot: readonly string[]; readonly latest: readonly string[] };
  /** Where the source is fetched from, as the manifest records it. */
  readonly url?: string;
  /** Set when the vendor names a version above the one the source's URL does; see `latest`. */
  readonly newerVersion?: NewerVersion;
  /**
   * Set when the vendor's release page couldn't be read, so whether a newer version exists is
   * unknown; an open issue stays open until a check can tell.
   */
  readonly newerVersionError?: string;
  /**
   * For GraphQL and MCP sources, the manifest's format, which names their snapshot file; other
   * formats all snapshot as OpenAPI.
   */
  readonly format?: ProtocolFormat;
}

/** An operation an action calls, as the committed manifest records it. */
export interface ActionOperation {
  readonly source: string;
  /** `METHOD /path`. */
  readonly operation: string;
  /** Where it is in the latest spec; undefined when the latest specs didn't load. */
  readonly latest?: OperationLocation;
}

/** One of the connector's actions, and what the check found for it. */
export interface ActionDrift {
  readonly action: string;
  readonly operations: readonly ActionOperation[];
  /** Requests the manifest records as matching no operation, with the reason it gives. */
  readonly unmatched: readonly { readonly operation: string; readonly reason: string }[];
  /** Problems recording it, and handling responses, against the committed snapshots. */
  readonly snapshotProblems: readonly string[];
  /**
   * Problems recording it, and handling responses beyond those against the snapshots, against
   * the latest specs; undefined when those didn't load.
   */
  readonly latestProblems?: readonly string[];
  /**
   * The operations whose requests broke the latest specs, as those name them, so `METHOD /path`
   * of a moved operation is its latest path.
   */
  readonly latestViolations?: readonly { readonly source: string; readonly operation: string }[];
  /**
   * What it did with the responses of each operation it calls, by `source METHOD /path`, across
   * the runs against the committed snapshot and the latest spec.
   */
  readonly fieldUse?: Readonly<Record<string, RecordedFieldUse>>;
  /** Whether field use was recorded for every run; false when tracking had to be left off. */
  readonly tracked?: boolean;
  /** Response fields it reads whose schema differs between the snapshot and the latest spec. */
  readonly fieldChanges?: readonly ActionFieldChange[];
  /** For GraphQL root fields, its `fieldUse` by schema coordinate, by `source QUERY field`. */
  readonly graphqlUse?: Readonly<Record<string, GraphQLFieldUse>>;
}

/** A changed response field an action reads. */
export interface ActionFieldChange {
  /** `METHOD /path`, as in the committed manifest. */
  readonly operation: string;
  readonly field: string;
  readonly changes: readonly string[];
}

/** An overlay action that matches nothing in the latest specs. */
export interface StaleCorrection {
  /** Zero-based, as in the overlay's `actions`. */
  readonly index: number;
  readonly target: string;
  /** For a target under `$.paths`, where its path is in the latest specs. */
  readonly latest?: OperationLocation;
}

/**
 * - `healthy`: the actions pass against the committed snapshots and the latest specs.
 * - `vendor-drift`: they pass against the snapshots but not against the latest specs.
 * - `kibana-regression`: they fail against the snapshots already.
 * - `unknown`: a latest spec couldn't be loaded.
 *
 * Passing means recording the actions finds no problem, and neither do the response handling
 * checks: how the handlers handle boundary, paginated and error responses.
 */
export type DriftVerdict = 'healthy' | 'vendor-drift' | 'kibana-regression' | 'unknown';

/** What to do about it: nothing, a PR refreshing the artifacts, or an issue. */
export type DriftOutcome = 'none' | 'refresh' | 'issue';

/** A source the vendor has a newer version of, and where that version is. */
export interface NewerSource extends NewerVersion {
  /** The newer version's URL; see `latest.next` in the manifest. */
  readonly url: string;
  /** Set when the connector sends the version itself; see `latest.sentByConnector`. */
  readonly sentByConnector?: true;
}

/**
 * The check of the connector against the newer versions its vendors name, as if its sources had
 * moved to them: the same comparison as against the latest specs, by the same rules.
 */
export interface NewerVersionCheck {
  readonly sources: Readonly<Record<string, NewerSource>>;
  /** Whether the connector passes against them by the rules of a refresh: no `issue` outcome. */
  readonly validates: boolean;
  /**
   * Whether the connector sends one of the versions itself, so moving to them changes what it
   * calls: the check never moves such a connector, and a newer version it passes against gets an
   * issue instead of going in the refresh PR.
   */
  readonly sentByConnector: boolean;
  /** Why the newer versions couldn't be checked, such as one that didn't load. */
  readonly error?: string;
  /** The drift against the newer versions; undefined when they couldn't be checked. */
  readonly drift?: ConnectorDrift;
}

export interface ConnectorDrift {
  readonly connector: string;
  readonly sources: Readonly<Record<string, SourceDrift>>;
  /** Whether the actions call other operations against the latest specs. */
  readonly operationsChanged: boolean;
  /** Problems recording the actions, and handling responses, against the committed snapshots. */
  readonly snapshotProblems: readonly string[];
  /**
   * Problems recording them, and handling responses beyond those against the snapshots, against
   * the latest specs; undefined when those didn't load.
   */
  readonly latestProblems?: readonly string[];
  readonly verdict: DriftVerdict;
  /** Overlay actions that no longer apply to the latest specs. */
  readonly overlayFindings: readonly string[];
  readonly outcome: DriftOutcome;
  // The fields below describe the findings for the drift issue. Reports written before they
  // existed lack them, which is why they are optional; `actions` tells the two apart. Only
  // `conclusionsOf` in `drift_issue` reads them, so that is the one place that has to
  // know a report may be of either kind.
  readonly displayName?: string;
  /** The connector's folder, relative to the repository root. */
  readonly folder?: string;
  /** When the check ran, as an ISO timestamp. */
  readonly checkedAt?: string;
  /** Every action of the connector. */
  readonly actions?: readonly ActionDrift[];
  /** How many of its actions and sources the check covers. */
  readonly coverage?: DriftCoverage;
  /** Problems that concern no single action, e.g. a missing pagination declaration. */
  readonly otherProblems?: {
    readonly snapshot: readonly DriftProblem[];
    readonly latest?: readonly DriftProblem[];
  };
  readonly staleCorrections?: readonly StaleCorrection[];
  /** The zero-based index of the overlay action that targets the servers, if any. */
  readonly serversCorrection?: number;
  /**
   * When a source's vendor names a newer version and the latest specs were compared: the check
   * against the newer versions. It doesn't change the outcome, which is about the latest specs.
   */
  readonly newer?: NewerVersionCheck;
}

/** A connector the check couldn't run on at all. */
export interface FailedDrift {
  readonly connector: string;
  readonly error: string;
}

/** An entry of the `--drift` report. */
export type DriftReportEntry = ConnectorDrift | FailedDrift;

export interface DetectDriftOptions {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder, which is only read. */
  readonly directory: string;
  readonly fetchText: (url: string) => Promise<string>;
  readonly now: () => Date;
  readonly log: VendorApiLog;
  /** Classifies spec changes; defaults to `oasdiff changelog`. */
  readonly diff?: DiffSpecs;
  /** The connector's folder relative to the repository root, recorded for links. */
  readonly folder?: string;
}

/**
 * Classifies an `oasdiff` change for a vendor API. `oasdiff`'s own levels already treat a
 * response that widens (a new enum value, a longer string, a new `null`) as breaking, as a
 * connector reading the field may not handle it; deprecations and sunsets are their own kind.
 */
export const classifyChange = ({ id, level }: OasdiffEntry): ChangeKind => {
  if (id.startsWith('api-') && id.includes('removed')) {
    return 'breaking';
  }
  if (/deprecat|sunset/.test(id)) {
    return 'deprecation';
  }
  return level >= 2 ? 'breaking' : 'non-breaking';
};

const toSpecChange = (entry: OasdiffEntry): SpecChange => ({
  kind: classifyChange(entry),
  id: entry.id,
  text: entry.text,
  ...(entry.operation && entry.path ? { operation: `${entry.operation} ${entry.path}` } : {}),
});

/**
 * Whether a removal oasdiff reports between two snapshots is only the snapshot's: a snapshot keeps
 * just the operations the actions call, with what they reference, so a path, schema or security
 * scheme the actions stop using drops out though the latest spec still has it.
 */
const stillInSpec = ({ id, text, operation, path: entryPath }: OasdiffEntry, spec: unknown) => {
  if (!isRecord(spec)) {
    return false;
  }
  const { paths, components } = spec;
  if (id.startsWith('api-path-removed') && operation && entryPath && isRecord(paths)) {
    const item = paths[entryPath];
    return isRecord(item) && operation.toLowerCase() in item;
  }
  const name = namedComponentOf(text);
  const section =
    id === 'api-schema-removed'
      ? 'schemas'
      : id === 'api-security-component-removed'
        ? 'securitySchemes'
        : undefined;
  if (!name || !section || !isRecord(components)) {
    return false;
  }
  const named = components[section];
  return isRecord(named) && name in named;
};

interface ResponseProblems {
  /** Every problem, including the checks failing to run at all. */
  readonly all: readonly string[];
  readonly byAction: Readonly<Record<string, readonly string[]>>;
  /** What identifies each problem, for a later run to leave out as known. */
  readonly keys: readonly string[];
}

// How the handlers handle boundary, paginated and error responses against the artifacts in a
// folder, leaving out the `known` problems.
const responseProblemsOf = async (
  connector: ConnectorSpec,
  directory: string,
  known: ReadonlySet<string> = new Set()
): Promise<ResponseProblems> => {
  try {
    const findings = (await checkRecordedConnector({ connector, directory })).filter(
      isResponseProblem
    );
    const fresh = findings.filter((finding) => !known.has(responseFindingKey(finding)));
    const byAction: Record<string, string[]> = {};
    for (const action of new Set(fresh.map((finding) => finding.action))) {
      byAction[action] = describeResponseFindings(
        fresh.filter((finding) => finding.action === action)
      );
    }
    return {
      all: Object.values(byAction).flat(),
      byAction,
      keys: findings.map(responseFindingKey),
    };
  } catch (error) {
    const problem = `The response handling checks couldn't run: ${errorMessage(error)}`;
    return { all: known.has(problem) ? [] : [problem], byAction: {}, keys: [problem] };
  }
};

// What the actions call; `apiVersion` and `fetchedAt` change without the contract changing.
const callsOf = ({ operations, unmatched }: VendorApiManifest): string =>
  toStableJson({ operations, unmatched: unmatched ?? {} });

const verdictOf = (
  snapshotProblems: readonly string[],
  latestProblems?: readonly string[]
): DriftVerdict =>
  snapshotProblems.length > 0
    ? 'kibana-regression'
    : latestProblems === undefined
      ? 'unknown'
      : latestProblems.length > 0
        ? 'vendor-drift'
        : 'healthy';

const fieldUseComplete = (drift: Omit<ConnectorDrift, 'outcome'>): boolean =>
  drift.actions !== undefined &&
  drift.actions.every(({ operations, tracked }) => operations.length === 0 || tracked === true);

// A breaking change needs no review when running the actions verifies what it changed, or when
// comparing the response fields they read does (`ActionDrift.fieldChanges`).
const verifiedBy = ({ kind, id }: SpecChange, passes: boolean, fieldsCompared: boolean): boolean =>
  kind === 'non-breaking' ||
  (kind === 'breaking' &&
    ((passes && isVerifiedByRunning(id)) || (fieldsCompared && isVerifiedByFieldUse(id))));

const passesBoth = ({ snapshotProblems, latestProblems }: ActionDrift): boolean =>
  snapshotProblems.length === 0 && latestProblems !== undefined && latestProblems.length === 0;

/**
 * Whether a tracked action uses a deprecated property of an operation's request or response:
 * sends it or something in it, reads it or something in it, or copies or returns it whole.
 */
const usesProperty = (
  { fieldUse = {}, graphqlUse = {} }: ActionDrift,
  source: string,
  change: SpecChange,
  property: string
): boolean => {
  const key = `${source} ${change.operation}`;
  // GraphQL changes name a type's field, whichever path the action reached it by.
  if (change.coordinate !== undefined) {
    const coordinates = graphqlUse[key];
    return coordinates === undefined || usesCoordinate(coordinates, change);
  }
  const use = fieldUse[key];
  if (!use) {
    return false;
  }
  if (change.id.startsWith('request-')) {
    return (use.sent ?? []).some((field) => within(field, property));
  }
  return (
    use.read.some((field) => within(field, property)) ||
    // A deprecated parent of what it passes along, or a property inside what it passes along.
    [...use.copied, ...use.returned].some((field) => within(field, property)) ||
    passesAlong(use, property)
  );
};

// GraphQL only: the values of an enum are no property of its own, so what a deprecation of one
// concerns is the actions that send or get the enum.
const isEnumValueDeprecation = ({ id, coordinate }: SpecChange): boolean =>
  coordinate !== undefined && /^(request|response)-property-enum-value-deprecated$/.test(id);

// GraphQL only: a changed default of an argument.
const isDefaultChange = ({ id, coordinate }: SpecChange): boolean =>
  coordinate !== undefined && id.endsWith('-default-value-changed');

/**
 * Per spec change, the actions calling its operation that need to review it, and whether it
 * needs review at all. Deprecations and sunsets do, unless a deprecated property is one the caller
 * neither sends nor reads; a breaking change does for each caller whose passing against the
 * latest spec doesn't verify it. A change no action calls needs review
 * unless every action passing verifies it.
 */
export const reviewOfChange = (
  drift: Omit<ConnectorDrift, 'outcome'>
): ((
  source: string,
  change: SpecChange
) => { readonly needsReview: boolean; readonly actions: readonly string[] }) => {
  const actions = drift.actions ?? [];
  const passes = drift.verdict === 'healthy';
  const fieldsCompared = passes && fieldUseComplete(drift);
  return (source, change) => {
    const callers = change.operation
      ? actions.filter(({ operations }) =>
          operations.some(
            (candidate) => candidate.source === source && candidate.operation === change.operation
          )
        )
      : [];
    // A shared schema removed on its own reaches no action: what an operation the actions call
    // loses with it, oasdiff reports as a change to that operation. Azure moving its schemas into
    // common-types removes a dozen at a time.
    if (change.id === 'api-schema-removed' && change.operation === undefined) {
      return { needsReview: false, actions: [] };
    }
    if (callers.length === 0) {
      return { needsReview: !verifiedBy(change, passes, fieldsCompared), actions: [] };
    }
    const property = deprecatedPropertyOf(change.id, change.text);
    const reviewers = callers
      .filter((action) => {
        const passing = passesBoth(action);
        const tracked = passing && action.tracked === true;
        if ((property !== undefined || isEnumValueDeprecation(change)) && tracked) {
          return usesProperty(action, source, change, property ?? '');
        }
        // A default only matters to a call that selects the field and leaves the argument out,
        // which is not the same as an action that never sends it.
        if (tracked && isDefaultChange(change)) {
          const use = action.graphqlUse?.[`${source} ${change.operation}`];
          return use === undefined || use.omitted.includes(change.coordinate ?? '');
        }
        return !verifiedBy(change, passing, tracked);
      })
      .map(({ action }) => action);
    return { needsReview: reviewers.length > 0, actions: reviewers };
  };
};

// A newer version doesn't decide the outcome: moving to it is a connector update that can take a
// while, and the connector's snapshots keep refreshing meanwhile. `surfaceDrift` opens its issue.
const outcomeOf = (drift: Omit<ConnectorDrift, 'outcome'>): DriftOutcome => {
  const review = reviewOfChange(drift);
  const needsIssue =
    drift.verdict !== 'healthy' ||
    drift.overlayFindings.length > 0 ||
    (drift.actions ?? []).some(({ fieldChanges = [] }) => fieldChanges.length > 0) ||
    Object.entries(drift.sources).some(
      ([source, { status, changes }]) =>
        status === 'unreachable' ||
        (status === 'changed' &&
          (changes === undefined || changes.some((change) => review(source, change).needsReview)))
    );
  const sources = Object.values(drift.sources);
  if (needsIssue) {
    return 'issue';
  }
  return drift.operationsChanged || sources.some(({ status }) => status === 'changed')
    ? 'refresh'
    : 'none';
};

const parseSnapshot = (text: string | undefined): unknown => {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};

const withType = (change: SpecChange, documents: SnapshotDocuments): SpecChange => ({
  ...change,
  ...fieldTypesOf(change, documents),
});
/** The root fields the manifest records against a GraphQL source. */
const rootFieldsOf = (manifest: VendorApiManifest, source: string): readonly GraphQLRootField[] =>
  Object.values(manifest.operations)
    .flat()
    .flatMap((call) =>
      isNamedCall(call) && call.source === source
        ? [graphQLRootFieldOf(call.name) ?? []].flat()
        : []
    );

const classifyChanges = async ({
  format,
  committed,
  current,
  diff,
  latestDocument,
  rootFields,
}: {
  readonly format: ManifestSource['format'];
  readonly committed: string | undefined;
  readonly current: string | undefined;
  readonly diff: DiffSpecs;
  /** The latest spec, which tells a removal of the whole snapshot from one of its own. */
  readonly latestDocument: unknown;
  /** GraphQL only: the root fields the committed manifest records for the source. */
  readonly rootFields: readonly GraphQLRootField[];
}): Promise<readonly SpecChange[] | undefined> => {
  if (!isProtocolFormat(format)) {
    const entries = await diff(committed ?? '{}', current ?? '{}');
    const documents = { committed: parseSnapshot(committed), current: parseSnapshot(current) };
    return entries
      ?.filter((entry) => !stillInSpec(entry, latestDocument))
      .map((entry) => withType(toSpecChange(entry), documents));
  }
  if (committed === undefined || current === undefined) {
    return undefined;
  }
  // A snapshot that can't be read leaves the change unclassified, which gets an issue.
  try {
    return format === 'graphql'
      ? diffGraphQLSchemas(committed, current, rootFields)
      : diffProtocolSnapshots(format, committed, current);
  } catch {
    return undefined;
  }
};

// Only GraphQL and MCP snapshots are named after their format; the rest are OpenAPI.
const protocolFormat = (format: ManifestSource['format']): { format?: ProtocolFormat } =>
  isProtocolFormat(format) ? { format } : {};

interface LatestComparison {
  readonly sources: Record<string, SourceDrift>;
  readonly operationsChanged: boolean;
  readonly problems: readonly string[];
  /** The response handling problems by action, beyond those against the snapshots. */
  readonly responseProblems: ResponseProblems['byAction'];
  readonly overlayFindings: readonly string[];
  /** Undefined when recording against the latest specs failed outright. */
  readonly result?: UpdateVendorApiResult;
  /** The problems of such a failure, which has no result to take them from. */
  readonly failure?: readonly DriftProblem[];
  /** With `keep`, the copy with the regenerated artifacts, which the caller removes. */
  readonly copy?: string;
}

/**
 * What a recording that failed outright found, with its parts where it has them: a spec whose
 * schemas don't validate names each one, so an issue can table them rather than read them back
 * out of the error's message.
 */
const problemsOfFailure = (error: unknown): DriftProblem[] => {
  if (!(error instanceof NoUsableAuthTypeError)) {
    return [otherProblem(errorMessage(error))];
  }
  return error.authTypes.flatMap(({ authType, message, schemas }) =>
    schemas && schemas.length > 0
      ? schemas.map(({ operation, location, message: schemaMessage }) => ({
          kind: 'invalid-schema' as const,
          authType,
          operation,
          location,
          message: schemaMessage,
        }))
      : [otherProblem(`Auth type ${authType}: ${message}`)]
  );
};

// Regenerates the artifacts from the latest specs in a temporary copy of the folder, and
// compares them with the ones in `directory`. With `moved`, the copy's manifest points its sources
// elsewhere first, such as at the newer versions their vendors name. With `keep`, the copy stays
// for the caller, to compare something else against.
const compareWithLatest = async ({
  connector,
  directory,
  manifest,
  moved,
  keep = false,
  loaders,
  fetchText,
  now,
  diff,
  knownResponseProblems,
}: Pick<DetectDriftOptions, 'connector' | 'directory' | 'fetchText' | 'now'> & {
  readonly manifest: VendorApiManifest;
  readonly moved?: VendorApiManifest;
  readonly keep?: boolean;
  readonly loaders: SpecLoaders;
  readonly diff: DiffSpecs;
  /** The response handling problems against the snapshots, which aren't drift. */
  readonly knownResponseProblems: ReadonlySet<string>;
}): Promise<LatestComparison> => {
  const copy = await fs.mkdtemp(path.join(os.tmpdir(), 'connector-drift-'));
  let kept = false;
  try {
    await fs.cp(directory, copy, { recursive: true });
    if (moved) {
      await fs.writeFile(path.join(copy, MANIFEST), serializeManifest(moved));
    }
    const overlayFindings: string[] = [];
    let result: UpdateVendorApiResult | undefined;
    let failure: DriftProblem[] | undefined;
    const recorded = await updateVendorApi({
      connector,
      directory: copy,
      refresh: true,
      trackFields: true,
      fetchText,
      loaders,
      now,
      log: {
        info: () => {},
        warning: (warning) => {
          if (warning.startsWith(OVERLAY)) {
            overlayFindings.push(warning);
          }
        },
      },
    }).then(
      (updated) => {
        result = updated;
        return updated.problems;
      },
      (error) => {
        failure = problemsOfFailure(error);
        return [errorMessage(error)];
      }
    );
    // A copy that failed to refresh still holds the committed artifacts, so it isn't checked.
    const responses = result
      ? await responseProblemsOf(connector, copy, knownResponseProblems)
      : { all: [], byAction: {} };
    const problems = [...recorded, ...responses.all];
    const refreshed = await readOptional(path.join(copy, MANIFEST));
    const sources: Record<string, SourceDrift> = {};
    for (const [name, { format, captured }] of Object.entries(manifest.sources)) {
      if (captured) {
        sources[name] = { status: 'captured' };
        continue;
      }
      const [committed, current] = await Promise.all(
        [directory, copy].map((root) => readOptional(path.join(root, snapshotFile(name, format))))
      );
      const latestDocument = result?.specs[name];
      const servers = latestDocument
        ? {
            servers: {
              snapshot: committed ? serverUrls(JSON.parse(committed) as OpenApiDocument) : [],
              latest: serverUrls(latestDocument),
            },
          }
        : {};
      const { url } = (moved ?? manifest).sources[name];
      if (committed === current) {
        sources[name] = { status: 'unchanged', ...servers, url, ...protocolFormat(format) };
      } else {
        const changes = await classifyChanges({
          format,
          committed,
          current,
          diff,
          latestDocument,
          rootFields: rootFieldsOf(manifest, name),
        });
        sources[name] = {
          status: 'changed',
          ...(changes === undefined ? {} : { changes }),
          ...servers,
          url,
          ...protocolFormat(format),
        };
      }
    }
    kept = keep;
    return {
      sources,
      operationsChanged:
        refreshed !== undefined && callsOf(parseManifest(refreshed)) !== callsOf(manifest),
      problems,
      responseProblems: responses.byAction,
      overlayFindings,
      result,
      ...(failure ? { failure } : {}),
      ...(keep ? { copy } : {}),
    };
  } finally {
    if (!kept) {
      await fs.rm(copy, { recursive: true, force: true });
    }
  }
};

const offline = async (url: string): Promise<string> => {
  throw new Error(`Drift detection records the snapshots offline, but tried to fetch ${url}`);
};

/** The committed artifacts re-recorded offline, and how the handlers handle responses there. */
interface SnapshotCheck {
  readonly result?: UpdateVendorApiResult;
  /** Why recording failed, when it did. */
  readonly failure?: DriftProblem[];
  /** The recording's problems, then the response handling ones. */
  readonly problems: readonly string[];
  readonly responses: ResponseProblems;
}

const checkSnapshot = async (
  connector: ConnectorSpec,
  directory: string,
  now: () => Date
): Promise<SnapshotCheck> => {
  const recorded = await updateVendorApi({
    connector,
    directory,
    check: true,
    trackFields: true,
    fetchText: offline,
    now,
    log: SILENT_LOG,
  }).then(
    (result) => ({ result, problems: result.problems }),
    (error) => ({ failure: problemsOfFailure(error), problems: [errorMessage(error)] })
  );
  const responses = await responseProblemsOf(connector, directory);
  return { ...recorded, problems: [...recorded.problems, ...responses.all], responses };
};

interface SourceChecks {
  /** The sources that are captured, or whose spec didn't load. */
  readonly sources: Record<string, SourceDrift>;
  readonly newerVersions: Record<string, NewerVersion>;
  /** The sources whose `latest` page failed to name a version, and why. */
  readonly newerVersionErrors: Record<string, string>;
}

// Per source, at the same time: whether its spec loads, and whether its vendor names a newer
// version. A captured source is neither fetched, as that would only answer 401, nor has a
// `latest`. A page that fails to name a version is a problem with the page, which a warning
// reports; it is not news about the vendor's API, so it doesn't open an issue.
const checkSources = async ({
  connector,
  manifest,
  loadError,
  fetchText,
  log,
}: {
  readonly connector: ConnectorSpec;
  readonly manifest: VendorApiManifest;
  readonly loadError: (source: ManifestSource) => Promise<string | undefined>;
  readonly fetchText: (url: string) => Promise<string>;
  readonly log: VendorApiLog;
}): Promise<SourceChecks> => {
  const checks = await Promise.all(
    Object.entries(manifest.sources).map(async ([name, source]) => {
      const { latest: where } = source;
      const [error, newer] = await Promise.all([
        source.captured ? undefined : loadError(source),
        where
          ? findNewerVersion({ url: source.url, latest: where }, fetchText).then(
              (version) => ({ version }),
              (pageError: unknown) => ({ pageError: errorMessage(pageError) })
            )
          : undefined,
      ]);
      return { name, source, error, newer };
    })
  );
  const result: SourceChecks = { sources: {}, newerVersions: {}, newerVersionErrors: {} };
  for (const { name, source, error, newer } of checks) {
    if (source.captured) {
      // It is reported even when another source can't be fetched.
      result.sources[name] = { status: 'captured' };
    } else if (error !== undefined) {
      log.warning(`${connector.metadata.id}: ${name} at ${source.url} didn't load: ${error}`);
      result.sources[name] = {
        status: 'unreachable',
        error,
        url: source.url,
        ...protocolFormat(source.format),
      };
    }
    if (newer && 'pageError' in newer) {
      log.warning(
        `${connector.metadata.id}: couldn't check ${name} for a newer version: ${newer.pageError}`
      );
      result.newerVersionErrors[name] = newer.pageError;
    } else if (newer?.version) {
      result.newerVersions[name] = newer.version;
    }
  }
  return result;
};

// Every source of the manifest, as compared or else as not compared, with whether it is pinned
// and what its newer version check found.
const checkedSourcesOf = (
  manifest: VendorApiManifest,
  compared: Readonly<Record<string, SourceDrift>>,
  { newerVersions = {}, newerVersionErrors = {} }: Partial<SourceChecks> = {}
): Record<string, SourceDrift> =>
  Object.fromEntries(
    Object.entries(manifest.sources).map(([name, { url, pinned, format }]) => [
      name,
      {
        ...(compared[name] ?? { status: 'not-compared', url, ...protocolFormat(format) }),
        ...(pinned ? { pinned } : {}),
        ...(name in newerVersions ? { newerVersion: newerVersions[name] } : {}),
        ...(name in newerVersionErrors ? { newerVersionError: newerVersionErrors[name] } : {}),
      },
    ])
  );

// Where each source with a newer version would move to.
const movesOf = (
  manifest: VendorApiManifest,
  newerVersions: Readonly<Record<string, NewerVersion>>
): Record<string, NewerSource> => {
  const moves: Record<string, NewerSource> = {};
  for (const [name, version] of Object.entries(newerVersions)) {
    const { url, latest: where } = manifest.sources[name];
    if (where) {
      moves[name] = {
        ...version,
        url: newerUrlOf({ url, latest: where }, version.latest, version.match),
        ...(where.sentByConnector ? { sentByConnector: true as const } : {}),
      };
    }
  }
  return moves;
};

/**
 * Compares a connector's committed `vendor_api` artifacts with the latest vendor specs: records
 * the actions against both (the latest in a temporary copy, so nothing is written), classifies
 * how each spec changed for the operations the connector calls, and says whether that needs a
 * refresh PR or an issue.
 */
export const detectDrift = async ({
  connector,
  directory,
  fetchText,
  now,
  log,
  diff = createOasdiff(),
  folder,
}: DetectDriftOptions): Promise<ConnectorDrift> => {
  const manifestText = await readOptional(path.join(directory, MANIFEST));
  if (manifestText === undefined) {
    throw new Error(`${connector.metadata.id} has no ${MANIFEST}`);
  }
  const manifest = parseManifest(manifestText);
  const checkedAt = now().toISOString();

  const snapshot = await checkSnapshot(connector, directory, now);
  const knownResponseProblems = new Set(snapshot.responses.keys);

  // Each document is fetched once, for the reachability check and the recording alike.
  const fetched = new Map<string, Promise<string>>();
  const fetchOnce = (url: string) => {
    const text = fetched.get(url) ?? fetchText(url);
    fetched.set(url, text);
    return text;
  };
  // Each spec is loaded once, for the reachability check and the recordings alike.
  const loaders = createSpecLoadersOnce();
  // Why a source's spec doesn't load, if it doesn't, loading it as recording would.
  const loadError = async (source: ManifestSource): Promise<string | undefined> => {
    try {
      await (isProtocolFormat(source.format)
        ? loaders.protocol({
            url: source.url,
            fetchText: fetchOnce,
            format: source.format,
            endpoints: source.endpoints ?? [],
            tools: source.tools,
          })
        : loaders.vendor(source.url, fetchOnce, source));
      return undefined;
    } catch (error) {
      return errorMessage(error);
    }
  };
  const sourceChecks = await checkSources({
    connector,
    manifest,
    loadError,
    fetchText: fetchOnce,
    log,
  });
  const { newerVersions } = sourceChecks;

  // With a newer version to check, the regenerated artifacts stay as what it is compared with.
  const latest = Object.values(sourceChecks.sources).some(({ status }) => status === 'unreachable')
    ? undefined
    : await compareWithLatest({
        connector,
        directory,
        manifest,
        keep: Object.keys(newerVersions).length > 0,
        loaders,
        fetchText: fetchOnce,
        now,
        diff,
        knownResponseProblems,
      });
  // When another source didn't load there is no comparison, so the sources that did load are
  // reported as not compared rather than left out.
  const checked = checkedSourcesOf(manifest, latest?.sources ?? sourceChecks.sources, sourceChecks);

  const overlayText = await readOptional(path.join(directory, OVERLAY));
  const overlay = overlayText ? (parseSpecText(overlayText) as OverlayDocument) : undefined;
  const serversCorrection = overlay?.actions.findIndex(({ target }) =>
    /^\$\.servers\b/.test(target.trim())
  );

  // The drift against one comparison: the latest specs, or the newer versions.
  const driftOf = (
    comparison: LatestComparison | undefined,
    sourcesOf: Readonly<Record<string, SourceDrift>>
  ): ConnectorDrift => {
    const latestSpecs = comparison?.result?.specs;
    const actions = Object.keys(recordedActionsOf(connector))
      .sort()
      .map((action) =>
        describeAction({
          action,
          manifest,
          snapshotResult: snapshot.result,
          latestResult: comparison?.result,
          snapshotSpecs: snapshot.result?.specs,
          latestSpecs,
          snapshotResponseProblems: snapshot.responses.byAction,
          latestResponseProblems: comparison?.responseProblems,
        })
      );
    const drift = {
      connector: connector.metadata.id,
      sources: sourcesOf,
      operationsChanged: comparison?.operationsChanged ?? false,
      snapshotProblems: snapshot.problems,
      ...(comparison ? { latestProblems: comparison.problems } : {}),
      verdict: verdictOf(snapshot.problems, comparison?.problems),
      overlayFindings: comparison?.overlayFindings ?? [],
      displayName: connector.metadata.displayName,
      ...(folder === undefined ? {} : { folder }),
      checkedAt,
      actions,
      coverage: driftCoverageOf(manifest, actions),
      otherProblems: {
        snapshot: snapshot.result?.otherProblems ?? snapshot.failure ?? [],
        ...(comparison
          ? { latest: comparison.result?.otherProblems ?? comparison.failure ?? [] }
          : {}),
      },
      staleCorrections: (comparison?.result?.staleOverlayActions ?? []).map((index) =>
        describeStaleCorrection(index, overlay, latestSpecs)
      ),
      ...(serversCorrection === undefined || serversCorrection < 0 ? {} : { serversCorrection }),
    };
    return { ...drift, outcome: outcomeOf(drift) };
  };

  // The connector against the newer versions, as if its sources had moved to them, compared with
  // the artifacts regenerated from the latest specs in `baseline`: what moving changes on top of
  // the refresh, which stays the same from week to week while neither version changes.
  const checkNewer = async (baseline: string, skipped?: string): Promise<NewerVersionCheck> => {
    const moves = movesOf(manifest, newerVersions);
    const sentByConnector = Object.values(moves).some((move) => move.sentByConnector === true);
    if (skipped !== undefined) {
      return { sources: moves, validates: false, sentByConnector, error: skipped };
    }
    const moved: VendorApiManifest = {
      ...manifest,
      sources: {
        ...manifest.sources,
        ...Object.fromEntries(
          Object.entries(moves).map(([name, { url }]) => [name, { ...manifest.sources[name], url }])
        ),
      },
    };
    const loadErrors = await Promise.all(
      Object.entries(moves).map(async ([name, { url }]) => ({
        name,
        url,
        error: await loadError(moved.sources[name]),
      }))
    );
    const unloaded = loadErrors.find(({ error }) => error !== undefined);
    if (unloaded) {
      const { name, url, error } = unloaded;
      log.warning(
        `${connector.metadata.id}: the newer version of ${name} at ${url} didn't load: ${error}`
      );
      return {
        sources: moves,
        validates: false,
        sentByConnector,
        error: `${name} at ${url} didn't load: ${error}`,
      };
    }
    // Whatever goes wrong here is about the newer versions, not the connector's latest specs.
    try {
      const baselineText = await readOptional(path.join(baseline, MANIFEST));
      const comparison = await compareWithLatest({
        connector,
        directory: baseline,
        manifest: baselineText ? parseManifest(baselineText) : manifest,
        moved,
        loaders,
        fetchText: fetchOnce,
        now,
        diff,
        knownResponseProblems,
      });
      const drift = driftOf(comparison, checkedSourcesOf(moved, comparison.sources));
      return { sources: moves, validates: drift.outcome !== 'issue', sentByConnector, drift };
    } catch (error) {
      log.warning(
        `${connector.metadata.id}: couldn't check the newer versions: ${errorMessage(error)}`
      );
      return { sources: moves, validates: false, sentByConnector, error: errorMessage(error) };
    }
  };

  const current = driftOf(latest, checked);
  // Only once the latest specs compared: with a source unreachable, the connector has an issue
  // anyway. When they need an issue, nothing moves either, so the newer versions only get URLs.
  try {
    if (!latest?.copy) {
      return current;
    }
    const newer = await checkNewer(
      latest.copy,
      current.outcome === 'issue'
        ? 'Not checked, as the latest specs need an issue first.'
        : undefined
    );
    return { ...current, newer };
  } finally {
    if (latest?.copy) {
      await fs.rm(latest.copy, { recursive: true, force: true });
    }
  }
};

const mergeFieldUse = (
  ...uses: ReadonlyArray<Readonly<Record<string, RecordedFieldUse>> | undefined>
): Record<string, RecordedFieldUse> => {
  const merged: Record<string, FieldUse> = {};
  const recordings: Record<string, RecordedFieldUse[]> = {};
  for (const byOperation of uses) {
    for (const [key, use] of Object.entries(byOperation ?? {})) {
      const entry = (merged[key] ??= createFieldUse());
      for (const kind of FIELD_USE_KINDS) {
        use[kind]?.forEach((field) => entry[kind].add(field));
      }
      (recordings[key] ??= []).push(use);
    }
  }
  // What one recording dropped stays dropped only if no other passed it along.
  for (const [key, entry] of Object.entries(merged)) {
    entry.dropped.clear();
    droppedByAll(recordings[key]).forEach((field) => entry.dropped.add(field));
  }
  return Object.fromEntries(
    Object.entries(merged).map(([key, use]) => [key, toRecordedFieldUse(use)])
  );
};

// The SDL a run recorded for a GraphQL source.
const sdlOf = (result: UpdateVendorApiResult | undefined, source: string): string | undefined => {
  const spec = result?.protocols[source];
  return spec?.format === 'graphql' ? spec.sdl : undefined;
};

const describeAction = ({
  action,
  manifest,
  snapshotResult,
  latestResult,
  snapshotSpecs,
  latestSpecs,
  snapshotResponseProblems = {},
  latestResponseProblems = {},
}: {
  readonly action: string;
  readonly manifest: VendorApiManifest;
  readonly snapshotResult?: UpdateVendorApiResult;
  readonly latestResult?: UpdateVendorApiResult;
  readonly snapshotSpecs?: Readonly<Record<string, OpenApiDocument>>;
  readonly latestSpecs?: Readonly<Record<string, OpenApiDocument>>;
  readonly snapshotResponseProblems?: ResponseProblems['byAction'];
  readonly latestResponseProblems?: ResponseProblems['byAction'];
}): ActionDrift => {
  const isGraphQL = (source: string) => manifest.sources[source]?.format === 'graphql';
  // A GraphQL call names its root field (`query boards`), which stands in for a method and path.
  const callOf = (call: ManifestCall): { method: string; path: string } | undefined =>
    isNamedCall(call) ? graphQLRootFieldOf(call.name) : { method: call.method, path: call.path };
  const operations = (manifest.operations[action] ?? []).flatMap((call) => {
    const { source } = call;
    const named = callOf(call);
    if (!named) {
      // An MCP tool is named rather than addressed by method and path, so it has no location in
      // an OpenAPI document and nothing to compare field by field.
      return isNamedCall(call) ? [{ source, method: '', path: '', operation: call.name }] : [];
    }
    const { method, path: opPath } = named;
    const document = latestSpecs?.[source];
    const schema = sdlOf(latestResult, source);
    const latest = isGraphQL(source)
      ? schema && locateGraphQLRootField(schema, { method, path: opPath })
      : document && locateOperation(document, opPath, method);
    return [
      {
        source,
        method,
        path: opPath,
        operation: `${method.toUpperCase()} ${opPath}`,
        ...(latest ? { latest } : {}),
      },
    ];
  });
  const recorded = [snapshotResult, latestResult].filter(
    (result): result is UpdateVendorApiResult => result?.fieldUse !== undefined
  );
  const fieldUse = mergeFieldUse(...recorded.map((result) => result.fieldUse?.[action]));
  const tracked =
    recorded.length > 0 && recorded.every((result) => !result.untracked?.includes(action));
  // Where the operation still is in the latest spec, the fields it reads are compared.
  const fieldChanges = operations.flatMap(({ source, method, path: opPath, operation, latest }) => {
    const fields = fieldUse[`${source} ${operation}`]?.read ?? [];
    if (isGraphQL(source)) {
      const [committed, current] = [sdlOf(snapshotResult, source), sdlOf(latestResult, source)];
      return committed && current && fields.length > 0
        ? compareGraphQLFields(
            committed,
            current,
            { method, path: opPath },
            fields,
            fieldUse[`${source} ${operation}`]?.aliased,
            fieldUse[`${source} ${operation}`]?.conditions
          ).map(({ field, changes }) => ({ operation, field, changes }))
        : [];
    }
    const [before, after] = [snapshotSpecs?.[source], latestSpecs?.[source]];
    if (!before || !after || fields.length === 0 || latest?.status === 'missing') {
      return [];
    }
    return compareFields({
      before,
      after,
      method,
      path: opPath,
      latestPath: latest?.status === 'moved' ? latest.path : opPath,
      fields,
    }).map(({ field, changes }) => ({ operation, field, changes }));
  });
  // GraphQL changes name a type's field, so the field use is resolved to those too.
  const graphqlUse = Object.fromEntries(
    operations.flatMap(({ source, method, path: opPath, operation }) => {
      const key = `${source} ${operation}`;
      const schema = sdlOf(snapshotResult, source) ?? sdlOf(latestResult, source);
      const resolved =
        isGraphQL(source) && schema && fieldUse[key]
          ? resolveGraphQLFieldUse(schema, { method, path: opPath }, fieldUse[key])
          : undefined;
      return resolved ? [[key, resolved] as const] : [];
    })
  );
  return {
    action,
    operations: operations.map(({ source, operation, latest }) => ({
      source,
      operation,
      ...(latest ? { latest } : {}),
    })),
    unmatched: (manifest.unmatched?.[action] ?? []).map(
      ({ method, path: requestPath, reason }) => ({
        operation: `${method.toUpperCase()} ${requestPath}`,
        reason,
      })
    ),
    snapshotProblems: [
      ...(snapshotResult?.problemsByAction[action] ?? []),
      ...(snapshotResponseProblems[action] ?? []),
    ],
    ...(latestResult
      ? {
          latestProblems: [
            ...(latestResult.problemsByAction[action] ?? []),
            ...(latestResponseProblems[action] ?? []),
          ],
          latestViolations: latestResult.violatedOperationsByAction[action] ?? [],
        }
      : {}),
    ...(recorded.length > 0 ? { fieldUse, tracked, fieldChanges } : {}),
    ...(Object.keys(graphqlUse).length > 0 ? { graphqlUse } : {}),
  };
};

// `$.paths['/items/{id}'].put…` targets the path `/items/{id}`.
const TARGET_PATH = /^\$\.paths\[['"]([^'"]+)['"]\]/;

const describeStaleCorrection = (
  index: number,
  overlay: OverlayDocument | undefined,
  latestSpecs: Readonly<Record<string, OpenApiDocument>> | undefined
): StaleCorrection => {
  const target = overlay?.actions[index]?.target.trim() ?? '';
  const targetPath = target.match(TARGET_PATH)?.[1];
  if (targetPath === undefined || latestSpecs === undefined) {
    return { index, target };
  }
  // Present or moved in any source counts, as an overlay action applies to every source.
  const locations = Object.values(latestSpecs).map((document) =>
    locateOperation(document, targetPath)
  );
  const latest =
    locations.find(({ status }) => status === 'present') ??
    locations.find(({ status }) => status === 'moved') ??
    ({ status: 'missing' } as const);
  return { index, target, latest };
};
