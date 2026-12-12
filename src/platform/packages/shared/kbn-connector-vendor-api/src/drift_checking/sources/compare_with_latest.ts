/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type { DiffSpecs, OasdiffEntry } from '../spec_diff/run_oasdiff';
import type { ChangeKind, DetectDriftOptions, SourceDrift, SpecChange } from '../drift_types';
import { isRecord } from '../../emulator/schema/schema_walk';
import { namedComponentOf } from '../spec_diff/oasdiff_text';
import type {
  ManifestSource,
  ProtocolFormat,
  VendorApiManifest,
} from '../../shared/common/manifest';
import { toStableJson } from '../../shared/common/stable_json';
import type { SnapshotDocuments } from '../spec_diff/field_type';
import { fieldTypesOf } from '../spec_diff/field_type';
import type { GraphQLRootField } from '../graphql/graphql_schema';
import { isNamedCall, isProtocolFormat, serializeManifest } from '../../shared/common/manifest';
import { graphQLRootFieldOf } from '../../shared/common/matched_operation';
import { diffGraphQLSchemas } from '../graphql/graphql_drift';
import { diffProtocolSnapshots } from '../spec_diff/protocol_diff';
import type { ResponseProblems } from './response_problems';
import type { UpdateVendorApiResult } from '../../record_connectors/record/update_vendor_api_types';
import type { DriftProblem } from '../../shared/common/problems';
import type { SpecLoaders } from '../../shared/spec/spec_loaders';
import {
  MANIFEST,
  readManifest,
  readOptional,
  SILENT_LOG,
  snapshotFile,
} from '../../shared/common/vendor_api_files';
import { updateVendorApi } from '../../record_connectors/record/update_vendor_api';
import { problemsOfFailure, responseProblemsOf } from './response_problems';
import { eventProblemsOf } from '../../record_connectors/events/check_event_fixtures';
import { webhooksAsOperations } from '../../shared/spec/webhooks';
import { errorMessage } from '../../emulator/schema/error_message';
import { serverUrls } from '../spec_diff/locate_operation';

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

// What the actions call; `apiVersion` and `fetchedAt` change without the contract changing.
const callsOf = ({ operations, unmatched }: VendorApiManifest): string =>
  toStableJson({ operations, unmatched: unmatched ?? {} });

const parseSnapshot = (text: string | undefined): unknown => {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};

// `oasdiff` only compares paths, so a snapshot's webhooks are compared as operations answering
// the body the vendor sends: what changes in it is what the connector reads.
const withWebhooksAsOperations = (text: string | undefined): string | undefined => {
  const document = parseSnapshot(text);
  if (!isRecord(document)) {
    return text;
  }
  const withOperations = webhooksAsOperations(document);
  return withOperations === document ? text : JSON.stringify(withOperations);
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
    const [before, after] = [committed, current].map(withWebhooksAsOperations);
    const entries = await diff(before ?? '{}', after ?? '{}');
    const documents = { committed: parseSnapshot(before), current: parseSnapshot(after) };
    const latest = isRecord(latestDocument) ? webhooksAsOperations(latestDocument) : latestDocument;
    return entries
      ?.filter((entry) => !stillInSpec(entry, latest))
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

// Only GraphQL, MCP and JSON-RPC snapshots are named after their format; the rest are OpenAPI.
export const protocolFormat = (format: ManifestSource['format']): { format?: ProtocolFormat } =>
  isProtocolFormat(format) ? { format } : {};

export interface LatestComparison {
  readonly sources: Record<string, SourceDrift>;
  readonly operationsChanged: boolean;
  readonly problems: readonly string[];
  /** The response handling problems by action, beyond those against the snapshots. */
  readonly responseProblems: ResponseProblems['byAction'];
  /** Undefined when recording against the latest specs failed outright. */
  readonly result?: UpdateVendorApiResult;
  /** The problems of such a failure, which has no result to take them from. */
  readonly failure?: readonly DriftProblem[];
  /** With `keep`, the copy with the regenerated artifacts, which the caller removes. */
  readonly copy?: string;
}

// Regenerates the artifacts from the latest specs in a temporary copy of the folder, and
// compares them with the ones in `directory`. With `moved`, the copy's manifest points its sources
// elsewhere first, such as at the newer versions their vendors name. With `keep`, the copy stays
// for the caller, to compare something else against.
export const compareWithLatest = async ({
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
  knownEventProblems = new Set(),
}: Pick<DetectDriftOptions, 'connector' | 'directory' | 'fetchText' | 'now'> & {
  readonly manifest: VendorApiManifest;
  readonly moved?: VendorApiManifest;
  readonly keep?: boolean;
  readonly loaders: SpecLoaders;
  readonly diff: DiffSpecs;
  /** The response handling problems against the snapshots, which aren't drift. */
  readonly knownResponseProblems: ReadonlySet<string>;
  /** The event problems against the snapshots, which aren't drift either. */
  readonly knownEventProblems?: ReadonlySet<string>;
}): Promise<LatestComparison> => {
  const copy = await fs.mkdtemp(path.join(os.tmpdir(), 'connector-drift-'));
  let kept = false;
  try {
    await fs.cp(directory, copy, { recursive: true });
    if (moved) {
      await fs.writeFile(path.join(copy, MANIFEST), serializeManifest(moved));
    }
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
      log: SILENT_LOG,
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
    // Event fixtures checked against the latest webhooks, such as a body missing a field the
    // vendor now requires.
    const events = result
      ? (await eventProblemsOf(connector, copy)).filter(
          (problem) => !knownEventProblems.has(problem)
        )
      : [];
    const problems = [...recorded, ...responses.all, ...events];
    const refreshed = await readManifest(copy);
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
      operationsChanged: refreshed !== undefined && callsOf(refreshed) !== callsOf(manifest),
      problems,
      responseProblems: responses.byAction,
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
