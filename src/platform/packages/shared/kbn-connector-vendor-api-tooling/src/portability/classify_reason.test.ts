/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { classifyReason } from './classify_reason';
import { FORMAT_ISSUES, FRAMEWORK_ISSUES, PORTABILITY_CODES } from './portability_codes';

describe('classifyReason', () => {
  it.each([
    ['its URL depends on which inputs are set', 'request_variant'],
    ['body: it sends this only when an optional input is set', 'conditional_value'],
    ['it sends a FormData body', 'body_type'],
    ['it sends a value made from the current time', 'current_time'],
    ['it has its own fallback for an input: input.limit falls back to 50', 'handler_default'],
    [
      'it has its own fallback for an input, from config or another input: input.zoneId falls back to config.zoneId',
      'config_default',
    ],
    ['it sends the secret after a fixed prefix (ApiToken)', 'auth_prefix'],
    ['it builds text from part of an input (body.q)', 'template_filter'],
    ['its URL host comes from an input', 'multiple_urls'],
    ['it makes 2 requests', 'chained_requests'],
    ['it uses the mssql client', 'database_client'],
    [
      'it applies auth itself, from the secrets, for every auth type (api_key_header)',
      'custom_auth',
    ],
    ["Kibana lists no vendor API source for it, so its drift can't be checked", 'no_vendor_source'],
    [
      'the vendor\'s documents refuse its request: query parameter "limit": the vendor expects integer',
      'vendor_docs_refuse',
    ],
    [
      "the vendor's documents refuse its request: no operation in the vendor's API matches GET /x",
      'vendor_operation_not_listed',
    ],
  ])('codes the decision "%s" as %s', (text, code) => {
    expect(classifyReason(text)).toBe(code);
  });

  it('codes what a handler threw', () => {
    expect(
      classifyReason('it throws after its request, on the response: Streamable HTTP error: x')
    ).toBe('mcp');
    expect(
      classifyReason('it throws with these inputs: Only read-only SQL statements are permitted')
    ).toBe('parsing_safety_check');
    expect(classifyReason('it throws with these inputs: nextLink is not a valid URL')).toBe(
      'pagination'
    );
    expect(
      classifyReason(
        'it throws after its request, on the response: failed: malformed User response'
      )
    ).toBe('response_type');
    expect(
      classifyReason(
        'it throws after its request, on the response: Failed to list alerts: whoami returned idType "x"'
      )
    ).toBe('tenant_discovery');
  });

  it('treats a handler error of an AWS connector as its own signing, and of any other as reading the response', () => {
    const text =
      'it throws after its request, on the response: Cannot convert undefined or null to object';
    expect(classifyReason(text, { connector: 'amazon_s3' })).toBe('custom_auth');
    expect(classifyReason(text, { connector: 'slack' })).toBe('response_type');
  });

  it('treats a handler that rejects its own inputs as needing input constraints', () => {
    expect(
      classifyReason('it throws with these inputs: blockIp: target must be an IP address', {
        connector: 'cloudflare',
      })
    ).toBe('input_constraint');
  });

  it('gives no code to a reason it does not know', () => {
    expect(classifyReason('something new')).toBeUndefined();
  });
});

describe('PORTABILITY_CODES', () => {
  it.each(Object.entries(PORTABILITY_CODES))(
    '%s has a blocker that matches its state',
    (name, code) => {
      // What unlocks an action left out for an unknown reason is unknown too.
      if (code.state === 'not_portable' && name !== 'unclassified') {
        const issues = { ...FORMAT_ISSUES, ...FRAMEWORK_ISSUES };
        expect(code.blocker === 'never' || (code.blocker ?? '') in issues).toBe(true);
      } else {
        expect(code.blocker).toBeNull();
      }
    }
  );
});
