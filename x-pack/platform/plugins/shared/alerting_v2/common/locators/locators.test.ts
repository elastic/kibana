/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decode as decodeRison } from '@kbn/rison';
import {
  ALERTING_V2_RULES_LOCATOR,
  ALERTING_V2_RULE_LIBRARY_LOCATOR,
  ALERTING_V2_EPISODES_LOCATOR,
  ALERTING_V2_ACTION_POLICIES_LOCATOR,
  ALERTING_V2_EXECUTION_HISTORY_LOCATOR,
} from '@kbn/alerting-v2-constants';
import {
  type AlertingV2HostApp,
  AlertingV2RulesLocatorDefinition,
  AlertingV2RuleLibraryLocatorDefinition,
  AlertingV2EpisodesLocatorDefinition,
  AlertingV2ActionPoliciesLocatorDefinition,
  AlertingV2ExecutionHistoryLocatorDefinition,
  createAlertingV2HostApp,
} from './locators';

const OBSERVABILITY_HOST: AlertingV2HostApp = createAlertingV2HostApp('observabilityAlerting', {
  rules: '/rules/v2',
  ruleLibrary: '/rule-library',
  alerts: '/inbox',
  actionPolicies: '/action-policies',
  executionHistory: '/execution-history',
});

const SEARCH_HOST: AlertingV2HostApp = createAlertingV2HostApp('search', {
  rules: '/alerting',
  ruleLibrary: '/alerting/library',
  alerts: '/alerting/inbox',
  actionPolicies: '/alerting/action-policies',
  executionHistory: '/alerting/execution-history',
});

