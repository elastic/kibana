/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { InvestigationFields } from '../../../../common/api/detection_engine';
import { useQueryAlerts } from '../../../detections/containers/detection_engine/alerts/use_query';
import type { Rule } from './types';
import { useRule } from './use_rule';
import {
  retryUnlessNotFound,
  transformRuleFromAlertHit,
  useRuleWithFallback,
} from './use_rule_with_fallback';

jest.mock('./use_rule');
jest.mock('../../../detections/containers/detection_engine/alerts/use_query');
jest.mock('../../../common/hooks/use_app_toasts', () => ({
  useAppToasts: () => ({ addError: jest.fn() }),
}));

export const getMockAlertSearchResponse = (rule: Rule) => ({
  took: 1,
  timeout: false,
  _shards: {
    total: 1,
    successful: 1,
    skipped: 0,
    failed: 0,
  },
  hits: {
    total: {
      value: 75,
      relation: 'eq',
    },
    max_score: null,
    hits: [
      {
        _id: '1234',
        _index: '.kibana',
        _source: {
          '@timestamp': '12334232132',
          kibana: {
            alert: {
              rule,
            },
          },
        },
      },
    ],
  },
});

describe('use_rule_with_fallback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  describe('retryUnlessNotFound', () => {
    it('does not retry a 404, so the alert fallback starts right away', () => {
      expect(
        retryUnlessNotFound(0, {
          message: 'not found',
          body: { message: 'not found', status_code: 404 },
        })
      ).toBe(false);
    });

    it('retries other errors up to three times', () => {
      const error = { message: 'boom', body: { message: 'boom', status_code: 500 } };
      expect(retryUnlessNotFound(0, error)).toBe(true);
      expect(retryUnlessNotFound(2, error)).toBe(true);
      expect(retryUnlessNotFound(3, error)).toBe(false);
    });
  });

  describe('useRuleWithFallback', () => {
    // It shares the rule query with the "Add rule exception" lookup. When it mounts (e.g. the flyout
    // left panel) it restarts a cached 404 with the retry options of the latest observer, so it must
    // not use the default retries or the action is re-enabled until they finish.
    it('looks up the rule without retrying a 404', () => {
      jest.mocked(useRule).mockReturnValue({
        isFetching: false,
        data: undefined,
        error: null,
        refetch: jest.fn(),
      } as unknown as ReturnType<typeof useRule>);
      jest.mocked(useQueryAlerts).mockReturnValue({
        loading: false,
        data: undefined,
      } as unknown as ReturnType<typeof useQueryAlerts>);

      renderHook(() => useRuleWithFallback('rule-uuid'));

      expect(useRule).toHaveBeenCalledWith(
        'rule-uuid',
        false,
        expect.objectContaining({ retry: retryUnlessNotFound })
      );
    });
  });

  describe('transformRuleFromAlertHit', () => {
    // Testing edge case, where if hook does not find the rule and turns to the alert document,
    // the alert document could still have an unmigrated, legacy version of investigation_fields.
    // We are not looking to do any migrations to these legacy fields in the alert document, so need
    // to transform it on read in this case.
    describe('investigation_fields', () => {
      it('sets investigation_fields to undefined when set as legacy array', () => {
        const mockRule = getMockRule({
          investigation_fields: ['foo'] as unknown as InvestigationFields,
        });
        const mockHit = getMockAlertSearchResponse(mockRule);
        const result = transformRuleFromAlertHit(mockHit);
        expect(result?.investigation_fields).toBeUndefined();
      });

      it('sets investigation_fields to undefined when set as legacy empty array', () => {
        // Ideally, we would have the client side types pull from the same types
        // as server side so we could denote here that the SO can have investigation_fields
        // as array or object, but our APIs now only support object. We don't have that here
        // and would need to adjust the client side type to support both, which we do not want
        // to do in this instance as we try to migrate folks away from the array version.
        const mockRule = getMockRule({
          investigation_fields: [] as unknown as InvestigationFields,
        });
        const mockHit = getMockAlertSearchResponse(mockRule);
        const result = transformRuleFromAlertHit(mockHit);
        expect(result?.investigation_fields).toBeUndefined();
      });

      it('does no transformation when "investigation_fields" is intended type', () => {
        const mockRule = getMockRule({ investigation_fields: { field_names: ['bar'] } });
        const mockHit = getMockAlertSearchResponse(mockRule);
        const result = transformRuleFromAlertHit(mockHit);
        expect(result?.investigation_fields).toEqual({ field_names: ['bar'] });
      });
    });
  });
});

const getMockRule = (overwrites: Pick<Rule, 'investigation_fields'>): Rule => ({
  id: 'myfakeruleid',
  author: [],
  severity_mapping: [],
  risk_score_mapping: [],
  rule_id: 'rule-1',
  risk_score: 50,
  description: 'some description',
  from: 'now-5m',
  to: 'now',
  name: 'some-name',
  severity: 'low',
  type: 'query',
  language: 'kuery',
  query: 'some query',
  index: ['index-1'],
  interval: '5m',
  references: [],
  actions: [],
  enabled: false,
  false_positives: [],
  max_signals: 100,
  tags: [],
  threat: [],
  version: 1,
  revision: 1,
  exceptions_list: [],
  created_at: '2020-04-09T09:43:51.778Z',
  created_by: 'elastic',
  immutable: false,
  updated_at: '2020-04-09T09:43:51.778Z',
  updated_by: 'elastic',
  related_integrations: [],
  required_fields: [],
  rule_source: { type: 'internal' },
  setup: '',
  ...overwrites,
});
