/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { SecurityPageName } from '../types';
import { appLinks, withEntityAnalyticsLinks } from './app_links';
import type { LinkItem, AppLinkItems } from '../../common/links/types';

const traverse = (linksItems: AppLinkItems, fn: (link: LinkItem) => void) => {
  linksItems.forEach((link) => {
    fn(link);
    if (link.links) {
      traverse(link.links, fn);
    }
  });
};

describe('Security app links', () => {
  it('should only contain static paths', () => {
    traverse(appLinks, (link) => {
      expect(link.path).not.toContain('/:');
    });
  });
});

describe('withEntityAnalyticsLinks', () => {
  const ids = (links: AppLinkItems) => links.map(({ id }) => id);

  it('swaps the Entity analytics link for the new navigation one when the flag is on', () => {
    const result = withEntityAnalyticsLinks(appLinks, true);

    expect(ids(result)).toContain(SecurityPageName.entityAnalyticsLanding);
    expect(ids(result)).not.toContain(SecurityPageName.entityAnalyticsHomePage);
    expect(result).toHaveLength(appLinks.length);
  });

  it('keeps the Entity analytics link in the same position', () => {
    const result = withEntityAnalyticsLinks(appLinks, true);
    const index = ids(appLinks).indexOf(SecurityPageName.entityAnalyticsHomePage);

    expect(result[index].id).toBe(SecurityPageName.entityAnalyticsLanding);
  });

  it('leaves the links unchanged when the flag is off', () => {
    expect(withEntityAnalyticsLinks(appLinks, false)).toEqual(appLinks);
  });
});