describe('AlertingV2RulesLocatorDefinition', () => {
  it('has the correct id', () => {
    expect(AlertingV2RulesLocatorDefinition.id).toBe(ALERTING_V2_RULES_LOCATOR);
  });

  describe('observability host', () => {
    const locator = AlertingV2RulesLocatorDefinition;

    it('resolves list', async () => {
      expect(await locator.getLocation({ host: OBSERVABILITY_HOST.rules })).toMatchObject({
        app: 'observabilityAlerting',
        path: '/rules/v2',
      });
    });

    it('resolves rule details', async () => {
      expect(
        await locator.getLocation({ ruleId: 'abc-123', host: OBSERVABILITY_HOST.rules })
      ).toMatchObject({
        app: 'observabilityAlerting',
        path: '/rules/v2/abc-123',
      });
    });

    it('encodes ruleId', async () => {
      const loc = await locator.getLocation({
        ruleId: 'has spaces/slashes',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(loc.path).toBe('/rules/v2/has%20spaces%2Fslashes');
    });

    it('resolves sequence create', async () => {
      expect(
        await locator.getLocation({ page: 'sequence_create', host: OBSERVABILITY_HOST.rules })
      ).toMatchObject({
        app: 'observabilityAlerting',
        path: '/rules/v2/sequence/create',
      });
    });

    it('resolves sequence edit', async () => {
      expect(
        await locator.getLocation({
          page: 'sequence_edit',
          ruleId: 'abc-123',
          host: OBSERVABILITY_HOST.rules,
        })
      ).toMatchObject({
        app: 'observabilityAlerting',
        path: '/rules/v2/sequence/abc-123/edit',
      });
    });

    it('resolves sequence clone', async () => {
      expect(
        await locator.getLocation({
          page: 'sequence_clone',
          ruleId: 'abc-123',
          host: OBSERVABILITY_HOST.rules,
        })
      ).toMatchObject({
        app: 'observabilityAlerting',
        path: '/rules/v2/sequence/create?cloneFrom=abc-123',
      });
    });

    it('encodes the ruleId in sequence edit and clone paths', async () => {
      const editLoc = await locator.getLocation({
        page: 'sequence_edit',
        ruleId: 'has spaces/slashes',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(editLoc.path).toBe('/rules/v2/sequence/has%20spaces%2Fslashes/edit');

      const cloneLoc = await locator.getLocation({
        page: 'sequence_clone',
        ruleId: 'has spaces/slashes',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(new URLSearchParams(cloneLoc.path.split('?')[1]).get('cloneFrom')).toBe(
        'has spaces/slashes'
      );
    });

    it('falls back to rule details when a sequence page is requested without a ruleId', async () => {
      expect(
        await locator.getLocation({ page: 'sequence_edit', host: OBSERVABILITY_HOST.rules })
      ).toMatchObject({ app: 'observabilityAlerting', path: '/rules/v2' });
    });

    it('resolves list filtered to the rules derived from a template', async () => {
      const loc = await locator.getLocation({
        derivedFromTemplateId: 'nginx-error-rate',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(loc.app).toBe('observabilityAlerting');
      expect(loc.path).toBe('/rules/v2?q=template%3A%22nginx-error-rate%22');
      expect(new URLSearchParams(loc.path.split('?')[1]).get('q')).toBe(
        'template:"nginx-error-rate"'
      );
    });

    it('keeps dots, dashes, underscores and slashes of a template id in the search text', async () => {
      const loc = await locator.getLocation({
        derivedFromTemplateId: 'kubernetes_otel-1.2.0/pod crash',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(new URLSearchParams(loc.path.split('?')[1]).get('q')).toBe(
        'template:"kubernetes_otel-1.2.0/pod crash"'
      );
    });

    it('escapes quotes and backslashes in the template id', async () => {
      const loc = await locator.getLocation({
        derivedFromTemplateId: 'a"b\\c',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(new URLSearchParams(loc.path.split('?')[1]).get('q')).toBe('template:"a\\"b\\\\c"');
    });

    it('prefers the rule details over the template filter', async () => {
      const loc = await locator.getLocation({
        ruleId: 'abc-123',
        derivedFromTemplateId: 'nginx-error-rate',
        host: OBSERVABILITY_HOST.rules,
      });
      expect(loc.path).toBe('/rules/v2/abc-123');
    });

    it('resolves list filtered by tags', async () => {
      const loc = await locator.getLocation({
        tags: ['digital-experience', 'app:checkout'],
        host: OBSERVABILITY_HOST.rules,
      });
      expect(new URLSearchParams(loc.path.split('?')[1]).get('q')).toBe(
        'tag:"digital-experience" tag:"app:checkout"'
      );
    });

    it('escapes quotes and backslashes and ignores blank tags', async () => {
      const loc = await locator.getLocation({
        tags: ['  ', 'a"b\\c', ''],
        host: OBSERVABILITY_HOST.rules,
      });
      expect(new URLSearchParams(loc.path.split('?')[1]).get('q')).toBe('tag:"a\\"b\\\\c"');
    });

    it('combines derivedFromTemplateId and tags filters', async () => {
      const loc = await locator.getLocation({
        derivedFromTemplateId: 'nginx-error-rate',
        tags: ['digital-experience'],
        host: OBSERVABILITY_HOST.rules,
      });
      expect(new URLSearchParams(loc.path.split('?')[1]).get('q')).toBe(
        'template:"nginx-error-rate" tag:"digital-experience"'
      );
    });

    it('omits query params when tags list is empty or blank', async () => {
      const loc = await locator.getLocation({
        tags: ['', '   '],
        host: OBSERVABILITY_HOST.rules,
      });
      expect(loc.path).toBe('/rules/v2');
    });
  });

  describe('search host', () => {
    it('resolves sequence edit under the host path prefix', async () => {
      expect(
        await AlertingV2RulesLocatorDefinition.getLocation({
          page: 'sequence_edit',
          ruleId: 'abc-123',
          host: SEARCH_HOST.rules,
        })
      ).toMatchObject({
        app: 'search',
        path: '/alerting/sequence/abc-123/edit',
      });
    });

    it('resolves list filtered to the rules derived from a template', async () => {
      const loc = await AlertingV2RulesLocatorDefinition.getLocation({
        derivedFromTemplateId: 'nginx-error-rate',
        host: SEARCH_HOST.rules,
      });
      expect(loc).toMatchObject({
        app: 'search',
        path: '/alerting?q=template%3A%22nginx-error-rate%22',
      });
    });
  });
});

describe('AlertingV2RuleLibraryLocatorDefinition', () => {
  it('has the correct id', () => {
    expect(AlertingV2RuleLibraryLocatorDefinition.id).toBe(ALERTING_V2_RULE_LIBRARY_LOCATOR);
  });

  it('resolves list', async () => {
    const locator = AlertingV2RuleLibraryLocatorDefinition;
    expect(await locator.getLocation({ host: OBSERVABILITY_HOST.ruleLibrary })).toMatchObject({
      app: 'observabilityAlerting',
      path: '/rule-library',
    });
  });

  it('appends templateId', async () => {
    const locator = AlertingV2RuleLibraryLocatorDefinition;
    const loc = await locator.getLocation({
      templateId: 'tmpl-1',
      host: OBSERVABILITY_HOST.ruleLibrary,
    });
    expect(loc.path).toBe('/rule-library?templateId=tmpl-1');
  });
});

describe('AlertingV2EpisodesLocatorDefinition', () => {
  it('has the correct id', () => {
    expect(AlertingV2EpisodesLocatorDefinition.id).toBe(ALERTING_V2_EPISODES_LOCATOR);
  });

  describe('observability host', () => {
    const locator = AlertingV2EpisodesLocatorDefinition;

    it('resolves list', async () => {
      expect(await locator.getLocation({ host: OBSERVABILITY_HOST.alerts })).toMatchObject({
        app: 'observabilityAlerting',
        path: '/inbox',
      });
    });

    it('resolves episode details', async () => {
      expect(
        await locator.getLocation({ episodeId: 'ep-1', host: OBSERVABILITY_HOST.alerts })
      ).toMatchObject({
        app: 'observabilityAlerting',
        path: '/inbox/ep-1',
      });
    });

    it('encodes episodeId', async () => {
      const loc = await locator.getLocation({
        episodeId: 'ep/special chars',
        host: OBSERVABILITY_HOST.alerts,
      });
      expect(loc.path).toBe('/inbox/ep%2Fspecial%20chars');
    });

    it('resolves list with filters', async () => {
      const loc = await locator.getLocation({
        filters: { ruleId: 'r-1', status: 'active' },
        host: OBSERVABILITY_HOST.alerts,
      });
      expect(loc.path).toContain('/inbox?');
      expect(loc.path).toContain('_a=');
    });

    it('resolves list with timeRange', async () => {
      const loc = await locator.getLocation({
        timeRange: { from: 'now-15m', to: 'now' },
        host: OBSERVABILITY_HOST.alerts,
      });
      expect(loc.path).toContain('_a=');
    });

    it('resolves list with a search query', async () => {
      const loc = await locator.getLocation({
        filters: { queryString: 'alert.id: "a-1"', status: 'all' },
        host: OBSERVABILITY_HOST.alerts,
      });
      const appState = decodeRison(
        new URLSearchParams(loc.path.split('?')[1]).get('_a') as string
      ) as { alertsList: { queryString: string; status: string } };

      expect(appState.alertsList).toEqual({ queryString: 'alert.id: "a-1"', status: 'all' });
    });

    it('ignores empty filters', async () => {
      const loc = await locator.getLocation({
        filters: {},
        host: OBSERVABILITY_HOST.alerts,
      });
      expect(loc.path).toBe('/inbox');
    });

    it('ignores empty groupingValues', async () => {
      const loc = await locator.getLocation({
        filters: { groupingValues: {} },
        host: OBSERVABILITY_HOST.alerts,
      });
      expect(loc.path).toBe('/inbox');
    });
  });
});

describe('AlertingV2ActionPoliciesLocatorDefinition', () => {
  it('has the correct id', () => {
    expect(AlertingV2ActionPoliciesLocatorDefinition.id).toBe(ALERTING_V2_ACTION_POLICIES_LOCATOR);
  });

  describe('observability host', () => {
    const locator = AlertingV2ActionPoliciesLocatorDefinition;

    it('resolves list', async () => {
      expect(await locator.getLocation({ host: OBSERVABILITY_HOST.actionPolicies })).toMatchObject({
        app: 'observabilityAlerting',
        path: '/action-policies',
      });
    });

    it('resolves create', async () => {
      expect(
        await locator.getLocation({ page: 'create', host: OBSERVABILITY_HOST.actionPolicies })
      ).toMatchObject({
        app: 'observabilityAlerting',
        path: '/action-policies/create',
      });
    });

    it('resolves edit', async () => {
      expect(
        await locator.getLocation({
          page: 'edit',
          actionPolicyId: 'pol-1',
          host: OBSERVABILITY_HOST.actionPolicies,
        })
      ).toMatchObject({
        path: '/action-policies/edit/pol-1',
      });
    });

    it('encodes actionPolicyId', async () => {
      const loc = await locator.getLocation({
        page: 'edit',
        actionPolicyId: 'id/with spaces',
        host: OBSERVABILITY_HOST.actionPolicies,
      });
      expect(loc.path).toBe('/action-policies/edit/id%2Fwith%20spaces');
    });

    it('falls back to list when edit has no id', async () => {
      expect(
        await locator.getLocation({ page: 'edit', host: OBSERVABILITY_HOST.actionPolicies })
      ).toMatchObject({
        path: '/action-policies',
      });
    });
  });
});

describe('AlertingV2ExecutionHistoryLocatorDefinition', () => {
  it('has the correct id', () => {
    expect(AlertingV2ExecutionHistoryLocatorDefinition.id).toBe(
      ALERTING_V2_EXECUTION_HISTORY_LOCATOR
    );
  });

  it('resolves for observability host', async () => {
    const locator = AlertingV2ExecutionHistoryLocatorDefinition;
    expect(await locator.getLocation({ host: OBSERVABILITY_HOST.executionHistory })).toMatchObject({
      app: 'observabilityAlerting',
      path: '/execution-history',
    });
  });
});

describe('createAlertingV2HostApp', () => {
  it('builds a host app config from an appId and page paths', () => {
    const host = createAlertingV2HostApp('myApp', {
      rules: '/r',
      ruleLibrary: '/rl',
      alerts: '/e',
      actionPolicies: '/ap',
      executionHistory: '/eh',
    });

    expect(host.rules).toEqual({ app: 'myApp', pathPrefix: '/r' });
    expect(host.alerts).toEqual({ app: 'myApp', pathPrefix: '/e' });
  });
});

describe('per-call host (classic coexistence)', () => {
  it('same rules locator resolves observability and search without shared state', async () => {
    const locator = AlertingV2RulesLocatorDefinition;

    expect(
      await locator.getLocation({ ruleId: 'r-1', host: OBSERVABILITY_HOST.rules })
    ).toMatchObject({
      app: 'observabilityAlerting',
      path: '/rules/v2/r-1',
    });
    expect(await locator.getLocation({ ruleId: 'r-1', host: SEARCH_HOST.rules })).toMatchObject({
      app: 'search',
      path: '/alerting/r-1',
    });
  });
});
