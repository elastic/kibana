/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginSetupContract as AlertingSetup } from '@kbn/alerting-plugin/public';
import type { SanitizedRule } from '@kbn/alerting-plugin/common';
import { ES_QUERY_ID } from '@kbn/rule-data-utils';
import { getRuleType } from '.';
import type { EsQueryRuleParams } from './types';
import { SearchType } from './types';

describe('es_query rule type navigation', () => {
  const registerNavigation = jest.fn();

  const getHandler = (consumer: string) => {
    const call = registerNavigation.mock.calls.find(
      ([registeredConsumer, ruleTypeId]) =>
        registeredConsumer === consumer && ruleTypeId === ES_QUERY_ID
    );
    return call?.[2] as (rule: SanitizedRule<EsQueryRuleParams>) => string | undefined;
  };

  const getRule = (searchType: SearchType) =>
    ({ id: 'rule-id', params: { searchType } } as unknown as SanitizedRule<EsQueryRuleParams>);

  beforeEach(() => {
    registerNavigation.mockClear();
    getRuleType({ registerNavigation } as unknown as AlertingSetup);
  });

  it.each(['stackAlerts', 'logs', 'infrastructure', 'observability', 'alerts'])(
    'registers navigation for the %s consumer',
    (consumer) => {
      expect(getHandler(consumer)).toBeDefined();
    }
  );

  it.each(['stackAlerts', 'logs', 'infrastructure', 'observability', 'alerts'])(
    'returns the Discover URL for search source rules with the %s consumer',
    (consumer) => {
      expect(getHandler(consumer)(getRule(SearchType.searchSource))).toBe(
        '/app/discover#/viewAlert/rule-id'
      );
    }
  );

  it.each([SearchType.esQuery, SearchType.esqlQuery])(
    'returns no URL for %s rules with the alerts consumer',
    (searchType) => {
      expect(getHandler('alerts')(getRule(searchType))).toBeUndefined();
    }
  );
});
