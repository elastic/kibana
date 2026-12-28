/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toExpectedException, type ExceptionItem } from './exception_item';
import type { RuleTuningProposal } from './workflow_task';

/**
 * What an approval-gate assertion can read out of a settled review, or why this run has
 * nothing to measure.
 *
 * The approval arms assert on the exception item an approved proposal creates. A run whose
 * review proposes another branch, or an exception without a name or usable entries, has nothing
 * to compare against, so the arm fails as UNMEASURED, with the reason: the run must not end
 * green with the gate unproven.
 */
export type ProposalReading =
  | { measured: true; expected: ExceptionItem }
  | { measured: false; reason: string };

/**
 * Read the exception an approval arm is about to assert on.
 *
 * @param proposal the gate's proposal
 * @param fixtureId the fixture under test, named in the reason so a failure is attributable
 */
export const readProposal = (proposal: RuleTuningProposal, fixtureId: string): ProposalReading => {
  const expected = proposal.change_type === 'exception' ? toExpectedException(proposal) : undefined;

  if (!expected) {
    return {
      measured: false,
      reason:
        `The review proposed change_type=${String(proposal.change_type)} for the ` +
        `"${fixtureId}" fixture, which is labelled "exception". Both arms assert on an ` +
        `exception item with a proposed name and entries, so this run measured nothing. Check ` +
        `that the fixture still drives the exception path and that the run reached the gate ` +
        `for the seeded rule.`,
    };
  }

  return { measured: true, expected };
};
