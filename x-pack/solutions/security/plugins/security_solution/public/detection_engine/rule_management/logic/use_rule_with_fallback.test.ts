/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { InvestigationFields, RuleResponse } from '../../../../common/api/detection_engine';
import { useQueryAlerts } from '../../../detections/containers/detection_engine/alerts/use_query';
import { fetchRuleById } from '../api/api';
import type { Rule } from './types';
import { useRule } from './use_rule';
import {
  retryUnlessNotFound,
  transformRuleFromAlertHit,
  useRuleWithFallback,
} from './use_rule_with_fallback';

jest.mock('./use_rule');
jest.mock('../api/api');
jest.mock('../../../detections/containers/detection_engine/alerts/use_query');
jest.mock('../../../common/hooks/use_app_toasts', () => ({
  useAppToasts: () => ({ addError: jest.fn() }),
}));
let mockCanReadRules = true;
jest.mock('../../../common/components/user_privileges', () => ({
  useUserPrivileges: () => ({ rulesPrivileges: { rules: { read: mockCanReadRules } } }),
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

  describe('isSettled', () => {
    const mockUseRule = jest.mocked(useRule);
    const mockUseQueryAlerts = jest.mocked(useQueryAlerts);
    const notFoundError = {
      message: 'not found',
      body: { message: 'not found', status_code: 404 },
    };

    const mockRuleQuery = (query: {
      isFetching: boolean;
      isFetchedAfterMount: boolean;
      error?: unknown;
    }) =>
      mockUseRule.mockReturnValue({
        ...query,
        fetchStatus: query.isFetching ? 'fetching' : 'idle',
        data: undefined,
        refetch: jest.fn(),
      } as unknown as ReturnType<typeof useRule>);

    const mockAlertsQuery = (loading: boolean) =>
      mockUseQueryAlerts.mockReturnValue({
        loading,
        data: undefined,
      } as unknown as ReturnType<typeof useQueryAlerts>);

    beforeEach(() => {
      mockAlertsQuery(false);
    });

    it('is false while a cached rule is being revalidated on mount', () => {
      mockRuleQuery({ isFetching: true, isFetchedAfterMount: false });

      const { result } = renderHook(() => useRuleWithFallback('rule-1'));

      expect(result.current.isSettled).toBe(false);
    });

    it('is true once the rule has been fetched', () => {
      mockRuleQuery({ isFetching: false, isFetchedAfterMount: true });

      const { result } = renderHook(() => useRuleWithFallback('rule-1'));

      expect(result.current.isSettled).toBe(true);
    });

    it('stays true while the rule is refetched in the background', () => {
      mockRuleQuery({ isFetching: true, isFetchedAfterMount: true });

      const { result } = renderHook(() => useRuleWithFallback('rule-1'));

      expect(result.current.loading).toBe(true);
      expect(result.current.isSettled).toBe(true);
    });

    it('only goes from false to true when the rule was not found, also while the alert fallback loads', () => {
      mockRuleQuery({ isFetching: true, isFetchedAfterMount: false });
      const { result, rerender } = renderHook(() => useRuleWithFallback('rule-1'));
      expect(result.current.isSettled).toBe(false);

      mockRuleQuery({ isFetching: false, isFetchedAfterMount: true, error: notFoundError });
      mockAlertsQuery(false);
      rerender();
      expect(result.current.isSettled).toBe(true);

      // the alert fallback starts loading, which must not make it false again
      mockAlertsQuery(true);
      rerender();
      expect(result.current.isSettled).toBe(true);

      mockAlertsQuery(false);
      rerender();
      expect(result.current.isSettled).toBe(true);
    });
  });

  describe('isSettled with a real query client', () => {
    const mockUseRule = jest.mocked(useRule);
    const mockFetchRuleById = jest.mocked(fetchRuleById);

    const createDeferredRule = () => {
      let resolve!: (rule: RuleResponse) => void;
      const promise = new Promise<RuleResponse>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };
    const ruleResponse = (id: string) => ({ id, rule_id: id }) as unknown as RuleResponse;

    beforeEach(() => {
      mockUseRule.mockImplementation(jest.requireActual('./use_rule').useRule);
      jest.mocked(useQueryAlerts).mockReturnValue({
        loading: false,
        data: undefined,
      } as unknown as ReturnType<typeof useQueryAlerts>);
    });

    afterEach(() => {
      mockUseRule.mockReset();
      mockFetchRuleById.mockReset();
      mockCanReadRules = true;
      focusManager.setFocused(undefined);
    });

    const renderWithQueryClient = (id: string) =>
      renderHook(() => useRuleWithFallback(id), {
        wrapper: ({ children }: { children?: React.ReactNode }) =>
          React.createElement(QueryClientProvider, { client: new QueryClient() }, children),
      });

    // Otherwise the Prevalence panel of a non-alert event waits for the rule forever
    it('is true right away for an event without a rule id, as no rule is fetched', () => {
      const { result } = renderWithQueryClient('');

      expect(mockFetchRuleById).not.toHaveBeenCalled();
      expect(result.current.isSettled).toBe(true);
    });

    it('is true right away when the user cannot read rules, as no rule is fetched', () => {
      mockCanReadRules = false;

      const { result } = renderWithQueryClient('rule-A');

      expect(mockFetchRuleById).not.toHaveBeenCalled();
      expect(result.current.isSettled).toBe(true);
    });

    // Otherwise prevalence runs without the rule's investigation fields, and again once the retry succeeds
    it('is false while a retry is paused in a background tab', async () => {
      const retry = createDeferredRule();
      mockFetchRuleById
        .mockRejectedValueOnce({ message: 'boom', body: { message: 'boom', status_code: 500 } })
        .mockReturnValueOnce(retry.promise);
      focusManager.setFocused(false);

      const queryClient = new QueryClient();
      const { result } = renderHook(() => useRuleWithFallback('rule-A'), {
        wrapper: ({ children }: { children?: React.ReactNode }) =>
          React.createElement(QueryClientProvider, { client: queryClient }, children),
      });

      // the retry pauses after the default retry delay, as the tab is not focused
      await waitFor(
        () => expect(queryClient.getQueryCache().getAll()[0].state.fetchStatus).toBe('paused'),
        { timeout: 3000 }
      );
      expect(result.current.isSettled).toBe(false);

      act(() => focusManager.setFocused(true));
      await act(async () => {
        retry.resolve(ruleResponse('rule-A'));
      });
      await waitFor(() => expect(result.current.isSettled).toBe(true));
    });

    it('is false for a cached rule until it has been refetched, also when switching back to it', async () => {
      const firstFetchOfA = createDeferredRule();
      const fetchOfB = createDeferredRule();
      const secondFetchOfA = createDeferredRule();
      mockFetchRuleById
        .mockReturnValueOnce(firstFetchOfA.promise)
        .mockReturnValueOnce(fetchOfB.promise)
        .mockReturnValueOnce(secondFetchOfA.promise);

      const queryClient = new QueryClient();
      const { result, rerender } = renderHook(({ id }) => useRuleWithFallback(id), {
        initialProps: { id: 'rule-A' },
        wrapper: ({ children }: { children?: React.ReactNode }) =>
          React.createElement(QueryClientProvider, { client: queryClient }, children),
      });
      expect(result.current.isSettled).toBe(false);

      await act(async () => {
        firstFetchOfA.resolve(ruleResponse('rule-A'));
      });
      await waitFor(() => expect(result.current.isSettled).toBe(true));

      // switching to another rule starts over
      rerender({ id: 'rule-B' });
      expect(result.current.isSettled).toBe(false);

      // switching back to A before B settled: A is cached but being refetched, so it is not settled yet
      rerender({ id: 'rule-A' });
      expect(result.current.rule).not.toBeNull();
      expect(result.current.isSettled).toBe(false);

      await act(async () => {
        secondFetchOfA.resolve(ruleResponse('rule-A'));
      });
      await waitFor(() => expect(result.current.isSettled).toBe(true));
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
