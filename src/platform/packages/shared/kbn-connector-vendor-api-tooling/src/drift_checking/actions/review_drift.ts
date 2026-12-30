/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ActionDrift,
  ConnectorDrift,
  DriftOutcome,
  DriftVerdict,
  SpecChange,
} from '../drift_types';
import {
  deprecatedPropertyOf,
  isVerifiedByFieldUse,
  isVerifiedByRunning,
} from '../spec_diff/oasdiff_text';
import { usesCoordinate } from '../graphql/resolve_graphql_field_use';
import { within } from '../../shared/common/field_path';
import { passesAlong } from '../../record_connectors/contract/field_use';
import { isWebhookOperation } from '../../shared/spec/webhooks';

export const verdictOf = (
  snapshotProblems: readonly string[],
  latestProblems?: readonly string[]
): DriftVerdict =>
  snapshotProblems.length > 0
    ? 'kibana-regression'
    : latestProblems === undefined
      ? 'unknown'
      : latestProblems.length > 0
        ? 'vendor-drift'
        : 'healthy';

const fieldUseComplete = (drift: Omit<ConnectorDrift, 'outcome'>): boolean =>
  drift.actions !== undefined &&
  drift.actions.every(({ operations, tracked }) => operations.length === 0 || tracked === true);

// A breaking change needs no review when running the actions verifies what it changed, or when
// comparing the response fields they read does (`ActionDrift.fieldChanges`).
const verifiedBy = ({ kind, id }: SpecChange, passes: boolean, fieldsCompared: boolean): boolean =>
  kind === 'non-breaking' ||
  (kind === 'breaking' &&
    ((passes && isVerifiedByRunning(id)) || (fieldsCompared && isVerifiedByFieldUse(id))));

const passesBoth = ({ snapshotProblems, latestProblems }: ActionDrift): boolean =>
  snapshotProblems.length === 0 && latestProblems !== undefined && latestProblems.length === 0;

/**
 * Whether a tracked action uses a deprecated property of an operation's request or response:
 * sends it or something in it, reads it or something in it, or copies or returns it whole.
 */
const usesProperty = (
  { fieldUse = {}, graphqlUse = {} }: ActionDrift,
  source: string,
  change: SpecChange,
  property: string
): boolean => {
  const key = `${source} ${change.operation}`;
  // GraphQL changes name a type's field, whichever path the action reached it by.
  if (change.coordinate !== undefined) {
    const coordinates = graphqlUse[key];
    return coordinates === undefined || usesCoordinate(coordinates, change);
  }
  const use = fieldUse[key];
  if (!use) {
    return false;
  }
  if (change.id.startsWith('request-')) {
    return (use.sent ?? []).some((field) => within(field, property));
  }
  return (
    use.read.some((field) => within(field, property)) ||
    // A deprecated parent of what it passes along, or a property inside what it passes along.
    [...use.copied, ...use.returned].some((field) => within(field, property)) ||
    passesAlong(use, property)
  );
};

// GraphQL only: the values of an enum are no property of its own, so what a deprecation of one
// concerns is the actions that send or get the enum.
const isEnumValueDeprecation = ({ id, coordinate }: SpecChange): boolean =>
  coordinate !== undefined && /^(request|response)-property-enum-value-deprecated$/.test(id);

// GraphQL only: a changed default of an argument.
const isDefaultChange = ({ id, coordinate }: SpecChange): boolean =>
  coordinate !== undefined && id.endsWith('-default-value-changed');

/**
 * Per spec change, the actions calling its operation that need to review it, and whether it
 * needs review at all. Deprecations and sunsets do, unless a deprecated property is one the caller
 * neither sends nor reads; a breaking change does for each caller whose passing against the
 * latest spec doesn't verify it. A change no action calls needs review
 * unless every action passing verifies it.
 */
