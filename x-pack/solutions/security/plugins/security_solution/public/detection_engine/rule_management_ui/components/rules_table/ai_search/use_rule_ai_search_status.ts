/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  RULE_AI_SEARCH_SETTINGS_URL,
  type RuleAiSearchStatus,
} from '../../../../../../common/detection_engine/rule_management/ai_search';
import { useSpaceId } from '../../../../../common/hooks/use_space_id';
import { useKibana } from '../../../../../common/lib/kibana';

export const RULE_AI_SEARCH_STATUS_QUERY = 'installed-rules-ai-search-status';

export const useRuleAiSearchStatus = () => {
  const {
    services: { http },
  } = useKibana();
  const spaceId = useSpaceId();
  return useQuery(
    [RULE_AI_SEARCH_STATUS_QUERY, spaceId],
    ({ signal }) =>
      http.get<RuleAiSearchStatus>(RULE_AI_SEARCH_SETTINGS_URL, {
        version: '1',
        signal,
      }),
    {
      retry: false,
      refetchInterval: (data) =>
        data?.status === 'indexing' || data?.status === 'error' ? 3000 : false,
    }
  );
};
