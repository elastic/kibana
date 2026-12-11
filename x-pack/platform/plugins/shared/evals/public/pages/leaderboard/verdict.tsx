/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { LeaderboardModel } from '@kbn/evals-common';
import { groupByTier, joinList } from './leaderboard_helpers';
import * as i18n from './translations';

const list = (items: string[]) => joinList(items, i18n.LIST_SEPARATOR, i18n.LIST_LAST_SEPARATOR);

const Stat: React.FC<{ text: string; tip: string }> = ({ text, tip }) => (
  <EuiFlexItem grow={false}>
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiText size="s" color="subdued">
          {text}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiIconTip type="info" color="subdued" size="s" content={tip} />
      </EuiFlexItem>
    </EuiFlexGroup>
  </EuiFlexItem>
);

/**
 * One line of counts behind the ranking: which models were evaluated, which had too little
 * data, which were only evaluated on other suites and which suites could not be ranked.
 */
export const LeaderboardStats: React.FC<{
  models: LeaderboardModel[];
  availableModels: string[];
  unrankedSuites: string[];
  methodologyHref: string;
  onShowMethodology: () => void;
}> = ({ models, availableModels, unrankedSuites, methodologyHref, onShowMethodology }) => {
  const evaluated = new Set(models.map(({ modelId }) => modelId));
  const notRanked = models
    .filter(({ status }) => status === 'provisional')
    .map(({ modelId }) => modelId);
  const elsewhere = availableModels.filter((modelId) => !evaluated.has(modelId));

  return (
    <EuiFlexGroup gutterSize="l" alignItems="center" responsive={false} wrap>
      <Stat text={i18n.getEvaluatedCount(models.length)} tip={i18n.EVALUATED_TIP} />
      {notRanked.length > 0 && (
        <Stat text={i18n.getNotRankedCount(notRanked.length)} tip={list(notRanked)} />
      )}
      {elsewhere.length > 0 && (
        <Stat
          text={i18n.getElsewhereCount(elsewhere.length)}
          tip={i18n.getElsewhereTip(list(elsewhere))}
        />
      )}
      {unrankedSuites.length > 0 && (
        <Stat
          text={i18n.getUnrankedSuitesCount(unrankedSuites.length)}
          tip={i18n.getUnrankedSuitesTip(list(unrankedSuites))}
        />
      )}
      <EuiFlexItem grow={false}>
        <EuiText size="s">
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
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const LeaderboardVerdict: React.FC<{
  suites: string[];
  models: LeaderboardModel[];
  stats: React.ReactNode;
}> = ({ suites, models, stats }) => {
  const [topTier = [], nextTier] = groupByTier(models);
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
          {nextTier && (
            <>
              <br />
              {i18n.getNextTier(list(nextTier))}
            </>
          )}
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      {stats}
    </EuiPanel>
  );
};
