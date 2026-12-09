/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FleetAuthz } from '../../../common';
import { createFleetAuthzMock } from '../../../common/mocks';

import { canAccessIntegrations } from './can_access_integrations';

const createAuthz = ({
  fleetAll = false,
  integrationsAll = false,
  readIntegrationPolicies = false,
}: {
  fleetAll?: boolean;
  integrationsAll?: boolean;
  readIntegrationPolicies?: boolean;
}): FleetAuthz => {
  const authz = createFleetAuthzMock();
  return {
    ...authz,
    fleet: { ...authz.fleet, all: fleetAll },
    integrations: { ...authz.integrations, all: integrationsAll, readIntegrationPolicies },
  };
};

describe('canAccessIntegrations', () => {
  it('denies access without any of the required privileges', () => {
    expect(canAccessIntegrations(createAuthz({}))).toBe(false);
  });

  it.each([
    ['Fleet all', { fleetAll: true }],
    ['Integrations all', { integrationsAll: true }],
    ['read integration policies', { readIntegrationPolicies: true }],
  ])('allows access with %s', (_, privileges) => {
    expect(canAccessIntegrations(createAuthz(privileges))).toBe(true);
  });
});
