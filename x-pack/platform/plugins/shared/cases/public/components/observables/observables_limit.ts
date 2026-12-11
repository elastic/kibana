/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_OBSERVABLES_PER_CASE,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import type { CaseUI } from '../../../common/ui/types';
import { useCasesConfig } from '../../common/lib/kibana';

/** Share of the limit from which the case view says that observables over it are not added. */
const NEAR_LIMIT_RATIO = 0.9;

/**
 * The most observables a case can hold across both stores. It follows where the server saves new
 * observables, as the server's own limit does.
 */
export const useObservablesLimit = (): number => {
  const { observablesTypeWritesEnabled } = useCasesConfig();
  return observablesTypeWritesEnabled ? MAX_STORED_OBSERVABLES_PER_CASE : MAX_OBSERVABLES_PER_CASE;
};

/** How many observables the case holds across both stores. */
export const getTotalObservables = ({
  totalObservables,
  observables,
}: Pick<CaseUI, 'totalObservables' | 'observables'>): number =>
  totalObservables ?? observables.length;

/** A case past the limit, such as one filled before the setting was turned off, is at it too. */
export const isAtObservablesLimit = (total: number, limit: number): boolean => total >= limit;

export const isNearObservablesLimit = (total: number, limit: number): boolean =>
  !isAtObservablesLimit(total, limit) && total >= limit * NEAR_LIMIT_RATIO;
