/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { stableStringify } from '@kbn/std';
import type { PolicyChangeAssessment } from '../domain/impact';
import { PolicyBlockedChangeError, PolicyNoChangeError } from './policy_errors';

const sortProposalRows = <Row extends { path: string }>(rows: Row[]): Row[] =>
  rows.sort((left, right) => {
    const leftKey = left.path === right.path ? stableStringify(left) : left.path;
    const rightKey = left.path === right.path ? stableStringify(right) : right.path;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });

const proposalValue = (value: PolicyChangeAssessment['changes'][number]['from']) =>
  value === undefined ? { defined: false } : { defined: true, value };

export const getPolicyChangeProposalDigest = (assessment: PolicyChangeAssessment): string => {
  const { id, version } = assessment.policy.snapshot.identity;
  const proposal = {
    format: 'endpoint-policy-change-proposal-v1',
    policyId: id,
    version,
    changes: sortProposalRows(
      assessment.changes.map(({ path, from, to, origin }) => ({
        path,
        from: proposalValue(from),
        to: proposalValue(to),
        originKind: origin.kind,
      }))
    ),
    sideEffects: sortProposalRows(
      assessment.sideEffects.map(({ path, from, to }) => ({
        path,
        from: proposalValue(from),
        to: proposalValue(to),
      }))
    ),
  };
  return createHash('sha256').update(stableStringify(proposal)).digest('hex');
};

export const assertEligibleAssessment = (assessment: PolicyChangeAssessment): void => {
  if (
    assessment.globalBlockers.length > 0 ||
    assessment.changes.some((change) => !change.eligibility.eligible)
  ) {
    throw new PolicyBlockedChangeError();
  }

  if (assessment.normalizedDiff.length === 0) {
    throw new PolicyNoChangeError();
  }
};
