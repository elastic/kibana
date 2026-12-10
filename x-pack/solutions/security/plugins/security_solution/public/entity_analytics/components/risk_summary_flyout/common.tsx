/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { EuiBasicTableColumn } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { sumBy } from 'lodash/fp';

import type { EntityRiskScore, EntityType, RiskStats } from '../../../../common/search_strategy';
import { formatRiskScore } from '../../common';
import { isRuleEventInput } from '../../common/risk_input_source';

interface TableItem {
  category: string;
  count: number | undefined;
  score: number;
}

interface EntityData {
  name: string;
  risk: RiskStats;
}

const formatContribution = (score: number): string =>
  `${score > 0 ? '+' : ''}${formatRiskScore(score)}`;

export const columnsArray: Array<EuiBasicTableColumn<TableItem>> = [
  {
    field: 'category',
    name: (
      <FormattedMessage
        id="xpack.securitySolution.flyout.entityDetails.riskInputColumnLabel"
        defaultMessage="Risk input"
      />
    ),
    truncateText: false,
    mobileOptions: { show: true },
    sortable: true,
    render: (category: string, { count }: TableItem) =>
      count === undefined ? category : `${category} (${count})`,
    footer: (
      <FormattedMessage
        id="xpack.securitySolution.flyout.entityDetails.categoryColumnFooterLabel"
        defaultMessage="Result"
      />
    ),
  },
  {
    field: 'score',
    name: (
      <FormattedMessage
        id="xpack.securitySolution.flyout.entityDetails.contributionColumnLabel"
        defaultMessage="Contribution"
      />
    ),
    truncateText: false,
    mobileOptions: { show: true },
    sortable: true,
    dataType: 'number',
    align: 'right',
    render: formatContribution,
    footer: (props) => (
      <span data-test-subj="risk-summary-result-score">
        {formatRiskScore(sumBy((i) => i.score, props.items))}
      </span>
    ),
  },
];

export const getItems: (
  entityData: EntityData | undefined,
  isPrivmonEnabled: boolean,
  isWatchlistEnabled: boolean
) => TableItem[] = (entityData, isPrivmonEnabled, isWatchlistEnabled) => {
  // A policy finding is an input of the same category as an alert, so the row holds both when one is saved.
  const holdsFindings = !!entityData?.risk.inputs?.some(isRuleEventInput);
  const items = [
    {
      category: holdsFindings
        ? i18n.translate(
            'xpack.securitySolution.flyout.entityDetails.alertsAndFindingsGroupLabel',
            {
              defaultMessage: 'Alerts and policy findings',
            }
          )
        : i18n.translate('xpack.securitySolution.flyout.entityDetails.alertsGroupLabel', {
            defaultMessage: 'Alerts',
          }),
      score: entityData?.risk.category_1_score ?? 0,
      count: entityData?.risk.category_1_count ?? 0,
    },

    {
      category: i18n.translate(
        'xpack.securitySolution.flyout.entityDetails.assetCriticalityGroupLabel',
        {
          defaultMessage: 'Asset Criticality',
        }
      ),
      score: isPrivmonEnabled
        ? (entityData?.risk.modifiers?.find((modifier) => modifier.type === 'asset_criticality')
            ?.contribution ?? 0)
        : (entityData?.risk.category_2_score ?? 0),
      count: undefined,
    },
  ];

  if (isPrivmonEnabled) {
    if (isWatchlistEnabled) {
      const watchlistModifiers =
        entityData?.risk.modifiers?.filter((modifier) => modifier.type === 'watchlist') ?? [];
      items.push({
        category: i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.watchlistsGroupLabel',
          {
            defaultMessage: 'Watchlists',
          }
        ),
        score: watchlistModifiers.reduce((sum, mod) => sum + mod.contribution, 0),
        count: watchlistModifiers.length,
      });
    } else {
      items.push({
        category: i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.privilegedUserGroupLabel',
          {
            defaultMessage: 'Privileged User',
          }
        ),
        score:
          entityData?.risk.modifiers?.find(
            (modifier) => modifier.type === 'watchlist' && modifier.subtype === 'privmon'
          )?.contribution ?? 0,
        count: undefined,
      });
    }
  }

  return items;
};

export const getEntityData = <T extends EntityType>(
  entityType: T,
  riskData: EntityRiskScore<T> | undefined
): EntityData | undefined => {
  return riskData?.[entityType];
};

export const LENS_VISUALIZATION_HEIGHT = 126; //  Static height in pixels specified by design
export const LENS_VISUALIZATION_MIN_WIDTH = 160; // Lens visualization min-width in pixels
export const SUMMARY_TABLE_MIN_WIDTH = 180; // Summary table min-width in pixels
export const LAST_30_DAYS = { from: 'now-30d', to: 'now' };
