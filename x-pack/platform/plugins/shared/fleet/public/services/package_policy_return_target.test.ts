/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getPackagePolicyFormHref,
  getReturnTargetHref,
  getReturnTargetQuery,
  parseReturnTarget,
} from './package_policy_return_target';
import type { DynamicPagePathValues } from '../constants';

const getHref = (page: string, values: DynamicPagePathValues = {}) =>
  [page, ...Object.values(values)].join('/');

describe('parseReturnTarget', () => {
  it.each([
    ['?from=fleet-policy-list', 'agent-policy'],
    ['?from=integrations-policy-list', 'integration-policies'],
    ['?from=installed-integrations', 'installed-integrations'],
  ] as const)('reads %s', (search, expected) => {
    expect(parseReturnTarget(search, 'integration-overview')).toBe(expected);
  });

  it.each(['', '?from=unknown', '?isAgentless=true'])(
    'falls back to the default for %p',
    (search) => {
      expect(parseReturnTarget(search, 'agent-policy')).toBe('agent-policy');
    }
  );
});

describe('getReturnTargetQuery', () => {
  it('round-trips through parseReturnTarget', () => {
    expect(
      parseReturnTarget(`?${getReturnTargetQuery('installed-integrations')}`, 'agent-policy')
    ).toBe('installed-integrations');
  });

  it('is empty for a return target without a query value', () => {
    expect(getReturnTargetQuery('integration-overview')).toBe('');
  });
});

describe('getPackagePolicyFormHref', () => {
  const base = { getHref, packagePolicyId: 'pp-1', agentPolicyId: 'ap-1' };

  it('opens in Fleet when returning to the agent policy', () => {
    expect(
      getPackagePolicyFormHref({ ...base, action: 'edit', returnTarget: 'agent-policy' })
    ).toBe('edit_integration/ap-1/pp-1');
    expect(
      getPackagePolicyFormHref({ ...base, action: 'copy', returnTarget: 'agent-policy' })
    ).toBe('copy_integration/ap-1/pp-1');
  });

  it('opens in Integrations when returning to the integration policies', () => {
    expect(
      getPackagePolicyFormHref({ ...base, action: 'edit', returnTarget: 'integration-policies' })
    ).toBe('integration_policy_edit/pp-1');
  });

  it('opens in Integrations when returning to Installed integrations', () => {
    expect(
      getPackagePolicyFormHref({ ...base, action: 'copy', returnTarget: 'installed-integrations' })
    ).toBe('integration_policy_copy/pp-1?from=installed-integrations');
  });

  it('opens in Integrations and returns to the integration without an agent policy', () => {
    expect(
      getPackagePolicyFormHref({
        ...base,
        agentPolicyId: undefined,
        action: 'edit',
        returnTarget: 'agent-policy',
      })
    ).toBe('integration_policy_edit/pp-1');
  });

  it('opens an agentless policy in Integrations, returning to its agent policy', () => {
    expect(
      getPackagePolicyFormHref({
        ...base,
        action: 'edit',
        returnTarget: 'agent-policy',
        isAgentless: true,
        useIntegrationsRoute: true,
      })
    ).toBe('integration_policy_edit/pp-1?from=fleet-policy-list&isAgentless=true');
  });
});

describe('getReturnTargetHref', () => {
  it('returns to Installed integrations with the policies flyout open', () => {
    expect(
      getReturnTargetHref({
        getHref,
        returnTarget: 'installed-integrations',
        pkgkey: 'nginx-1.0.0',
      })
    ).toBe('integrations_installed?viewPolicies=nginx');
  });

  it('returns to the integration policies tab', () => {
    expect(
      getReturnTargetHref({ getHref, returnTarget: 'integration-policies', pkgkey: 'nginx-1.0.0' })
    ).toBe('integration_details_policies/nginx-1.0.0');
  });

  it('returns to the integration overview', () => {
    expect(
      getReturnTargetHref({ getHref, returnTarget: 'integration-overview', pkgkey: 'nginx-1.0.0' })
    ).toBe('integration_details_overview/nginx-1.0.0');
  });

  it('returns to the agent policy', () => {
    expect(
      getReturnTargetHref({
        getHref,
        returnTarget: 'agent-policy',
        pkgkey: 'nginx-1.0.0',
        agentPolicyId: 'ap-1',
      })
    ).toBe('policy_details/ap-1');
  });

  it('falls back to the integration overview without an agent policy', () => {
    expect(
      getReturnTargetHref({ getHref, returnTarget: 'agent-policy', pkgkey: 'nginx-1.0.0' })
    ).toBe('integration_details_overview/nginx-1.0.0');
  });
});
