/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecurityPageName } from '../../../common/constants';
import type { AppLinkItems } from '../../common/links/types';
import { RISK_GRAPH_PAGE_TITLE } from '../pages/translations';
import type { PrototypeVersion } from './active_version';

/** Pages a prototype version renames: in the navigation, breadcrumbs and global search. */
const TITLES_BY_VERSION: Record<PrototypeVersion, Partial<Record<SecurityPageName, string>>> = {
  v0: {},
  v1: { [SecurityPageName.entityAnalyticsRiskLandscape]: RISK_GRAPH_PAGE_TITLE },
};

export const withPrototypeLinkTitles = (
  links: AppLinkItems,
  version: PrototypeVersion
): AppLinkItems =>
  links.map((link) => ({
    ...link,
    title: TITLES_BY_VERSION[version][link.id] ?? link.title,
    ...(link.links && { links: withPrototypeLinkTitles(link.links, version) as typeof link.links }),
  }));
