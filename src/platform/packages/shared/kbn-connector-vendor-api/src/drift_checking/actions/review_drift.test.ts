/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionDrift, ConnectorDrift, SpecChange } from '../drift_types';
import { classifyChange } from '../sources/compare_with_latest';
import { oasdiffEntry } from '../__fixtures__/drift_fixtures';
import { outcomeOf, refreshOutcomeOf, reviewOfChange } from './review_drift';

describe('reviewOfChange', () => {
  const action = (name: string, operation: string, overrides: Partial<ActionDrift> = {}) => ({
    action: name,
    operations: [{ source: 'main', operation, latest: { status: 'present' as const } }],
    unmatched: [],
    snapshotProblems: [],
    latestProblems: [],
    tracked: true,
    ...overrides,
  });
  // `scrape` fails against the latest spec; the others pass.
  const drift: Omit<ConnectorDrift, 'outcome'> = {
    connector: '.acme',
    sources: { main: { status: 'changed' } },
    operationsChanged: false,
    snapshotProblems: [],
    latestProblems: ['scrape: POST /scrape breaks the spec'],
    verdict: 'vendor-drift',
    actions: [
      action('scrape', 'POST /scrape', { latestProblems: ['POST /scrape breaks the spec'] }),
      action('crawl', 'POST /crawl'),
      action('search', 'POST /search', { tracked: false }),
    ],
  };
  const change = (id: string, operation?: string): SpecChange => ({
    kind: classifyChange(oasdiffEntry(id, id.includes('deprecated') ? 1 : 3)),
    id,
    text: id,
    ...(operation ? { operation } : {}),
  });
  const review = reviewOfChange(drift);

  it('leaves out callers whose passing verifies a request change, though another action fails', () => {
    expect(review('main', change('request-parameter-max-decreased', 'POST /crawl'))).toEqual({
      needsReview: false,
      actions: [],
    });
    expect(review('main', change('request-parameter-max-decreased', 'POST /scrape'))).toEqual({
      needsReview: true,
      actions: ['scrape'],
    });
  });

  it('reviews a changed GraphQL default for the callers that leave the argument out', () => {
    const graphqlAction = (name: string, omitted: string[]) =>
      action(name, 'QUERY items', {
        graphqlUse: {
          'main QUERY items': {
            read: [],
            passed: [],
            types: [],
            selectedFields: [],
            sent: [],
            sentTypes: [],
            sentValues: [],
            omitted,
          },
        },
      });
    const healthy: Omit<ConnectorDrift, 'outcome'> = {
      ...drift,
      verdict: 'healthy',
      latestProblems: [],
      actions: [
        // Some call of it leaves the argument out, whatever the others send
        graphqlAction('leavesOut', ['Query.items(limit:)']),
        // Every call sends it, or never selects the field the default belongs to
        graphqlAction('sends', []),
        action('untracked', 'QUERY items', { tracked: false }),
      ],
    };
    const defaultChange: SpecChange = {
      kind: 'breaking',
      id: 'request-parameter-default-value-changed',
      text: 'Query.items(limit:) has changed defaultValue from 100 to 1.',
      operation: 'QUERY items',
      coordinate: 'Query.items(limit:)',
    };

    // An emulator accepts either default, so passing proves nothing; one whose calls all send the
    // argument is not affected
    expect(reviewOfChange(healthy)('main', defaultChange)).toEqual({
      needsReview: true,
      actions: ['leavesOut', 'untracked'],
    });
  });

  it('needs no review for a shared schema removed without an operation', () => {
    // Azure moved its schemas into common-types: each removal names no operation, and what an
    // operation the actions call loses, oasdiff reports against that operation.
    expect(review('main', change('api-schema-removed'))).toEqual({
      needsReview: false,
      actions: [],
    });
    expect(review('main', change('api-security-component-removed'))).toEqual({
      needsReview: true,
      actions: [],
    });
  });

  it('verifies response changes by field use only for the callers it was tracked for', () => {
    expect(review('main', change('response-property-type-changed', 'POST /crawl'))).toEqual({
      needsReview: false,
      actions: [],
    });
    expect(review('main', change('response-property-type-changed', 'POST /search'))).toEqual({
      needsReview: true,
      actions: ['search'],
    });
  });

  it('reviews a deprecated property only for the tracked callers that use it', () => {
    const deprecated = (id: string, property: string, operation: string): SpecChange => ({
      kind: 'deprecation',
      id,
      text: `${id.split('-')[0]} property \`${property}\` deprecated`,
      operation,
    });
    const used: Omit<ConnectorDrift, 'outcome'> = {
      ...drift,
      actions: [
        action('crawl', 'POST /crawl', {
          fieldUse: {
            'main POST /crawl': {
              read: ['status'],
              copied: [],
              returned: ['data'],
              sent: ['options', 'options/waitFor'],
            },
          },
        }),
        action('untracked', 'POST /crawl', { tracked: false }),
      ],
    };
    const reviewOf = reviewOfChange(used);
    const property = (id: string, name: string) =>
      reviewOf('main', deprecated(id, name, 'POST /crawl'));

    expect(
      property('request-property-deprecated', 'allOf[#/components/schemas/Options]/waitFor')
    ).toEqual({
      needsReview: true,
      actions: ['untracked'],
    });
    expect(property('request-property-deprecated', 'options/waitFor')).toEqual({
      needsReview: true,
      actions: ['crawl', 'untracked'],
    });
    expect(property('response-property-deprecated', 'data/items/language')).toEqual({
      needsReview: true,
      actions: ['crawl', 'untracked'],
    });
    expect(property('response-property-deprecated', 'meta/region')).toEqual({
      needsReview: true,
      actions: ['untracked'],
    });
  });

  it('always reviews deprecations, and changes no action calls unless every action passes', () => {
    expect(review('main', change('endpoint-deprecated', 'POST /crawl'))).toEqual({
      needsReview: true,
      actions: ['crawl'],
    });
    expect(review('main', change('request-parameter-max-decreased', 'POST /other'))).toEqual({
      needsReview: true,
      actions: [],
    });
    expect(
      reviewOfChange({ ...drift, verdict: 'healthy', actions: drift.actions?.slice(1, 2) })(
        'main',
        change('request-parameter-max-decreased', 'POST /other')
      )
    ).toEqual({ needsReview: false, actions: [] });
  });
});

