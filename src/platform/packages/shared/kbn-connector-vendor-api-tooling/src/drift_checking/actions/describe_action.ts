/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { OverlayDocument } from '../../emulator/protocols/openapi/overlay/apply_overlay';
import type { RecordedFieldUse } from '../../record_connectors/record/recorded_field_use';
import type { FieldUse } from '../../record_connectors/contract/field_use';
import {
  createFieldUse,
  droppedByAll,
  FIELD_USE_KINDS,
} from '../../record_connectors/contract/field_use';
import { toRecordedFieldUse } from '../../record_connectors/record/recorded_field_use';
import type { UpdateVendorApiResult } from '../../record_connectors/record/update_vendor_api_types';
import type { ManifestCall, VendorApiManifest } from '../../shared/common/manifest';
import type { ResponseProblems } from '../sources/response_problems';
import type { ActionDrift, ActionFieldChange, StaleCorrection } from '../drift_types';
import { isNamedCall } from '../../shared/common/manifest';
import { graphQLRootFieldOf, operationLabel } from '../../shared/common/matched_operation';
import { compareGraphQLFields } from './compare_graphql_fields';
import { resolveGraphQLFieldUse } from '../graphql/resolve_graphql_field_use';
import { locateGraphQLRootField } from '../graphql/graphql_schema';
import { locateOperation } from '../spec_diff/locate_operation';
import { compareFields } from './compare_fields';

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

export const describeAction = ({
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
        operation: operationLabel({ method, path: opPath }),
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
  const fieldChanges = operations.flatMap(
    ({ source, method, path: opPath, operation, latest }): ActionFieldChange[] => {
      const key = operationLabel({ source, method, path: opPath });
      const fields = fieldUse[key]?.read ?? [];
      if (isGraphQL(source)) {
        const [committed, current] = [sdlOf(snapshotResult, source), sdlOf(latestResult, source)];
        return committed && current && fields.length > 0
          ? compareGraphQLFields(
              committed,
              current,
              { method, path: opPath },
              fields,
              fieldUse[key]?.aliased,
              fieldUse[key]?.conditions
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
      }).map(({ field, changes, newValues, newValueType }) => ({
        operation,
        field,
        changes,
        ...(newValues ? { newValues } : {}),
        ...(newValueType ? { newValueType } : {}),
      }));
    }
  );
  // GraphQL changes name a type's field, so the field use is resolved to those too.
  const graphqlUse = Object.fromEntries(
    operations.flatMap(({ source, method, path: opPath }) => {
      const key = operationLabel({ source, method, path: opPath });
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
      ({ method, path: requestPath, reason, status }) => ({
        operation: operationLabel({ method, path: requestPath }),
        reason,
        ...(status ? { status } : {}),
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

export const describeStaleCorrection = (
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
