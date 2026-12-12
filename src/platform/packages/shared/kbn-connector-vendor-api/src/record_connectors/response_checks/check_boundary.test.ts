/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ResponseHandlingFinding } from './response_findings';
import { check, kindsOf } from './__fixtures__/response_check_fixtures';

describe('checkResponseHandling, boundary', () => {
  let findings: ResponseHandlingFinding[];

  beforeAll(async () => {
    findings = await check({ modes: ['boundary'] });
  });

  it('finds a handler that throws on a response at the schema bounds', () => {
    expect(findings).toContainEqual({
      kind: 'boundary-failure',
      action: 'getItemShortName',
      message: 'The name is 255 characters long',
    });
    expect(kindsOf(findings, 'getItem')).toEqual([]);
  });

  it('finds a handler that loops only on a response at the schema bounds', () => {
    expect(findings).toContainEqual({
      kind: 'boundary-failure',
      action: 'getItemLooping',
      message: 'Sent more than 100 requests',
    });
  });

  it('perturbs responses the action has overrides for', async () => {
    const overridden = await check({
      modes: ['boundary'],
      fixtures: {
        getItemShortName: {
          responses: [
            { method: 'get', path: '/items/{id}', status: 200, body: { id: '1', name: 'short' } },
          ],
        },
      },
    });
    expect(overridden).toContainEqual({
      kind: 'boundary-failure',
      action: 'getItemShortName',
      message: 'The name is 255 characters long',
    });
  });
});
