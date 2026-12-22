/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseOasdiff } from './parse_oasdiff';
import type { OasdiffEntry } from './parse_oasdiff';
import { OASDIFF_RULE_POLICY } from './rule_policy';

const entry = (overrides: Partial<OasdiffEntry> = {}): OasdiffEntry => ({
  id: 'request-parameter-removed',
  text: 'parameter removed',
  level: 3,
  operation: 'GET',
  path: '/api/test',
  source: '/opt/buildkite-agent/builds/agent-1/kibana/oas_docs/output/kibana.yaml',
  ...overrides,
});

describe('parseOasdiff', () => {
  it('returns empty array for empty input', () => {
    expect(parseOasdiff([])).toEqual([]);
  });

  it('maps api-removed-without-deprecation to method_removed', () => {
    const result = parseOasdiff([
      entry({
        id: 'api-removed-without-deprecation',
        text: 'GET /api/test removed',
        operation: 'GET',
        path: '/api/test',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'method_removed',
        path: '/api/test',
        method: 'GET',
        reason: 'GET /api/test removed',
        oasdiffId: 'api-removed-without-deprecation',
      },
    ]);
  });

  it('maps api-path-removed-without-deprecation to path_removed with method undefined', () => {
    const result = parseOasdiff([
      entry({
        id: 'api-path-removed-without-deprecation',
        text: '/api/spaces/space removed',
        operation: '',
        path: '/api/spaces/space',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'path_removed',
        path: '/api/spaces/space',
        method: undefined,
        reason: '/api/spaces/space removed',
        oasdiffId: 'api-path-removed-without-deprecation',
      },
    ]);
  });

  it('maps api-removed-before-sunset to method_removed', () => {
    const result = parseOasdiff([
      entry({
        id: 'api-removed-before-sunset',
        text: 'DELETE /api/old removed before sunset',
        operation: 'DELETE',
        path: '/api/old',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'method_removed',
        path: '/api/old',
        method: 'DELETE',
        reason: 'DELETE /api/old removed before sunset',
        oasdiffId: 'api-removed-before-sunset',
      },
    ]);
  });

  it('maps other ERR level entries to operation_breaking', () => {
    const result = parseOasdiff([
      entry({
        id: 'some-unknown-breaking-check',
        text: 'something broke',
        operation: 'POST',
        path: '/api/test',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'operation_breaking',
        path: '/api/test',
        method: 'POST',
        reason: 'something broke',
        oasdiffId: 'some-unknown-breaking-check',
      },
    ]);
  });

  it('maps request-property-removed to request_property_removed', () => {
    const result = parseOasdiff([
      entry({
        id: 'request-property-removed',
        text: 'request property removed',
        operation: 'PUT',
        path: '/api/test',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'request_property_removed',
        path: '/api/test',
        method: 'PUT',
        reason: 'request property removed',
        oasdiffId: 'request-property-removed',
      },
    ]);
  });

  it("drops oasdiff's spec file path source so stack and serverless entries match", () => {
    const [stack, serverless] = parseOasdiff([
      entry({ source: '/agent-1/oas_docs/output/kibana.yaml' }),
      entry({ source: '/agent-1/oas_docs/output/kibana.serverless.yaml' }),
    ]);

    expect(stack).not.toHaveProperty('source');
    expect(stack).toEqual(serverless);
  });

  it('maps request-parameter-removed to parameter_removed', () => {
    const result = parseOasdiff([
      entry({
        id: 'request-parameter-removed',
        text: 'parameter removed',
        operation: 'GET',
        path: '/api/test',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'parameter_removed',
        path: '/api/test',
        method: 'GET',
        reason: 'parameter removed',
        oasdiffId: 'request-parameter-removed',
      },
    ]);
  });

  it('maps response-required-property-removed to response_property_removed', () => {
    const result = parseOasdiff([
      entry({
        id: 'response-required-property-removed',
        text: 'required response property removed',
        operation: 'GET',
        path: '/api/test',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'response_property_removed',
        path: '/api/test',
        method: 'GET',
        reason: 'required response property removed',
        oasdiffId: 'response-required-property-removed',
      },
    ]);
  });

  it('maps kbn:request-additional-properties-tightened to request_body_tightened', () => {
    const result = parseOasdiff([
      entry({
        id: 'kbn:request-additional-properties-tightened',
        text: 'Request body schema disallows extra fields (additionalProperties: false). Clients sending unknown keys will now receive 400.',
        operation: 'POST',
        path: '/api/data_views/data_view',
        source: '/components/schemas/Data_views_create_data_view_request_object',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'request_body_tightened',
        path: '/api/data_views/data_view',
        method: 'POST',
        reason:
          'Request body schema disallows extra fields (additionalProperties: false). Clients sending unknown keys will now receive 400.',
        oasdiffId: 'kbn:request-additional-properties-tightened',
        source: '/components/schemas/Data_views_create_data_view_request_object',
      },
    ]);
  });

  it('maps response-optional-property-removed to response_property_removed', () => {
    const result = parseOasdiff([
      entry({
        id: 'response-optional-property-removed',
        text: 'optional response property removed',
        operation: 'GET',
        path: '/api/test',
      }),
    ]);
    expect(result).toEqual([
      {
        type: 'response_property_removed',
        path: '/api/test',
        method: 'GET',
        reason: 'optional response property removed',
        oasdiffId: 'response-optional-property-removed',
      },
    ]);
  });

  it('includes promoted warning IDs at level 2', () => {
    const result = parseOasdiff([
      entry({ id: 'request-property-removed', level: 2 }),
      entry({ id: 'request-parameter-removed', level: 2 }),
      entry({ id: 'response-optional-property-removed', level: 2 }),
    ]);
    expect(result).toHaveLength(3);
  });

  it('excludes non-promoted warning IDs at level 2', () => {
    expect(parseOasdiff([entry({ id: 'request-body-all-of-removed', level: 2 })])).toEqual([]);
  });

  it('filters out non-promoted WARN level entries (level 2)', () => {
    expect(parseOasdiff([entry({ id: 'some-warning', level: 2 })])).toEqual([]);
  });

  it('filters out INFO level entries (level 1)', () => {
    expect(parseOasdiff([entry({ id: 'some-info', level: 1 })])).toEqual([]);
  });

  it('returns only ERR entries from mixed input', () => {
    const result = parseOasdiff([
      entry({ id: 'api-removed-without-deprecation', level: 3, path: '/api/a' }),
      entry({ id: 'some-warning', level: 2, path: '/api/b' }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].path).toBe('/api/a');
  });

  describe('rule policy', () => {
    it('marks a response oneOf addition report-only and keeps the change details', () => {
      const [change] = parseOasdiff([
        entry({
          id: 'response-property-one-of-added',
          text: "added '#/components/schemas/WorkflowUserAction' to the response property 'payload' oneOf list",
          path: '/api/cases/{caseId}/user_actions/_find',
        }),
      ]);

      expect(change).toMatchObject({
        type: 'operation_breaking',
        path: '/api/cases/{caseId}/user_actions/_find',
        method: 'GET',
        oasdiffId: 'response-property-one-of-added',
        reportOnly: true,
      });
      expect(change.policyReason).toContain('additive');
    });

    it.each([
      ['response-optional-property-added', 3],
      ['response-required-property-added', 3],
      ['response-property-any-of-added', 3],
      ['response-body-any-of-added', 3],
      ['response-property-one-of-added', 2],
      ['response-property-one-of-added', 3],
      ['response-body-one-of-added', 3],
      ['response-property-enum-value-added', 2],
      ['response-property-enum-value-added', 3],
    ])('keeps %s at oasdiff level %i as report-only', (id, level) => {
      const [change] = parseOasdiff([entry({ id, level })]);

      expect(change.reportOnly).toBe(true);
      expect(change.policyReason).toEqual(expect.any(String));
    });

    it.each(['api-removed-without-deprecation', 'request-body-one-of-removed'])(
      'does not mark %s report-only',
      (id) => {
        const [change] = parseOasdiff([entry({ id })]);

        expect(change.reportOnly).toBeUndefined();
        expect(change.policyReason).toBeUndefined();
      }
    );

    describe('ignored rules', () => {
      const IGNORED_ID = 'test-only-ignored-rule';

      beforeAll(() => {
        Object.assign(OASDIFF_RULE_POLICY, {
          [IGNORED_ID]: {
            disposition: 'ignore',
            reason: 'Additive change with no consumer impact for Kibana.',
          },
        });
      });

      afterAll(() => {
        Reflect.deleteProperty(OASDIFF_RULE_POLICY, IGNORED_ID);
      });

      it.each([2, 3])('drops an ignored rule at oasdiff level %i', (level) => {
        expect(parseOasdiff([entry({ id: IGNORED_ID, level })])).toEqual([]);
      });

      it('keeps neighboring changes when one is ignored', () => {
        const result = parseOasdiff([
          entry({ id: IGNORED_ID, path: '/api/ignored' }),
          entry({ id: 'api-removed-without-deprecation', path: '/api/kept' }),
        ]);

        expect(result.map(({ path }) => path)).toEqual(['/api/kept']);
      });
    });
  });
});
