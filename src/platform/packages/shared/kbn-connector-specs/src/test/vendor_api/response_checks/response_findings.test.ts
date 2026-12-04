/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ResponseHandlingFinding } from './response_findings';
import { formatResponseFindings, responseFindingKey } from './response_findings';
import { check } from './response_check_fixtures';

describe('formatResponseFindings', () => {
  let findings: ResponseHandlingFinding[];

  beforeAll(async () => {
    findings = await check({ modes: ['errors'] });
  });

  it('names the problems and how to fix or opt out of each check', () => {
    expect(formatResponseFindings(findings, 'specs/example/vendor_api/fixtures.json')).toContain(
      [
        'Fix the handler. If it behaves this way on purpose, opt the action out of that check with a',
        'reason in specs/example/vendor_api/fixtures.json:',
      ].join('\n')
    );
    const message = formatResponseFindings(
      findings.filter(({ action: name }) => name === 'getItemCrashing'),
      'fixtures.json'
    );
    expect(message).toContain('1 problem with how handlers handle responses');
    expect(message).toContain(
      '  - getItemCrashing: crashed on HTTP 400, 401, 429 and 500 from v1 GET /items/{id}: Cannot read properties of undefined'
    );
    expect(message).toContain(
      '    "getItemCrashing": { "responseChecks": { "errors": "<why it differs on purpose>" } }'
    );
  });
});

describe('responseFindingKey', () => {
  it('identifies a finding by its fields, without the error message', () => {
    const crash = (message: string, status = 500): ResponseHandlingFinding => ({
      kind: 'error-crash',
      action: 'getItem',
      operation: 'v1 GET /items/{id}',
      status,
      message,
    });
    expect(responseFindingKey(crash('a'))).toBe(responseFindingKey(crash('b')));
    expect(responseFindingKey(crash('a'))).not.toBe(responseFindingKey(crash('a', 429)));
  });
});
