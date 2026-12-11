/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { toSaveError } from './es_errors';

const responseError = (statusCode: number, type: string, reason: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type, reason }, status: statusCode },
    headers: {},
    warnings: [],
    meta: {} as errors.ResponseError['meta']['meta'],
  });

// As Elasticsearch words it.
const TIE_REASON =
  'boost rule [archive] with index_pattern [catalog-*], boost_profile [fast] and priority [6] conflicts with existing boost rule [catalog] with index_pattern [catalog-*], boost_profile [fast] and priority [6]: the index patterns can match the same index, and both rules have the same priority and the same kind of pattern (exact name, wildcard or match-all), so the boost profile cannot be resolved unambiguously; consider using a different priority or a different kind of pattern';

describe('toSaveError', () => {
  it('turns a rule name already in use into a conflict', () => {
    expect(
      toSaveError(
        responseError(400, 'resource_already_exists_exception', 'boost rule [logs] already exists')
      )
    ).toStrictEqual({
      statusCode: 409,
      message: 'boost rule [logs] already exists',
      attributes: { code: 'name_in_use' },
    });
  });

  it('names the rule that a saved rule ties with', () => {
    expect(toSaveError(responseError(400, 'illegal_argument_exception', TIE_REASON))).toStrictEqual(
      {
        statusCode: 400,
        message: TIE_REASON,
        attributes: { code: 'priority_tie', tiedRuleName: 'catalog' },
      }
    );
  });

  it('keeps brackets in the name of the tied rule', () => {
    const reason = TIE_REASON.replace('existing boost rule [catalog]', 'existing boost rule [a[b]');

    expect(
      toSaveError(responseError(400, 'illegal_argument_exception', reason))?.attributes
    ).toStrictEqual({ code: 'priority_tie', tiedRuleName: 'a[b' });
  });

  it.each([
    [
      'a builtin profile',
      responseError(
        400,
        'illegal_argument_exception',
        'boost profile [default_indices] is builtin and cannot be modified'
      ),
    ],
    ['a missing privilege', responseError(403, 'security_exception', 'action is unauthorized')],
    ['an error without a response', new errors.ConnectionError('connect ECONNREFUSED')],
  ])('leaves %s to the default handling', (_description, error) => {
    expect(toSaveError(error)).toBeUndefined();
  });
});
