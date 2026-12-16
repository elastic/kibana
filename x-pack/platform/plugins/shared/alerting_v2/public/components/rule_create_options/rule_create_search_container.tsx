/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { useService } from '@kbn/core-di-browser';
import {
  useRuleCreateSearch,
  type UseRuleCreateSearchOptions,
} from '../../hooks/use_rule_create_search';
import { useUnifiedRuleCreationEnabled } from '../../hooks/use_unified_rule_creation_enabled';
import { UserCapabilities } from '../../services/user_capabilities';
import { RuleCreateSearch } from '../rule_create_search';
import { RuleCreateSearchOptionsPanel } from './rule_create_search_options_panel';

/**
 * Owns the state of the create rule search, so typing only re-renders the search and not the page
 * that opened the flyout. Renders the search with the builder shortcuts below it, and nothing
 * while the unified rule creation flag is off, so a host that forgets to check the flag does not
 * show the experience.
 */
export const RuleCreateSearchContainer = (options: UseRuleCreateSearchOptions) => {
  const isUnifiedRuleCreationEnabled = useUnifiedRuleCreationEnabled();
  const search = useRuleCreateSearch(options);
  const canWrite = useService(UserCapabilities).canWrite('rules');

  if (!isUnifiedRuleCreationEnabled) {
    return null;
  }

  const { onCreateEsqlRule, onCreateThresholdRule, onBuildSequence } = options;

  return (
    <>
      <RuleCreateSearch {...search} />
      <EuiSpacer size="m" />
      <RuleCreateSearchOptionsPanel
        onCreateEsqlRule={onCreateEsqlRule}
        onCreateThresholdRule={onCreateThresholdRule}
        onBuildSequence={onBuildSequence}
        canWrite={canWrite}
      />
    </>
  );
};
