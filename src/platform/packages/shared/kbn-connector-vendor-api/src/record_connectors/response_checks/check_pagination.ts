/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { get } from 'lodash';
import type { ContractRequest, Responder } from '../../emulator/contract/types';
import type { PaginatedOperation } from '../../emulator/engine/pagination_descriptor';
import type { ActionUnderCheck, DiscoveredOperation, OptOuts } from './checked_action';
import type { ResponseHandlingFinding } from './response_findings';
import { operationLabel, sameOperation } from '../../shared/common/matched_operation';
import { JSON_HEADERS } from '../../emulator/contract/json_headers';
import { isOperation } from './checked_action';
import { errorMessage } from '../../emulator/schema/error_message';

// The emulator's page size when a request names none.
const DEFAULT_PAGE_SIZE = 10;

// The largest collection a check builds, so a vendor with a big default page size isn't
// answered with an enormous one; larger multi-page checks are skipped.
const MAX_COLLECTION_SIZE = 2500;

// Requests to a paginated operation beyond the pages its collection has.
const EXTRA_REQUESTS = 3;

// The scalars that appear in only one of the items, which tell it apart from the others.
const identifiersOf = (items: readonly unknown[]): Array<readonly string[]> => {
  const leavesOf = (value: unknown): string[] =>
    typeof value === 'string' || typeof value === 'number'
      ? [String(value)]
      : value !== null && typeof value === 'object'
        ? Object.values(value).flatMap(leavesOf)
        : [];
  const perItem = items.map((item) => new Set(leavesOf(item)));
  const occurrences = new Map<string, number>();
  for (const leaves of perItem) {
    for (const leaf of leaves) {
      occurrences.set(leaf, (occurrences.get(leaf) ?? 0) + 1);
    }
  }
  return perItem.map((leaves) => [...leaves].filter((leaf) => occurrences.get(leaf) === 1));
};

// Every string and number in a value, as strings, so whole values can be compared.
const scalarsOf = (value: unknown): Set<string> => {
  const scalars = new Set<string>();
  const visit = (node: unknown) => {
    if (typeof node === 'string' || typeof node === 'number') {
      scalars.add(String(node));
    } else if (node !== null && typeof node === 'object') {
      Object.values(node).forEach(visit);
    }
  };
  visit(value);
  return scalars;
};

// The page size the handler asks for, as its requests carry it, else the descriptor's default.
const pageSizeOf = (
  { pagination }: PaginatedOperation,
  requests: readonly ContractRequest[]
): number => {
  const { request } = pagination;
  const sizeParam = request && 'sizeParam' in request ? request.sizeParam : undefined;
  const location = request && 'in' in request ? (request.in ?? 'query') : 'query';
  const asked = requests.map(({ query, body, headers }) =>
    Number(
      sizeParam === undefined
        ? undefined
        : location === 'query'
          ? query[sizeParam]
          : location === 'header'
            ? headers[sizeParam.toLowerCase()]
            : get(body, sizeParam)
    )
  );
  const size = asked.find((candidate) => Number.isInteger(candidate) && candidate > 0);
  const declared = 'defaultSize' in pagination ? pagination.defaultSize : undefined;
  return size ?? declared ?? DEFAULT_PAGE_SIZE;
};

export const checkPagination = async (
  { action, open, baselineOf }: ActionUnderCheck,
  discovered: readonly DiscoveredOperation[],
  pagination: readonly PaginatedOperation[],
  optOuts: OptOuts
): Promise<ResponseHandlingFinding[]> => {
  const findings: ResponseHandlingFinding[] = [];
  for (const { operation, input, requests: asked } of discovered) {
    const paginated = pagination.find((entry) => sameOperation(entry.operation, operation));
    if (!paginated || optOuts.covers('pagination', operation)) {
      continue;
    }
    const label = operationLabel(operation);
    const pageSize = pageSizeOf(paginated, asked);
    // Two and a half pages, or one and a bit where pages are too large for that.
    const several = pageSize * 2 + 1 <= MAX_COLLECTION_SIZE ? pageSize * 2 + 1 : pageSize + 1;
    const sizes = [...new Set([0, 1, pageSize, several])].filter(
      (size) => size <= MAX_COLLECTION_SIZE
    );
    // A handler that fails with typical responses too has a problem other than paging, so its
    // failures aren't reported. Fixture `responses` that answer the paginated operation itself
    // leave it nothing to page.
    const baseline = await baselineOf(input);
    if (baseline?.overridden.has(label)) {
      findings.push({ kind: 'check-skipped', action, check: 'pagination', operation: label });
      continue;
    }
    const { itemsPath } = paginated.pagination.response;
    for (const collectionSize of sizes) {
      const bound = Math.ceil(collectionSize / pageSize) + EXTRA_REQUESTS;
      let requests = 0;
      let exceeded = false;
      const served: unknown[] = [];
      const respond: Responder = async (target, _request, context) => {
        if (!isOperation(target, operation)) {
          return context.next();
        }
        requests++;
        if (requests > bound) {
          exceeded = true;
          return {
            statusCode: 500,
            headers: JSON_HEADERS,
            body: { error: 'The handler requested more pages than the collection has' },
          };
        }
        const response = await context.next();
        // An empty path means the body is the collection.
        const items = itemsPath === '' ? response.body : get(response.body, itemsPath);
        served.push(...(Array.isArray(items) ? items : []));
        return response;
      };
      const { runAction } = await open({
        respond,
        collectionSize,
        overrides: baseline?.overrides ?? false,
      });
      const base = { action, operation: label, collectionSize };
      let result: unknown;
      let failure: string | undefined;
      try {
        result = await runAction(action, input);
      } catch (error) {
        failure = errorMessage(error);
      }
      if (exceeded) {
        findings.push({ kind: 'pagination-unbounded', ...base, requests });
        continue;
      }
      if (failure !== undefined) {
        if (baseline !== undefined) {
          findings.push({ kind: 'pagination-failure', ...base, message: failure });
        }
        continue;
      }
      // A single request leaves paging to the caller, so the first page is all there is.
      if (requests > 1 && served.length < collectionSize) {
        findings.push({ kind: 'pagination-incomplete', ...base, served: served.length });
      }
      // Only a result that has some of the items but not all counts, as a handler may
      // transform items until none of their values are left to find. Whole values are
      // compared, as `item-1` isn't in a result that has only `item-10`.
      const present = scalarsOf(result);
      const found = identifiersOf(served)
        .filter((identifiers) => identifiers.length > 0)
        .map((identifiers) => identifiers.some((identifier) => present.has(identifier)));
      const missing = found.some(Boolean) ? found.filter((here) => !here).length : 0;
      if (missing > 0) {
        findings.push({ kind: 'pagination-dropped-items', ...base, missing });
      }
    }
  }
  return findings;
};
