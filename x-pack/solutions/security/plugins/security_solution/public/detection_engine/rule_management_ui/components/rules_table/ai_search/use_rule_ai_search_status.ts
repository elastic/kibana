/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  RULE_AI_SEARCH_STATUS_URL,
  type RuleAiSearchStatusResponse,
} from '../../../../../../common/detection_engine/rule_management/ai_search';
import { useIsExperimentalFeatureEnabled } from '../../../../../common/hooks/use_experimental_features';
import { useSpaceId } from '../../../../../common/hooks/use_space_id';
import { useKibana } from '../../../../../common/lib/kibana';

export const RULE_AI_SEARCH_STATUS_QUERY_KEY = 'installed-rules-ai-search-status';

const FIRST_COPY_POLL_INTERVAL_MS = 3_000;

/** Status of AI search for installed rules in the current space. */
export const useRuleAiSearchStatus = () => {
  const {
    services: { http },
  } = useKibana();
  const spaceId = useSpaceId();
  const isFeatureEnabled = useIsExperimentalFeatureEnabled('installedRulesAiSearchEnabled');
  return useQuery(
    [RULE_AI_SEARCH_STATUS_QUERY_KEY, spaceId],
    ({ signal }) =>
      http.get<RuleAiSearchStatusResponse>(RULE_AI_SEARCH_STATUS_URL, { version: '1', signal }),
    {
      enabled: isFeatureEnabled && spaceId != null,
      retry: false,
      // Follow the first copy while it runs.
      refetchInterval: (data) =>
        data?.enabled && !data.firstCopyComplete ? FIRST_COPY_POLL_INTERVAL_MS : false,
    }
  );
};

/** The search box offers the AI option when the gate is open and the first copy is complete. */
export const useIsRuleAiSearchAvailable = (): boolean => {
  const { data } = useRuleAiSearchStatus();
  return data?.gate.open === true && data.enabled && data.firstCopyComplete;
};
