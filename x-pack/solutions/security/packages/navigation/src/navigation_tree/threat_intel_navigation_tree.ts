/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NodeDefinition } from '@kbn/core-chrome-browser';
import { SecurityPageName } from '../constants';
import { securityLink } from '../links';
import { i18nStrings } from '../i18n_strings';

/**
 * Prototype "Threat Intel" menu: it replaces the single Intelligence item and groups the threat
 * intelligence pages together with Detonate.
 */
export const createThreatIntelNavigationTree = (): NodeDefinition => ({
  id: 'securityGroup:threatIntel',
  icon: 'processor',
  title: i18nStrings.threatIntel.title,
  renderAs: 'panelOpener',
  children: [
    {
      id: SecurityPageName.threatHunts,
      link: securityLink(SecurityPageName.threatHunts),
    },
    {
      id: SecurityPageName.threatCommands,
      link: securityLink(SecurityPageName.threatCommands),
    },
    {
      id: SecurityPageName.threatIntelligence,
      link: securityLink(SecurityPageName.threatIntelligence),
      title: i18nStrings.threatIntel.indicatorsAndEnrichment,
    },
    {
      id: SecurityPageName.detonate,
      link: securityLink(SecurityPageName.detonate),
    },
  ],
});
