/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiCode, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { TopClick } from '../../../../../common/types/usage';
import { BarList } from '../../../../components/bar_list';
import { DataPanel } from '../../../../components/data_panel';

const TITLE = i18n.translate('xpack.digitalExperience.overview.topClicks.title', {
  defaultMessage: 'Top clicked elements',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.topClicks.subtitle', {
  defaultMessage:
    'Top CSS selectors and their share of clicks in the available user action events.',
});

const sessionSubtitle = (count: number) =>
  i18n.translate('xpack.digitalExperience.overview.topClicks.sessionSubtitle', {
    defaultMessage:
      '{count, plural, one {# click} other {# clicks}} in session summaries, including click spans. CSS selectors and shares use only clicks from available user action events.',
    values: { count },
  });

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.overview.topClicks.empty', {
  defaultMessage: 'No clicked elements in the available events.',
});

/** The elements users clicked the most, by CSS selector. */
export function TopClicksPanel({
  clicks,
  totalClicks,
  sessionClicks,
  isLoading,
}: {
  clicks: TopClick[];
  totalClicks: number;
  sessionClicks?: number;
  isLoading: boolean;
}) {
  const items = clicks.map(({ cssSelector, tagName, count }) => {
    return {
      key: cssSelector,
      value: count,
      label: (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          {tagName && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">{tagName}</EuiBadge>
            </EuiFlexItem>
          )}
          <EuiFlexItem className="eui-textTruncate">
            <EuiCode transparentBackground>{cssSelector}</EuiCode>
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    };
  });

  return (
    <DataPanel
      title={TITLE}
      subtitle={sessionClicks === undefined ? SUBTITLE : sessionSubtitle(sessionClicks)}
      isLoading={isLoading}
      isEmpty={clicks.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs={sessionClicks === undefined}
      data-test-subj="digitalExperienceOverviewTopClicks"
    >
      <BarList items={items} total={totalClicks} aria-label={TITLE} />
    </DataPanel>
  );
}