export const reviewOfChange = (
  drift: Omit<ConnectorDrift, 'outcome'>
): ((
  source: string,
  change: SpecChange
) => { readonly needsReview: boolean; readonly actions: readonly string[] }) => {
  const actions = drift.actions ?? [];
  const passes = drift.verdict === 'healthy';
  const fieldsCompared = passes && fieldUseComplete(drift);
  return (source, change) => {
    const callers = change.operation
      ? actions.filter(({ operations }) =>
          operations.some(
            (candidate) => candidate.source === source && candidate.operation === change.operation
          )
        )
      : [];
    // A shared schema removed on its own reaches no action: what an operation the actions call
    // loses with it, oasdiff reports as a change to that operation. Azure moving its schemas into
    // common-types removes a dozen at a time.
    if (change.id === 'api-schema-removed' && change.operation === undefined) {
      return { needsReview: false, actions: [] };
    }
    // What an event handler reads of a webhook's body isn't tracked, so only a non-breaking
    // change to it needs no review.
    if (isWebhookOperation(change.operation)) {
      return { needsReview: !verifiedBy(change, false, false), actions: [] };
    }
    if (callers.length === 0) {
      return { needsReview: !verifiedBy(change, passes, fieldsCompared), actions: [] };
    }
    const property = deprecatedPropertyOf(change.id, change.text);
    const reviewers = callers
      .filter((action) => {
        const passing = passesBoth(action);
        const tracked = passing && action.tracked === true;
        if ((property !== undefined || isEnumValueDeprecation(change)) && tracked) {
          return usesProperty(action, source, change, property ?? '');
        }
        // A default only matters to a call that selects the field and leaves the argument out,
        // which is not the same as an action that never sends it.
        if (tracked && isDefaultChange(change)) {
          const use = action.graphqlUse?.[`${source} ${change.operation}`];
          return use === undefined || use.omitted.includes(change.coordinate ?? '');
        }
        return !verifiedBy(change, passing, tracked);
      })
      .map(({ action }) => action);
    return { needsReview: reviewers.length > 0, actions: reviewers };
  };
};

/** The requests of an action that the manifest records as calling an endpoint the vendor removed. */
export const removedCallsOf = ({ unmatched }: ActionDrift): ActionDrift['unmatched'] =>
  unmatched.filter(({ status }) => status === 'removed');

// An endpoint the vendor removed before the connector was recorded is in no snapshot, so no spec
// change reports it; the manifest marking it keeps the issue open until it is fixed.
const callsRemovedEndpoint = ({ actions = [] }: Omit<ConnectorDrift, 'outcome'>): boolean =>
  actions.some((action) => removedCallsOf(action).length > 0);

// A newer version doesn't decide the outcome: moving to it is a connector update that can take a
// while, and the connector's snapshots keep refreshing meanwhile. `surfaceDrift` opens its issue.
export const outcomeOf = (drift: Omit<ConnectorDrift, 'outcome'>): DriftOutcome =>
  callsRemovedEndpoint(drift) ? 'issue' : refreshOutcomeOf(drift);

/**
 * The outcome apart from calls to endpoints the vendor removed. Those need an issue until the
 * connector stops making them, but say nothing about the specs, so the snapshots keep refreshing.
 */
export const refreshOutcomeOf = (drift: Omit<ConnectorDrift, 'outcome'>): DriftOutcome => {
  const review = reviewOfChange(drift);
  const needsIssue =
    drift.verdict !== 'healthy' ||
    (drift.staleCorrections ?? []).length > 0 ||
    (drift.actions ?? []).some(({ fieldChanges = [] }) => fieldChanges.length > 0) ||
    Object.entries(drift.sources).some(
      ([source, { status, changes }]) =>
        status === 'unreachable' ||
        (status === 'changed' &&
          (changes === undefined || changes.some((change) => review(source, change).needsReview)))
    );
  const sources = Object.values(drift.sources);
  if (needsIssue) {
    return 'issue';
  }
  return drift.operationsChanged || sources.some(({ status }) => status === 'changed')
    ? 'refresh'
    : 'none';
};
