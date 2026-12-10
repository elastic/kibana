/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationRoutingView } from '../../../../../common';
import { affectedWhy } from './responsible_blocks';

const role = (overrides: Partial<InvestigationRoutingView['responsible'][number]>) => ({
  team_id: 'billing',
  name: 'Platform Billing',
  role: 'responsible' as const,
  reason: 'alerted_on' as const,
  set_by: 'rule' as const,
  set_at: '2026-12-09T10:00:00.000Z',
  service: 'frontend',
  ...overrides,
});

describe('affectedWhy', () => {
  it('says who added a team by hand, and what the findings say otherwise', () => {
    expect(affectedWhy(role({ role: 'affected', reason: 'person', set_by_user: 'Roshan' }))).toBe(
      'Added by Roshan, for information'
    );
    expect(
      affectedWhy(role({ role: 'affected', reason: 'impact', service: 'checkout-api' }), 'frontend')
    ).toBe("Owns checkout-api, impacted by frontend · from the investigation's findings");
  });
});
