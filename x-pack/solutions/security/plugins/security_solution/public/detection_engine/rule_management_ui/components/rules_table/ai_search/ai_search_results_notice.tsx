/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCallOut, EuiSpacer, EuiText } from '@elastic/eui';
import type { RulesQueryData } from '../../../../rule_management/logic/use_find_rules';
import * as i18n from './translations';

interface AiSearchResultsNoticeProps {
  searchMode: RulesQueryData['searchMode'];
  searchReason: RulesQueryData['searchReason'];
  total: number;
}

/** Says which search ran for a search with the AI option, and why when it was not the AI search. */
export const AiSearchResultsNotice = ({
  searchMode,
  searchReason,
  total,
}: AiSearchResultsNoticeProps) => {
  if (searchMode === 'ai' && !searchReason) {
    return (
      <>
        <EuiText size="s" color="subdued" data-test-subj="aiSearchResultsNotice">
          <p>{i18n.AI_RESULTS_TITLE(total)}</p>
        </EuiText>
        <EuiSpacer size="s" />
      </>
    );
  }
  if (!searchReason) {
    return null;
  }
  return (
    <>
      <EuiCallOut
        size="s"
        color="warning"
        iconType="warning"
        title={
          searchMode === 'ai'
            ? i18n.AI_RESULTS_PARTIAL(i18n.SEARCH_REASON(searchReason))
            : i18n.AI_FALLBACK_TITLE
        }
        data-test-subj="aiSearchFallbackNotice"
      >
        {searchMode !== 'ai' && <p>{i18n.SEARCH_REASON(searchReason)}</p>}
      </EuiCallOut>
      <EuiSpacer size="s" />
    </>
  );
};
