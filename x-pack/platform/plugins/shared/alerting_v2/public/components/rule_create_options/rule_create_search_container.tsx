/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import {
  useRuleCreateSearch,
  type UseRuleCreateSearchOptions,
} from '../../hooks/use_rule_create_search';
import { RuleCreateSearch } from '../rule_create_search';

/**
 * Owns the state of the create rule search, so typing only re-renders the search and not the page
 * that opened the flyout. Renders nothing while the unified rule creation flag is off.
 */
export const RuleCreateSearchContainer = (options: UseRuleCreateSearchOptions) => {
  const search = useRuleCreateSearch(options);

  if (!search) {
    return null;
  }

  return (
    <>
      <RuleCreateSearch {...search} />
      <EuiSpacer size="l" />
    </>
  );
};
