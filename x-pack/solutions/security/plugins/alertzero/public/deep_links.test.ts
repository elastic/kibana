/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import { SecurityPageName } from '@kbn/deeplinks-security';
import { getAlertZeroDeepLinks } from './deep_links';

const ALL_LINK_IDS = [
  SecurityPageName.alertZeroHome,
  SecurityPageName.alertZeroEscalations,
  SecurityPageName.alertZeroWatches,
  SecurityPageName.alertZeroTrails,
];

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

  it('orders AlertZero, Escalations, then Watches before every Security entry in the Classic navigation', () => {
    const orders = getAlertZeroDeepLinks().map(({ order }) => order ?? Infinity);

    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    // Security's Classic nav entries start at 1.
    expect(Math.max(...orders)).toBeLessThan(1);
  });

  it('registers no link for a page the app does not route', () => {
    // Chats and Records were placeholder routes; a deep link outliving its route is a dead
    // sidebar entry and a dead global-search hit.
    const paths = getAlertZeroDeepLinks().map((link) => link.path);

    expect(paths).not.toContain('/chats');
    expect(paths).not.toContain('/records');
  });

  it('includes the escalations link when showEscalations capability is true', () => {
    const capabilities = {
      agenticInvestigations: { showEscalations: true },
    } as unknown as Capabilities;

    const ids = getAlertZeroDeepLinks(capabilities).map((link) => link.id);

    expect(ids).toEqual(ALL_LINK_IDS);
    expect(ids).toContain(SecurityPageName.alertZeroEscalations);
  });

  it('omits the escalations link when showEscalations capability is false', () => {
    const capabilities = {
      agenticInvestigations: { showEscalations: false },
    } as unknown as Capabilities;

    const ids = getAlertZeroDeepLinks(capabilities).map((link) => link.id);

    expect(ids).not.toContain(SecurityPageName.alertZeroEscalations);
    // Other links should still be present.
    expect(ids).toContain(SecurityPageName.alertZeroWatches);
  });

  it('registers the Trails link at /trails whatever the escalations capability says', () => {
    const capabilities = {
      agenticInvestigations: { showEscalations: false },
    } as unknown as Capabilities;

    [undefined, capabilities].forEach((caps) => {
      const trails = getAlertZeroDeepLinks(caps).find(
        (link) => link.id === SecurityPageName.alertZeroTrails
      );

      expect(trails).toMatchObject({ path: '/trails', title: 'Trails' });
      expect(trails?.visibleIn).toEqual(['globalSearch', 'classicSideNav', 'projectSideNav']);
    });
  });

  it('includes the escalations link when agenticInvestigations capability namespace is absent', () => {
    // A deployment where the plugin is not installed; capabilities block is missing entirely.
    const capabilities = {} as unknown as Capabilities;

    const ids = getAlertZeroDeepLinks(capabilities).map((link) => link.id);

    expect(ids).toContain(SecurityPageName.alertZeroEscalations);
  });
});
