/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { AppHeaderMenu } from '@kbn/app-header';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { EMPTY_ENTITY_FILTERS } from '../../home/entities_grid/common';
import type { SignalCardData } from '../../home/needs_attention_tiles/data';
import { useGenerateAiBriefAction } from '../../home/ai_brief/use_generate_ai_brief_action';

export const OVERVIEW_AI_BRIEF_TEST_ID = 'eaOverviewAiBrief';

const GENERATE_AI_BRIEF_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.aiBrief.buttonLabel',
  { defaultMessage: 'Generate AI brief' }
);

/**
 * The Overview header's "Generate AI brief" primary action: the Needs attention signals and the
 * selected period, handed to Agent Builder. Undefined when the user can't use Agent Builder, and
 * disabled while the signals are still loading.
 */
export const useOverviewAiBriefAction = ({
  cards,
  timeRange,
  isWaitingForAccess,
}: {
  cards: SignalCardData[];
  timeRange: TimeRange;
  isWaitingForAccess: boolean;
}): AppHeaderMenu['primaryActionItem'] => {
  const { isAvailable, isLoading, open } = useGenerateAiBriefAction({
    cards,
    timeRange,
    entityFilters: EMPTY_ENTITY_FILTERS,
  });
  const isBusy = isLoading || isWaitingForAccess;

  return useMemo(
    () =>
      isAvailable
        ? {
            id: 'eaOverviewAiBrief',
            label: GENERATE_AI_BRIEF_LABEL,
            iconType: 'sparkles',
            testId: OVERVIEW_AI_BRIEF_TEST_ID,
            isLoading: isBusy,
            disableButton: isBusy,
            run: open,
          }
        : undefined,
    [isAvailable, isBusy, open]
  );
};
