/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import type { BulkActionSkipResult } from '@kbn/alerting-plugin/common';
import type { BulkOperationError } from '@kbn/alerting-plugin/server';
import type { IKibanaResponse, KibanaResponseFactory } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { partition, truncate } from 'lodash';
import type {
  BulkEditActionResults,
  BulkEditActionSummary,
  NormalizedRuleError,
  RuleDetailsInError,
  RuleResponse,
} from '../../../../../../../common/api/detection_engine';
import type {
  BulkActionType,
  BulkEditActionResponse,
  BulkActionsDryRunErrCode,
} from '../../../../../../../common/api/detection_engine/rule_management';
import { BulkActionTypeEnum } from '../../../../../../../common/api/detection_engine/rule_management';
import type { PromisePoolError } from '../../../../../../utils/promise_pool';
import type { RuleAlertType } from '../../../../rule_schema';
import type { DryRunError } from '../../../logic/bulk_actions/dry_run';
import { internalRuleToAPIResponse } from '../../../logic/detection_rules_client/converters/internal_rule_to_api_response';
import { BulkActionRuleNotFoundError } from './fetch_rules';

const MAX_ERROR_MESSAGE_LENGTH = 1000;
const EMPTY_RULE_LISTS = '"updated":[],"created":[],"deleted":[]';

export type BulkActionError =
  | PromisePoolError<string>
  | PromisePoolError<RuleAlertType>
  | BulkOperationError;

/**
 * Rules and errors from running a bulk action on one batch of rules.
 */
export interface BulkActionOutcome {
  updated?: RuleAlertType[];
  created?: RuleAlertType[];
  deleted?: RuleAlertType[];
  skipped?: BulkActionSkipResult[];
  errors?: BulkActionError[];
}

/**
 * Running totals of a bulk action, with rules already converted to the API response shape.
 */
export interface BulkActionTotals {
  results: BulkEditActionResults;
  errors: BulkActionError[];
  succeeded: number;
}

export const createBulkActionTotals = (): BulkActionTotals => ({
  results: { updated: [], created: [], deleted: [], skipped: [] },
  errors: [],
  succeeded: 0,
});

/**
 * Adds one batch's outcome to the totals, converting its rules to the API shape as they come in.
 */
export const addOutcome = (
  totals: BulkActionTotals,
  { updated = [], created = [], deleted = [], skipped = [], errors = [] }: BulkActionOutcome,
  isDryRun?: boolean
): void => {
  totals.succeeded += updated.length + created.length + deleted.length;
  totals.errors.push(...errors);
  totals.results.skipped.push(...skipped);

  // Dry runs only report counts, rules are not returned
  if (isDryRun) {
    return;
  }

  totals.results.updated.push(...updated.map((rule) => internalRuleToAPIResponse(rule)));
  totals.results.created.push(...created.map((rule) => internalRuleToAPIResponse(rule)));
  totals.results.deleted.push(...deleted.map((rule) => internalRuleToAPIResponse(rule)));
};

/**
 * Turns fetch errors for a batch into a bulk action outcome. Delete reports missing rules as skipped.
 */
export const getFetchOutcome = (
  action: BulkActionType,
  errors: Array<PromisePoolError<string>>
): BulkActionOutcome => {
  if (action !== BulkActionTypeEnum.delete) {
    return { errors };
  }

  // Delete is idempotent, so rules that were not found are skipped rather than failed
  const [notFound, other] = partition(
    errors,
    ({ error }) => error instanceof BulkActionRuleNotFoundError
  );

  return {
    errors: other,
    skipped: notFound.map(({ item }) => ({ id: item, skip_reason: 'RULE_NOT_FOUND' as const })),
  };
};

