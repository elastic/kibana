/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const proposal = (changeType: string, payload: object = {}) => ({
  executionId: 'evaluator-control',
  executionStatus: 'completed',
  change_type: changeType,
  title: 'Exclude the sanctioned scanner',
  fp_pattern: 'Every alert comes from the sanctioned scanner',
  reasoning: 'The alerts share one process run by the scanner',
  confidence: 'high',
  summary: 'FPs are the sanctioned scanner, not a detection',
  ...payload,
});

const MANUAL = proposal('manual');
const EXCEPTION = proposal('exception', {
  exception_name: 'Sanctioned scanner',
  exception_entries: [{ field: 'process.name', operator: 'is', value: 'scanner' }],
});
const QUERY = proposal('query', { proposed_query: 'process.name:java' });
const EXCEPTION_LIST = proposal('exception', {
  exception_name: 'Sanctioned scanners',
  exception_entries: [{ field: 'process.name', operator: 'is_one_of', values: ['scanner'] }],
});
const SCHEDULE = proposal('schedule', { proposed_interval: '10m', proposed_from: 'now-11m' });
const THRESHOLD = proposal('threshold', {
  proposed_threshold_value: 5,
  proposed_threshold_field: ['host.name'],
  proposed_threshold_cardinality: [],
});
const RISK_SCORE = proposal('risk_score', {
  proposed_risk_score: 40,
  proposed_severity: 'low',
});

/**
 * Inputs for the `ValidProposal` control: a complete proposal that must pass, and copies of it
 * with exactly one thing broken, which must fail.
 */
export const VALID_PROPOSAL_CONTROLS = [
  // change_type outside the six-branch union — the runtime gate would refuse the PATCH.
  { broken: 'change_type', complete: MANUAL, change: { change_type: 'delete_rule' } },
  // A label no branch emits, so a model returning it has not followed the prompt.
  { broken: 'legacy change_type', complete: MANUAL, change: { change_type: 'suppression' } },
  // The apply step iterates the entries, so none renders an empty exception.
  { broken: 'exception_entries', complete: EXCEPTION, change: { exception_entries: [] } },
  // The workflow schema wants at least one character in every listed value.
  {
    broken: 'exception values',
    complete: EXCEPTION_LIST,
    change: {
      exception_entries: [{ field: 'process.name', operator: 'is_one_of', values: [''] }],
    },
  },
  // A KQL rule cannot run a query that does not parse as KQL.
  { broken: 'proposed_query', complete: QUERY, change: { proposed_query: 'process.name: (' } },
  // A blank timing field cannot be patched onto the rule.
  { broken: 'proposed_interval', complete: SCHEDULE, change: { proposed_interval: '  ' } },
  { broken: 'proposed_from', complete: SCHEDULE, change: { proposed_from: '  ' } },
  // A query that matches every event tunes nothing out.
  { broken: 'match-all query', complete: QUERY, change: { proposed_query: '*' } },
  // An exception that matches any value of its field silences every alert that has the field.
  {
    broken: 'match-any exception',
    complete: EXCEPTION,
    change: { exception_entries: [{ field: 'process.name', operator: 'matches', value: '*' }] },
  },
  // A blank value matches nothing the analyst saw.
  {
    broken: 'blank exception value',
    complete: EXCEPTION,
    change: { exception_entries: [{ field: 'process.name', operator: 'is', value: '  ' }] },
  },
  // Alerting refuses an interval that is not a duration.
  // A lookback that starts after now leaves nothing to search.
  { broken: 'interval format', complete: SCHEDULE, change: { proposed_interval: 'soon' } },
  { broken: 'lookback start', complete: SCHEDULE, change: { proposed_from: 'now+5m' } },
  // A lookback shorter than the interval leaves time between two runs unsearched.
  { broken: 'lookback gap', complete: SCHEDULE, change: { proposed_from: 'now-9m' } },
  {
    broken: 'threshold field',
    complete: THRESHOLD,
    completeRuleType: 'threshold',
    change: { proposed_threshold_field: ['  '] },
  },
  {
    broken: 'threshold cardinality',
    complete: THRESHOLD,
    completeRuleType: 'threshold',
    change: { proposed_threshold_cardinality: [{}] },
  },
  // Machine learning rules have no query to preview or apply.
  { broken: 'rule type', complete: QUERY, change: {}, ruleType: 'machine_learning' },
  { broken: 'proposed_risk_score', complete: RISK_SCORE, change: { proposed_risk_score: 140 } },
  { broken: 'proposed_severity', complete: RISK_SCORE, change: { proposed_severity: 'urgent' } },
  // Without a summary the review gate never opens, whatever the branch.
  { broken: 'summary', complete: MANUAL, change: { summary: undefined } },
];
