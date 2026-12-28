/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiSkeletonRectangle, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { getRootEsqlQuery } from '@kbn/alerting-v2-schemas';
import { parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import { useFetchEpisodeQuery } from '../../hooks/use_fetch_episode_query';
import { useFetchRule } from '../../hooks/use_fetch_rule';
import { useAlertingEpisodeSourceDataView } from '../../hooks/use_alerting_episode_source_data_view';
import {
  isRuleError,
  isRuleForbidden,
  isRuleLoaded,
  isRuleLoading,
  isRuleNotFound,
} from '../../types/rule_state';
import { getNonEmptyGroupingFields } from '../../utils/episode_grouping_data';
import { AlertingEpisodeGroupingTags } from '../grouping/alerting_episode_grouping_tags';
import { getPanelTextSize, getPanelTitleSize } from './panel_title_sizes';
import { EpisodeReasonText } from './reason_text';
import type { AlertEpisodeDetailsServices } from './types';
import * as i18n from './translations';

export interface AlertEpisodeContextSectionProps {
  episodeId: string;
  services: Pick<
    AlertEpisodeDetailsServices,
    'data' | 'http' | 'expressions' | 'spaces' | 'dataViews'
  >;
  /** Renders the title one step smaller, for narrow hosts like the details flyout. */
  compressed?: boolean;
}

/**
 * Renders the episode context in a bordered panel: the rule reason of the episode, when it has
 * one, goes first, followed by the grouping field badges, which are the same ones the episodes
 * table rule cell shows. Each part is shown even when the other is not.
 */
export const AlertEpisodeContextSection = ({
  episodeId,
  services,
  compressed,
}: AlertEpisodeContextSectionProps) => {
  const {
    data: episode,
    isLoading,
    isError,
    isDataLoading,
    isDataError,
  } = useFetchEpisodeQuery({ episodeId, services });

  const ruleId = episode?.['rule.id'];
  const { ruleState } = useFetchRule({ id: ruleId, http: services.http });

  const sourceQuery =
    isRuleLoaded(ruleState) && ruleState.rule.query
      ? getRootEsqlQuery(ruleState.rule.query)
      : undefined;
  const { value: sourceDataView } = useAlertingEpisodeSourceDataView({
    query: sourceQuery,
    dataViews: services.dataViews,
    http: services.http,
  });

  if (isLoading || isDataLoading || isRuleLoading(ruleState)) {
    return (
      <EuiPanel hasBorder paddingSize="m" data-test-subj="alertingV2EpisodeContextSectionLoading">
        <EuiSkeletonRectangle width="100%" height={20} />
      </EuiPanel>
    );
  }

  const reason = episode?.reason || undefined;
  const groupingFields = isRuleLoaded(ruleState) ? (ruleState.rule.grouping?.fields ?? []) : [];
  const groupingData = parseEpisodeDataJson(episode?.episode_data);

  // Without the rule there is no grouping definition to show at all, and the badges render
  // nothing when no grouping field holds a value.
  const hasGrouping =
    !isRuleForbidden(ruleState) &&
    !isRuleNotFound(ruleState) &&
    getNonEmptyGroupingFields(groupingFields, groupingData, sourceDataView).length > 0;
  const hasGroupingError = isError || isDataError || isRuleError(ruleState);

  // An empty bordered panel would be left behind, so it is dropped.
  if (!reason && !hasGroupingError && !hasGrouping) {
    return null;
  }

  const groupingError = (
    <EuiText size="s" color="danger" data-test-subj="alertingV2EpisodeContextSectionError">
      {i18n.METADATA_LIST_GROUPING_ERROR}
    </EuiText>
  );

  if (!reason && hasGroupingError) {
    return groupingError;
  }

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="alertingV2EpisodeContextSection">
      {reason && (
        <>
          <EuiTitle size={getPanelTitleSize(compressed)}>
            <h4>{i18n.METADATA_LIST_REASON_LABEL}</h4>
          </EuiTitle>
          <EuiSpacer size="m" />
          <EpisodeReasonText
            reason={reason}
            size={getPanelTextSize(compressed)}
            data-test-subj="alertingV2EpisodeContextSectionReason"
          />
          {(hasGroupingError || hasGrouping) && <EuiSpacer size="m" />}
        </>
      )}
      {hasGroupingError && groupingError}
      {!hasGroupingError && hasGrouping && (
        <>
          <EuiTitle size={getPanelTitleSize(compressed)}>
            <h4>{i18n.METADATA_LIST_GROUPING_LABEL}</h4>
          </EuiTitle>
          <EuiSpacer size="m" />
          <AlertingEpisodeGroupingTags
            fields={groupingFields}
            data={groupingData}
            dataView={sourceDataView}
            data-test-subj="alertingV2EpisodeContextSectionTags"
          />
        </>
      )}
    </EuiPanel>
  );
};
