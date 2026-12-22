/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_STORED_OBSERVABLES_PER_CASE } from '../../../common/constants';
import type { GetAllObservablesRequest } from '../../../common/types/api';
import { GetAllObservablesRequestSchema } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import { createCaseError } from '../../common/error';
import { decodeWithExcessOrThrowZod } from '../../common/runtime_types';
import { compareIds, compareSortValues, getSortValues } from '../../services/observables/utils';
import type { CasesClient, CasesClientArgs } from '..';
import { getAuthorizedCases, getKeysInCommon, toDedupeKey } from './observables_in_common';

const compareOldestFirst = (a: Observable, b: Observable): number =>
  compareSortValues(getSortValues(a, 'createdAt'), getSortValues(b, 'createdAt'), 'asc') ||
  compareIds(a.id, b.id);

/**
 * Returns up to 10,000 observables of a case from both stores in one call, oldest first, then by
 * type key, value, and ID. A case holds at most 10,000, so this is all of them. With
 * `inCommonWithCaseId`, only the ones whose type key and value that case also holds, matched exactly
 * as similar cases matches them.
 */
export const getAllObservables = async (
  params: GetAllObservablesRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<Observable[]> => {
  const {
    services: { observableService },
    logger,
  } = clientArgs;

  try {
    const { caseId, typeKeys, inCommonWithCaseId } = decodeWithExcessOrThrowZod(
      GetAllObservablesRequestSchema
    )(params);
    const { theCase, otherCase } = await getAuthorizedCases(caseId, inCommonWithCaseId, clientArgs);
    const inCommon = await getKeysInCommon(
      otherCase,
      theCase.attributes.owner,
      clientArgs,
      casesClient
    );

    const typeKeySet = typeKeys != null && typeKeys.length > 0 ? new Set(typeKeys) : undefined;
    const inField = (theCase.attributes.observables ?? []).filter(
      ({ typeKey, value }) =>
        (typeKeySet == null || typeKeySet.has(typeKey)) &&
        (inCommon == null || inCommon.keySet.has(toDedupeKey({ typeKey, value })))
    );
    // The full limit, not the limit minus the field's count: over the limit, a field observable
    // can be newer than the objects it would otherwise push out.
    const { items, total } = await observableService.getter.findPage({
      caseId: theCase.id,
      perPage: MAX_STORED_OBSERVABLES_PER_CASE,
      sortField: 'createdAt',
      sortOrder: 'asc',
      typeKeys,
      keys: inCommon?.keys,
    });
    const inType = items.map(({ observable }) => observable);

    // Adds that run at the same time, or a saved object import, can take a case past its limit.
    const held = inField.length + total;
    if (held > MAX_STORED_OBSERVABLES_PER_CASE) {
      logger.warn(
        `Case ${theCase.id} holds ${held} observables, more than the limit of ${MAX_STORED_OBSERVABLES_PER_CASE}. Returning the oldest ${MAX_STORED_OBSERVABLES_PER_CASE}.`
      );
    }

    return [...inField, ...inType]
      .sort(compareOldestFirst)
      .slice(0, MAX_STORED_OBSERVABLES_PER_CASE);
  } catch (error) {
    throw createCaseError({
      message: `Failed to get all observables of case id: ${params.caseId}: ${error}`,
      error,
      logger,
    });
  }
};
