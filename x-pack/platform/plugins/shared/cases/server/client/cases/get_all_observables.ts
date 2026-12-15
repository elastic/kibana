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
import { Operations } from '../../authorization';
import { createCaseError } from '../../common/error';
import { decodeWithExcessOrThrowZod } from '../../common/runtime_types';
import { compareIds, compareSortValues, getSortValues } from '../../services/observables/utils';
import type { CasesClientArgs } from '../types';

const compareOldestFirst = (a: Observable, b: Observable): number =>
  compareSortValues(getSortValues(a, 'createdAt'), getSortValues(b, 'createdAt'), 'asc') ||
  compareIds(a.id, b.id);

/**
 * Returns up to 10,000 observables of a case from both stores in one call, oldest first, then by
 * type key, value, and ID. A case holds at most 10,000, so this is all of them.
 */
export const getAllObservables = async (
  params: GetAllObservablesRequest,
  clientArgs: CasesClientArgs
): Promise<Observable[]> => {
  const {
    services: { caseService, observableService },
    authorization,
    logger,
  } = clientArgs;

  try {
    const { caseId, typeKeys } = decodeWithExcessOrThrowZod(GetAllObservablesRequestSchema)(params);
    const theCase = await caseService.getCase({ id: caseId });

    await authorization.ensureAuthorized({
      operation: Operations.findObservables,
      entities: [{ id: theCase.id, owner: theCase.attributes.owner }],
    });

    const typeKeySet = typeKeys != null && typeKeys.length > 0 ? new Set(typeKeys) : undefined;
    const inField = (theCase.attributes.observables ?? []).filter(
      ({ typeKey }) => typeKeySet == null || typeKeySet.has(typeKey)
    );
    // The full limit, not the limit minus the field's count: over the limit, a field observable
    // can be newer than the objects it would otherwise push out.
    const { observables: inType, total } = await observableService.getter.findOldestForCase({
      caseId: theCase.id,
      size: MAX_STORED_OBSERVABLES_PER_CASE,
      typeKeys,
    });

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
