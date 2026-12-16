/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MenuItem, NavigationStructure, SecondaryMenuItem } from '../../types';
import { getActiveItems } from './get_initial_active_items';

const createSecondary = (id: string, label: string): SecondaryMenuItem => ({
  id,
  label,
  href: `/${id}`,
});

const createMenuItem = (
  id: string,
  label: string,
  sections: MenuItem['sections'] = []
): MenuItem => ({
  id,
  label,
  href: `/${id}`,
  iconType: 'empty',
  sections,
});

const navigation: NavigationStructure = {
  primaryItems: [
    createMenuItem('home', 'Home'),
    createMenuItem('dashboards', 'Dashboards', [
      {
        id: 'dashboards-section',
        items: [createSecondary('dashboards-overview', 'Overview')],
      },
    ]),
  ],
  overflowItems: [],
  footerItems: [
    createMenuItem('settings', 'Settings', [
      {
        id: 'settings-section',
        items: [createSecondary('settings-general', 'General')],
      },
    ]),
  ],
};

describe('getActiveItems', () => {
  it('returns empty state when no active id is provided', () => {
    expect(getActiveItems(navigation)).toEqual({
      primaryItem: null,
      secondaryItem: null,
    });
  });

  it('returns the primary and secondary items when a secondary item in the primary menu matches', () => {
    const result = getActiveItems(navigation, 'dashboards-overview');

    expect(result.primaryItem?.id).toBe('dashboards');
    expect(result.secondaryItem?.id).toBe('dashboards-overview');
  });

  it('returns the footer item and secondary item when a footer secondary item matches', () => {
    const result = getActiveItems(navigation, 'settings-general');

    expect(result.primaryItem?.id).toBe('settings');
    expect(result.secondaryItem?.id).toBe('settings-general');
  });

  it('returns the primary item when the active id matches a primary menu item', () => {
    const result = getActiveItems(navigation, 'home');

    expect(result.primaryItem?.id).toBe('home');
    expect(result.secondaryItem).toBeNull();
  });

  it('returns the footer item when the active id matches a footer item', () => {
    const result = getActiveItems(navigation, 'settings');

    expect(result.primaryItem?.id).toBe('settings');
    expect(result.secondaryItem).toBeNull();
  });

  it('keeps the primary active when only a supplementary row matches', () => {
    const withSupplementarySections: NavigationStructure = {
      ...navigation,
      primaryItems: [
        {
          ...navigation.primaryItems[1],
          supplementarySections: [
            {
              id: 'recent',
              items: [createSecondary('recent-dashboard', 'Recent')],
            },
          ],
        },
      ],
    };

    expect(getActiveItems(withSupplementarySections, 'dashboards').primaryItem?.id).toBe(
      'dashboards'
    );
    expect(getActiveItems(withSupplementarySections, 'dashboards').secondaryItem).toBeNull();
    expect(getActiveItems(withSupplementarySections, 'recent-dashboard')).toEqual({
      primaryItem: null,
      secondaryItem: null,
    });
  });

  it('resolves a secondary item nested inside a section sub-group', () => {
    const navWithSubGroup: NavigationStructure = {
      primaryItems: [
        createMenuItem('home', 'Home'),
        createMenuItem('infra', 'Infrastructure', [
          {
            id: 'starred',
            label: 'Starred',
            items: [createSecondary('aws-ec2', 'AWS EC2')],
            subGroups: [
              {
                id: 'group-aws',
                label: 'AWS',
                items: [createSecondary('aws-lambda', 'AWS Lambda')],
              },
            ],
          },
        ]),
      ],
      footerItems: [],
    };

    // The panel must stay open (primaryItem resolved) when the active page is a
    // sub-group item, not just a flat section item.
    const result = getActiveItems(navWithSubGroup, 'aws-lambda');
    expect(result.primaryItem?.id).toBe('infra');
    expect(result.secondaryItem?.id).toBe('aws-lambda');
    expect(result.isLogoActive).toBe(false);
  });
});
