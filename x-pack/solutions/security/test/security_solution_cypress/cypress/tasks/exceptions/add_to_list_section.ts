/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LINK_TO_SHARED_LIST_RADIO, RULE_ACTION_LINK_RULE_SWITCH } from '../../screens/exceptions';

export const linkFirstRuleOnExceptionFlyout = () => {
  cy.get(RULE_ACTION_LINK_RULE_SWITCH).find('button').click();
};

export const linkFirstSharedListOnExceptionFlyout = () => {
  cy.get(LINK_TO_SHARED_LIST_RADIO).click();
  cy.get(RULE_ACTION_LINK_RULE_SWITCH).find('button').click();
};
