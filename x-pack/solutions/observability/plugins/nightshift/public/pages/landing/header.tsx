/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React from 'react';
import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SEVERITY_OPTIONS } from '@kbn/significant-events-schema';
import type { Severity } from '@kbn/nightshift-investigations-plugin/common';
import { GreetingTitle } from '../../components/ui/greeting_title';
import {
  getHeroMarkSeverity,
  HeroMark,
  type HeroMarkSeverity,
} from '../../components/ui/hero_mark';

export interface NightshiftHeaderProps {
  isLoading?: boolean;
  /** Finished open counts failed to load — show unavailable copy instead of a zero backlog. */
  hasSeverityCountsError?: boolean;
  /** In-progress investigations currently being worked. */
  activeInvestigationCount?: number;
  /** Finished severity counts; drive the hero title (most severe tier only) and status dot. */
  severityCounts?: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  /** Replaces the status-derived hero title. */
  title?: string;
}

const getGreeting = (): string => {
  const hour = new Date().getHours();

  if (hour < 12) {
    return i18n.translate('xpack.nightshift.hero.morningGreetingDescription', {
      defaultMessage: 'Good morning!',
    });
  }

  if (hour < 18) {
    return i18n.translate('xpack.nightshift.hero.afternoonGreetingDescription', {
      defaultMessage: 'Good afternoon!',
    });
  }

  return i18n.translate('xpack.nightshift.hero.eveningGreetingDescription', {
    defaultMessage: 'Good evening!',
  });
};

const getMostSevere = (
  severityCounts?: NightshiftHeaderProps['severityCounts']
): { severity: Severity; count: number } | undefined => {
  const severity = SEVERITY_OPTIONS.find((option) => (severityCounts?.[option] ?? 0) > 0);
  return severityCounts && severity ? { severity, count: severityCounts[severity] } : undefined;
};

const getHeroTitle = ({
  isLoading,
  hasSeverityCountsError,
  activeInvestigationCount,
  mostSevere,
}: {
  isLoading: boolean;
  hasSeverityCountsError: boolean;
  activeInvestigationCount: number;
  /** The most severe tier with finished investigations; lower tiers are left out of the title. */
  mostSevere?: { severity: Severity; count: number };
}): string => {
  if (isLoading) {
    return i18n.translate('xpack.nightshift.hero.checkingTitle', {
      defaultMessage: 'Looking into your data...',
    });
  }

  if (activeInvestigationCount > 0) {
    return i18n.translate('xpack.nightshift.hero.investigatingProblemsTitle', {
      defaultMessage:
        'Investigating {activeInvestigationCount, plural, one {# new problem} other {# new problems}}',
      values: { activeInvestigationCount },
    });
  }

  // Failed counts arrive as zeros — do not claim the backlog is clear.
  if (hasSeverityCountsError) {
    return i18n.translate('xpack.nightshift.hero.countUnavailableTitle', {
      defaultMessage: "Your investigation count couldn't be loaded",
    });
  }

  if (!mostSevere) {
    return i18n.translate('xpack.nightshift.hero.allClearTitle', {
      defaultMessage: 'Nothing urgent so far',
    });
  }

  return i18n.translate('xpack.nightshift.hero.needsYouTitle', {
    defaultMessage:
      '{severity, select, critical {{count, plural, one {# critical investigation needs you} other {# critical investigations need you}}} high {{count, plural, one {# high investigation needs you} other {# high investigations need you}}} medium {{count, plural, one {# medium investigation needs you} other {# medium investigations need you}}} low {{count, plural, one {# low investigation needs you} other {# low investigations need you}}} other {{count, plural, one {# investigation needs you} other {# investigations need you}}}}',
    values: { count: mostSevere.count, severity: mostSevere.severity },
  });
};

export function NightshiftHeader({
  isLoading = false,
  hasSeverityCountsError = false,
  activeInvestigationCount = 0,
  severityCounts,
  title: titleOverride,
}: NightshiftHeaderProps): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const title =
    titleOverride ??
    getHeroTitle({
      isLoading,
      hasSeverityCountsError,
      activeInvestigationCount,
      mostSevere: getMostSevere(severityCounts),
    });
  // Hide the status dot when counts failed — zeros are not a trustworthy "all clear".
  const markSeverity: HeroMarkSeverity | undefined =
    !hasSeverityCountsError && severityCounts ? getHeroMarkSeverity(severityCounts) : undefined;

  return (
    <EuiFlexItem
      grow={false}
      css={css`
        padding: 0;
      `}
    >
      <EuiFlexGroup
        alignItems="flexEnd"
        direction="row"
        gutterSize="l"
        justifyContent="spaceBetween"
        responsive={false}
      >
        <EuiFlexItem grow>
          <EuiFlexGroup
            alignItems="center"
            direction="row"
            gutterSize="none"
            responsive={false}
            css={css`
              /* 4px tighter than gutter m (16px → 12px). */
              gap: calc(${euiTheme.size.m} - ${euiTheme.size.xs});
            `}
          >
            <EuiFlexItem grow={false}>
              <HeroMark severity={markSeverity} />
            </EuiFlexItem>
            <EuiFlexItem>
              <GreetingTitle greeting={getGreeting()} title={title} />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiFlexItem>
  );
}
