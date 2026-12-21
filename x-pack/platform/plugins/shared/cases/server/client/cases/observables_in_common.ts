/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import { Operations } from '../../authorization';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import type { ObservableKey } from '../../services/observables';
import type { CasesClient, CasesClientArgs } from '..';
import { getAvailableObservableTypes } from '../observable_types';

/** The type key and value of an observable as `getObservableDedupeKey` writes them. */
export const toDedupeKey = ({ typeKey, value }: ObservableKey): string =>
  getObservableDedupeKey(typeKey, value);

/**
 * Loads the case, and the other case when only what both hold is read, and authorizes reading
 * both before either one's observables are read, so a caller never sees what a case the user
 * can't read holds.
 */
export const getAuthorizedCases = async (
  caseId: string,
  inCommonWithCaseId: string | undefined,
  { services: { caseService }, authorization }: CasesClientArgs
): Promise<{ theCase: CaseSavedObjectTransformed; otherCase?: CaseSavedObjectTransformed }> => {
  const [theCase, otherCase] = await Promise.all([
    caseService.getCase({ id: caseId }),
    inCommonWithCaseId != null ? caseService.getCase({ id: inCommonWithCaseId }) : undefined,
  ]);
  const cases = otherCase != null ? [theCase, otherCase] : [theCase];

  await authorization.ensureAuthorized({
    operation: Operations.findObservables,
    entities: cases.map(({ id, attributes }) => ({ id, owner: attributes.owner })),
  });

  return { theCase, otherCase };
};

export interface KeysInCommon {
  keys: ObservableKey[];
  /** The keys as `toDedupeKey` writes them. */
  keySet: ReadonlySet<string>;
}

/**
 * The type keys and values the other case holds in both stores, of the types configured for
 * `owner`, the way similar cases reads the source case's, or none without another case. A case
 * holds at most about 10,000.
 */
export const getKeysInCommon = async (
  otherCase: CaseSavedObjectTransformed | undefined,
  owner: string,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<KeysInCommon | undefined> => {
  if (otherCase == null) {
    return undefined;
  }

  // Unlike similar cases, a failed read of the configured types fails the request: an empty list
  // would contradict the shared count similar cases reported.
  const [availableObservableTypes, typeKeys] = await Promise.all([
    getAvailableObservableTypes(casesClient, owner),
    clientArgs.services.observableService.getter.getKeysForCase(otherCase.id),
  ]);
  const configuredTypeKeys = new Set(availableObservableTypes.map(({ key }) => key));
  const keys = [...(otherCase.attributes.observables ?? []), ...typeKeys]
    .filter(({ typeKey }) => configuredTypeKeys.has(typeKey))
    .map(({ typeKey, value }) => ({ typeKey, value }));

  return { keys, keySet: new Set(keys.map(toDedupeKey)) };
};