describe('outcomeOf', () => {
  const unmatchedAction = (status?: 'removed'): ActionDrift => ({
    action: 'runResponsePlay',
    operations: [],
    unmatched: [
      {
        operation: 'POST /response_plays/{id}/run',
        reason: 'Response Plays reached end of life',
        ...(status ? { status } : {}),
      },
    ],
    snapshotProblems: [],
    latestProblems: [],
  });
  const healthyDrift = (actions: ActionDrift[]): Omit<ConnectorDrift, 'outcome'> => ({
    connector: '.pagerduty_mcp',
    sources: { v2: { status: 'unchanged' } },
    operationsChanged: false,
    snapshotProblems: [],
    latestProblems: [],
    verdict: 'healthy',
    actions,
  });

  it('leaves an acknowledged request no spec describes alone', () => {
    expect(outcomeOf(healthyDrift([unmatchedAction()]))).toBe('none');
  });

  it('opens an issue for a request to an endpoint the vendor removed, though nothing changed', () => {
    expect(outcomeOf(healthyDrift([unmatchedAction('removed')]))).toBe('issue');
  });

  it('keeps refreshing a connector whose only issue is such a request', () => {
    const drift = healthyDrift([unmatchedAction('removed')]);

    expect(refreshOutcomeOf(drift)).toBe('none');
    expect(refreshOutcomeOf({ ...drift, operationsChanged: true })).toBe('refresh');
    expect(refreshOutcomeOf({ ...drift, verdict: 'vendor-drift' })).toBe('issue');
  });
});
