/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink, EuiPanel, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import type { LeaderboardModel } from '@kbn/evals-common';
import { groupByTier, joinList } from './leaderboard_helpers';
import * as i18n from './translations';

const list = (items: string[]) => joinList(items, i18n.LIST_SEPARATOR, i18n.LIST_LAST_SEPARATOR);

export const LeaderboardVerdict: React.FC<{
  suites: string[];
  unrankedSuites: string[];
  models: LeaderboardModel[];
  methodologyHref: string;
  onShowMethodology: () => void;
  note?: React.ReactNode;
}> = ({ suites, unrankedSuites, models, methodologyHref, onShowMethodology, note }) => {
  const [topTier = [], nextTier] = groupByTier(models);
  const notRanked = models
    .filter(({ status }) => status === 'provisional')
    .map(({ modelId }) => modelId);
  if (topTier.length === 0) {
    return null;
  }

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="evalsLeaderboardVerdict">
      <EuiTitle size="s">
        <h3>{i18n.getVerdictTitle(list(suites))}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s">
        <p>
          <strong>
            {topTier.length === 1
              ? i18n.getTopTierSingle(topTier[0])
              : i18n.getTopTierMany(list(topTier))}
          </strong>
          {nextTier && <> {i18n.getNextTier(list(nextTier))}</>}
        </p>
        {notRanked.length > 0 && (
          <p>
            <EuiText size="s" color="subdued" component="span">
              {i18n.getNotEnoughData(notRanked.length, list(notRanked))}
            </EuiText>
          </p>
        )}
        {unrankedSuites.length > 0 && (
          <p>
            <EuiText size="s" color="subdued" component="span">
              {i18n.getUnrankedSuites(unrankedSuites.length, list(unrankedSuites))}
            </EuiText>
          </p>
        )}
      </EuiText>
      {note}
      <EuiText size="s">
        <p>
          <EuiLink
            href={methodologyHref}
            onClick={(event: React.MouseEvent) => {
              if (event.metaKey || event.ctrlKey) {
                return;
              }
              event.preventDefault();
              onShowMethodology();
            }}
          >
            {i18n.LEARN_HOW}
          </EuiLink>
        </p>
      </EuiText>
    </EuiPanel>
  );
};
