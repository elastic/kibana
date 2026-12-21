/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isUnlinkedExecution, type HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';

interface MatchBehavior {
  execution?: { inconclusive_reason?: string };
  unlinked_match?: { validation?: HuntUnlinkedMatchValidation };
}

/** What a model made of a finding's match: a Suspected hit when any match is one, else the first read. */
export const findingMatchValidation = ({
  tier2,
}: {
  tier2?: { behaviors: readonly MatchBehavior[] };
}): HuntUnlinkedMatchValidation | undefined => {
  const validations = (tier2?.behaviors ?? []).flatMap(({ execution, unlinked_match: match }) =>
    isUnlinkedExecution(execution) && match?.validation ? [match.validation] : []
  );
  return validations.find(({ outcome }) => outcome === 'suspected') ?? validations[0];
};
