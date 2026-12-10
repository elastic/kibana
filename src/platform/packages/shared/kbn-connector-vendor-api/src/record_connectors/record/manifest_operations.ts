/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { ActionsRecording } from './record_actions';
import type {
  ManifestCall,
  ManifestOperation,
  ManifestPagination,
  UnmatchedRequest,
  VendorApiManifest,
} from '../../shared/common/manifest';
import type { Problems } from './classify_findings';
import { isNamedCall, matchesPathTemplate } from '../../shared/common/manifest';
import { operationLabel } from '../../shared/common/matched_operation';
import { assessPagination } from './propose_pagination';
import { MANIFEST, OVERLAY } from '../../shared/common/vendor_api_files';

/**
 * The recorded operations as the manifest lists them, with the pagination the manifest declares,
 * or one proposed from the spec for review.
 */
export const manifestOperationsOf = ({
  recording,
  previous,
  specs,
  problems,
  warnings,
}: {
  readonly recording: ActionsRecording;
  readonly previous: VendorApiManifest | undefined;
  readonly specs: Readonly<Record<string, OpenApiDocument>>;
  readonly problems: Problems;
  readonly warnings: Set<string>;
}): VendorApiManifest['operations'] => {
  // Assessed operations too, so each is proposed or reported once across actions.
  const declared = new Map<string, ManifestPagination | undefined>(
    Object.values(previous?.operations ?? {})
      .flat()
      .flatMap((call) => {
        if (isNamedCall(call) || !call.pagination) {
          return [];
        }
        const { pagination, ...entry } = call;
        return [[operationLabel(entry), pagination] as const];
      })
  );
  const paginationOf = (operation: ManifestOperation): ManifestPagination | undefined => {
    const key = operationLabel(operation);
    if (declared.has(key)) {
      return declared.get(key);
    }
    const assessment = assessPagination(specs[operation.source], operation);
    const proposed = assessment.listLike ? assessment.proposal : undefined;
    if (assessment.listLike && proposed) {
      warnings.add(
        `${key}: proposed "pagination" from ${proposed.basis} in ${MANIFEST}; review it`
      );
    } else if (assessment.listLike) {
      const { source, method, path: operationPath } = operation;
      problems.addOther({
        kind: 'undeclared-pagination',
        operation: operationLabel({ method, path: operationPath }),
        source,
        reason: assessment.reason,
      });
    }
    declared.set(key, proposed?.pagination);
    return proposed?.pagination;
  };
  return Object.fromEntries(
    Object.entries(recording.operations).map(([action, entries]) => [
      action,
      entries.map((entry): ManifestCall => {
        if (isNamedCall(entry)) {
          return entry;
        }
        const pagination = paginationOf(entry);
        return pagination ? { ...entry, pagination } : entry;
      }),
    ])
  );
};

/**
 * The requests that matched no operation, as the manifest acknowledges them. Any other is a
 * problem: with an operation whose schema is broken, or with the spec.
 */
export const reconcileUnmatched = ({
  recording,
  previous,
  problems,
  fetchAll,
}: {
  readonly recording: ActionsRecording;
  readonly previous: VendorApiManifest | undefined;
  readonly problems: Problems;
  readonly fetchAll: boolean;
}): Record<string, UnmatchedRequest[]> => {
  // Operations the emulator left out for their broken schemas, which their requests match instead.
  const brokenOperationOf = (method: string, requestPath: string) =>
    recording.invalidOperations.find(({ operation }) => {
      const [brokenMethod, template] = operation.split(' ');
      return (
        brokenMethod.toLowerCase() === method.toLowerCase() &&
        matchesPathTemplate(template, requestPath)
      );
    });
  const unmatched: Record<string, UnmatchedRequest[]> = {};
  for (const [action, requests] of Object.entries(recording.unmatched)) {
    for (const { method, path: requestPath } of requests) {
      const acknowledged = previous?.unmatched?.[action]?.find(
        (entry) => entry.method === method && matchesPathTemplate(entry.path, requestPath)
      );
      if (acknowledged) {
        if (!unmatched[action]?.includes(acknowledged)) {
          unmatched[action] = [...(unmatched[action] ?? []), acknowledged];
        }
        continue;
      }
      const broken = brokenOperationOf(method, requestPath);
      if (broken) {
        problems.add(
          `calls ${broken.operation}, whose schema in the spec is invalid (${broken.location}): ${broken.message}; correct the spec in ${OVERLAY}`,
          action
        );
      } else {
        const refreshHint = fetchAll ? '' : '; if it is new to the connector, rerun with --refresh';
        problems.add(
          `${operationLabel({ method, path: requestPath })} matches no operation of any source; correct the spec in ${OVERLAY}, or add it to "unmatched" in ${MANIFEST} with a reason${refreshHint}`,
          action
        );
      }
    }
  }
  return unmatched;
};
