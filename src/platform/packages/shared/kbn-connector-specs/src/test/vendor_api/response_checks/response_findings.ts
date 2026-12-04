/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import { toStableJson } from '../common/stable_json';

/** The response-side checks, each with its own opt-out in an action's `responseChecks`. */
export type ResponseCheckMode = 'boundary' | 'pagination' | 'errors';

/** A way a handler mishandles a response the spec allows, with the response that caused it. */
export type ResponseHandlingFinding =
  /** The check can't vary the responses, as the action needs its fixture's `responses` to run. */
  | {
      readonly kind: 'check-skipped';
      readonly action: string;
      readonly check: 'boundary' | 'pagination';
      readonly operation?: string;
    }
  /** The handler threw on a response at the schema's bounds. */
  | { readonly kind: 'boundary-failure'; readonly action: string; readonly message: string }
  /** The handler kept requesting pages after the collection ended. */
  | {
      readonly kind: 'pagination-unbounded';
      readonly action: string;
      readonly operation: string;
      readonly collectionSize: number;
      readonly requests: number;
    }
  /** The handler threw while paging a collection. */
  | {
      readonly kind: 'pagination-failure';
      readonly action: string;
      readonly operation: string;
      readonly collectionSize: number;
      readonly message: string;
    }
  /** The handler requested some pages, but stopped before the last one. */
  | {
      readonly kind: 'pagination-incomplete';
      readonly action: string;
      readonly operation: string;
      readonly collectionSize: number;
      readonly served: number;
    }
  /** Items the mock served are missing from what the handler returned. */
  | {
      readonly kind: 'pagination-dropped-items';
      readonly action: string;
      readonly operation: string;
      readonly collectionSize: number;
      readonly missing: number;
    }
  /** The handler crashed on an error response, instead of failing with an explanatory error. */
  | {
      readonly kind: 'error-crash';
      readonly action: string;
      readonly operation: string;
      readonly status: number;
      readonly message: string;
    }
  /** The handler returned a result for an error response. */
  | {
      readonly kind: 'error-swallowed';
      readonly action: string;
      readonly operation: string;
      readonly status: number;
    }
  /**
   * An operation or status a `responseChecks` opt-out lists that its check no longer reaches: the
   * action doesn't call the operation, the operation isn't paginated, or the status isn't served.
   */
  | {
      readonly kind: 'unused-opt-out';
      readonly action: string;
      readonly check: 'pagination' | 'errors';
      readonly entry: string;
    };

/** Whether a finding is a problem with the handler, rather than a check that couldn't run. */
export const isResponseProblem = (finding: ResponseHandlingFinding): boolean =>
  finding.kind !== 'check-skipped';

/**
 * What identifies a finding across runs: its fields, without the handler's error message, which
 * can quote values the responses vary.
 */
export const responseFindingKey = (finding: ResponseHandlingFinding): string =>
  toStableJson(omit(finding, 'message'));

/** One line for a finding, naming the action and the response that caused it. */
const describeResponseFinding = (finding: ResponseHandlingFinding): string => {
  const { action } = finding;
  switch (finding.kind) {
    case 'check-skipped':
      return `${action}: needs the responses in its fixture to run, so the ${
        finding.check
      } check can't vary the responses${
        finding.operation === undefined ? '' : ` of ${finding.operation}`
      }`;
    case 'boundary-failure':
      return `${action}: failed on a response at the schema's bounds: ${finding.message}`;
    case 'pagination-unbounded':
      return `${action}: sent ${finding.requests} requests to ${finding.operation} for a collection of ${finding.collectionSize}, and didn't stop`;
    case 'pagination-failure':
      return `${action}: failed paging ${finding.operation} for a collection of ${finding.collectionSize}: ${finding.message}`;
    case 'pagination-incomplete':
      return `${action}: stopped paging ${finding.operation} after ${finding.served} of ${finding.collectionSize} items`;
    case 'pagination-dropped-items':
      return `${action}: returned a result missing ${finding.missing} of the ${finding.collectionSize} items ${finding.operation} served`;
    case 'error-crash':
      return `${action}: crashed on HTTP ${finding.status} from ${finding.operation}: ${finding.message}`;
    case 'error-swallowed':
      return `${action}: returned a result for HTTP ${finding.status} from ${finding.operation}`;
    case 'unused-opt-out':
      return `${action}: "responseChecks.${finding.check}" in fixtures.json lists ${finding.entry}, which the ${finding.check} check doesn't reach; remove it`;
  }
};

// "400, 401 and 500", in order.
const listStatuses = (statuses: readonly number[]): string =>
  statuses.length === 1
    ? String(statuses[0])
    : `${statuses.slice(0, -1).join(', ')} and ${statuses[statuses.length - 1]}`;

/**
 * One line per problem. Failures that only differ in the status served, as a handler that crashes
 * or returns a result for every failure does, share a line.
 */
export const describeResponseFindings = (
  findings: readonly ResponseHandlingFinding[]
): string[] => {
  const byStatus = new Map<string, { finding: ResponseHandlingFinding; statuses: number[] }>();
  const lines: Array<string | { key: string }> = [];
  for (const finding of findings) {
    if (finding.kind !== 'error-crash' && finding.kind !== 'error-swallowed') {
      lines.push(describeResponseFinding(finding));
      continue;
    }
    const { status, ...rest } = finding;
    const key = JSON.stringify(rest);
    const group = byStatus.get(key);
    if (group) {
      group.statuses.push(status);
    } else {
      byStatus.set(key, { finding, statuses: [status] });
      lines.push({ key });
    }
  }
  return [
    ...new Set(
      lines.map((line) => {
        if (typeof line === 'string') {
          return line;
        }
        const { finding, statuses } = byStatus.get(line.key) as {
          finding: ResponseHandlingFinding;
          statuses: number[];
        };
        return describeResponseFinding(finding).replace(
          /HTTP \d{3}/,
          `HTTP ${listStatuses(statuses.sort((x, y) => x - y))}`
        );
      })
    ),
  ];
};

const modeOf = (finding: ResponseHandlingFinding): ResponseCheckMode =>
  finding.kind === 'check-skipped' || finding.kind === 'unused-opt-out'
    ? finding.check
    : finding.kind === 'boundary-failure'
      ? 'boundary'
      : finding.kind.startsWith('pagination')
        ? 'pagination'
        : 'errors';

/**
 * The failure message for a connector's findings: each problem, and how to fix it, either in the
 * handler or, when its behavior is deliberate, by opting the action out in its `fixtures.json`.
 */
export const formatResponseFindings = (
  findings: readonly ResponseHandlingFinding[],
  fixturesFile: string
): string => {
  const lines = describeResponseFindings(findings);
  const optOuts = [
    ...new Set(
      findings
        .filter(({ kind }) => kind !== 'unused-opt-out')
        .map((finding) => `${finding.action} ${modeOf(finding)}`)
    ),
  ].map((entry) => {
    const [action, mode] = entry.split(' ');
    return `    "${action}": { "responseChecks": { "${mode}": "<why it differs on purpose>" } }`;
  });
  return [
    `${lines.length} ${
      lines.length === 1 ? 'problem' : 'problems'
    } with how handlers handle responses the vendor's spec allows:`,
    ...lines.map((line) => `  - ${line}`),
    ...(optOuts.length === 0
      ? []
      : [
          '',
          'Fix the handler. If it behaves this way on purpose, opt the action out of that check with a',
          `reason in ${fixturesFile}:`,
          ...optOuts,
        ]),
  ].join('\n');
};
