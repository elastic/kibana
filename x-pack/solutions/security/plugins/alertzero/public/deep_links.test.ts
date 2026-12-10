/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecurityPageName } from '@kbn/deeplinks-security';
import { getAlertZeroDeepLinks } from './deep_links';

const ALL_LINK_IDS = [SecurityPageName.alertZeroHome, SecurityPageName.alertZeroWatches];

describe('getAlertZeroDeepLinks', () => {
  it('registers the AlertZero pages without Discover or Dashboards stubs when no capabilities are passed', () => {
    const ids = getAlertZeroDeepLinks().map((link) => link.id);

    expect(ids).toEqual(ALL_LINK_IDS);
    expect(ids).not.toContain('discover');
    expect(ids).not.toContain('dashboards');
    expect(ids).not.toContain('more');
  });

  it('lists every page in the Classic navigation', () => {
    for (const { visibleIn } of getAlertZeroDeepLinks()) {
      expect(visibleIn).toContain('classicSideNav');
    }
  });

  it('orders AlertZero then Watches before every Security entry in the Classic navigation', () => {
    const orders = getAlertZeroDeepLinks().map(({ order }) => order ?? Infinity);

    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    // Security's Classic nav entries start at 1.
    expect(Math.max(...orders)).toBeLessThan(1);
  });

  it('registers no link for a page the app does not route', () => {
    // Chats, Records, and Escalations are not routed in AlertZero.
    const paths = getAlertZeroDeepLinks().map((link) => link.path);

    expect(paths).not.toContain('/chats');
    expect(paths).not.toContain('/records');
    expect(paths).not.toContain('/escalations');
  });
});