export const buildBulkResponse = (
  response: KibanaResponseFactory,
  {
    bulkAction,
    isDryRun = false,
    totals,
  }: {
    bulkAction?: BulkActionType;
    isDryRun?: boolean;
    totals: BulkActionTotals;
  }
): IKibanaResponse => {
  const { errors, succeeded } = totals;
  const numSkipped = totals.results.skipped.length;
  const numFailed = errors.length;

  const summary: BulkEditActionSummary = {
    failed: numFailed,
    succeeded,
    skipped: numSkipped,
    total: succeeded + numFailed + numSkipped,
  };

  // if response is for dry_run, empty lists of rules returned, as rules are not actually updated and stored within ES
  // thus, it's impossible to return reliably updated/duplicated/deleted rules
  const results: BulkEditActionResults = isDryRun
    ? {
        updated: [],
        created: [],
        deleted: [],
        skipped: [],
      }
    : totals.results;

  // Rule lists are left empty here and streamed in by `streamJson`
  const skeleton: BulkEditActionResults = {
    updated: [],
    created: [],
    deleted: [],
    skipped: results.skipped,
  };

  if (numFailed > 0) {
    let message = summary.succeeded > 0 ? 'Bulk edit partially failed' : 'Bulk edit failed';
    if (bulkAction === BulkActionTypeEnum.run) {
      message =
        summary.succeeded > 0
          ? 'Bulk manual rule run partially failed'
          : 'Bulk manual rule run failed';
    }
    const errorBody: BulkEditActionResponse = {
      message,
      status_code: 500,
      attributes: {
        errors: normalizeErrorResponse(errors),
        results: skeleton,
        summary,
      },
    };
    return response.custom({
      headers: { 'content-type': 'application/json' },
      body: streamJson(errorBody, results),
      statusCode: 500,
    });
  }

  const responseBody: BulkEditActionResponse = {
    success: true,
    rules_count: summary.total,
    attributes: { results: skeleton, summary },
  };

  return response.ok({
    headers: { 'content-type': 'application/json' },
    body: streamJson(responseBody, results),
  });
};

/**
 * Streams the body as JSON one rule at a time, so the whole response is never held in memory as one string.
 */
const streamJson = (
  body: BulkEditActionResponse,
  { updated, created, deleted }: BulkEditActionResults
): Readable => {
  const [head, tail] = JSON.stringify(body).split(EMPTY_RULE_LISTS);
  if (tail === undefined) {
    throw new Error('Bulk action response is missing its rule lists');
  }

  return Readable.from(
    (function* () {
      yield `${head}"updated":[`;
      yield* toJson(updated);
      yield '],"created":[';
      yield* toJson(created);
      yield '],"deleted":[';
      yield* toJson(deleted);
      yield `]${tail}`;
    })(),
    { objectMode: false }
  );
};

function* toJson(rules: RuleResponse[]): Generator<string> {
  for (const [index, rule] of rules.entries()) {
    yield (index ? ',' : '') + JSON.stringify(rule);
  }
}

export const normalizeErrorResponse = (errors: BulkActionError[]): NormalizedRuleError[] => {
  const errorsMap = new Map<string, NormalizedRuleError>();

  errors.forEach((errorObj) => {
    let message: string;
    let statusCode: number = 500;
    let errorCode: BulkActionsDryRunErrCode | undefined;
    let rule: RuleDetailsInError;
    // transform different error types (PromisePoolError<string> | PromisePoolError<RuleAlertType> | BulkOperationError)
    // to one common used in NormalizedRuleError
    if ('rule' in errorObj) {
      rule = errorObj.rule;
      message = errorObj.message;
    } else {
      const { error, item } = errorObj;
      const transformedError =
        error instanceof Error
          ? transformError(error)
          : { message: String(error), statusCode: 500 };

      errorCode = (error as DryRunError)?.errorCode;
      message = transformedError.message;
      statusCode = transformedError.statusCode;
      // The promise pool item is either a rule ID string or a rule object. We have
      // string IDs when we fail to fetch rules. Rule objects come from other
      // situations when we found a rule but failed somewhere else.
      rule = typeof item === 'string' ? { id: item } : { id: item.id, name: item.name };
    }

    if (errorsMap.has(message)) {
      errorsMap.get(message)?.rules.push(rule);
    } else {
      errorsMap.set(message, {
        message: truncate(message, { length: MAX_ERROR_MESSAGE_LENGTH }),
        status_code: statusCode,
        err_code: errorCode,
        rules: [rule],
      });
    }
  });

  return Array.from(errorsMap, ([_, normalizedError]) => normalizedError);
};
