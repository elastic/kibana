/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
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
 * One line of counts behind the ranking: how many models were evaluated, which had too
 * little data and which suites could not be ranked.
 */
export const LeaderboardStats: React.FC<{
  models: LeaderboardModel[];
  unrankedSuites: string[];
  methodologyHref: string;
  onShowMethodology: () => void;
}> = ({ models, unrankedSuites, methodologyHref, onShowMethodology }) => {
  const notRanked = models
    .filter(({ status }) => status === 'provisional')
    .map(({ modelId }) => modelId);

  return (
    <EuiFlexGroup gutterSize="l" alignItems="center" responsive={false} wrap>
      <Stat text={i18n.getEvaluatedCount(models.length)} tip={i18n.EVALUATED_TIP} />
      {notRanked.length > 0 && (
        <Stat text={i18n.getNotRankedCount(notRanked.length)} tip={list(notRanked)} />
      )}
      {unrankedSuites.length > 0 && (
        <Stat
          text={i18n.getUnrankedSuitesCount(unrankedSuites.length)}
          tip={i18n.getUnrankedSuitesTip(list(unrankedSuites))}
        />
      )}
      <EuiFlexItem grow={false} css={{ marginLeft: 'auto' }}>
        <EuiButton
          size="s"
          color="text"
          iconType="question"
          href={methodologyHref}
          onClick={(event: React.MouseEvent) => {
            if (event.metaKey || event.ctrlKey) {
              return;
            }
            event.preventDefault();
            onShowMethodology();
          }}
          data-test-subj="evalsLeaderboardHowItWorks"
        >
          {i18n.LEARN_HOW}
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const TIER_LABEL_WIDTH = 88;

/** One tier of the verdict: a label and the tier's models as pills. */
const TierRow: React.FC<{
  label: string;
  models: string[];
  color: 'success' | 'primary';
  note?: string;
}> = ({ label, models, color, note }) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
    <EuiFlexItem grow={false} css={{ width: TIER_LABEL_WIDTH }}>
      <EuiText size="s">
        <strong>{label}</strong>
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
        {models.map((modelId) => (
          <EuiFlexItem grow={false} key={modelId}>
            <EuiBadge color={color}>{modelId}</EuiBadge>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiFlexItem>
    {note && (
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {note}
        </EuiText>
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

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
      <EuiSpacer size="m" />
      <TierRow
        label={i18n.TOP_TIER_LABEL}
        models={topTier}
        color="success"
        note={topTier.length === 1 ? i18n.TOP_TIER_SINGLE_NOTE : i18n.TOP_TIER_TIE_NOTE}
      />
      {nextTier && (
        <>
          <EuiSpacer size="s" />
          <TierRow label={i18n.NEXT_TIER_LABEL} models={nextTier} color="primary" />
        </>
      )}
      <EuiSpacer size="m" />
      {stats}
    </EuiPanel>
  );
};
