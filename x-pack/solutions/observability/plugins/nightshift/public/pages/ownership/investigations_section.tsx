/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon, EuiLink, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { NIGHTSHIFT_TEAM_QUERY_PARAM } from '../../common/url_params';
import { useInAppClick } from '../../components/ui/service_link';
import { useFetchInvestigations } from '../../data/investigations/use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';
import { useInvestigationUrl } from '../knowledge/wiki/details_panel';
import { FlyoutSection, ItemRow, oneLine, SectionEmpty, SectionViewAll } from './flyout_section';
import { relativeTime, shortAgo } from './seen_in_data';

/** A flyout lists this many investigations; "View all" opens the rest on the Investigations page. */
export const MAX_FLYOUT_INVESTIGATIONS = 3;

/** Running and finished investigations together, newest first, each once, at most `max`. */
export const recentInvestigations = (
  lists: ReadonlyArray<readonly InvestigationSummary[]>,
  max = MAX_FLYOUT_INVESTIGATIONS
): InvestigationSummary[] => {
  const byId = new Map<string, InvestigationSummary>();
  for (const item of lists.flat()) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  return [...byId.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, max);
};

const SEVERITY_COLORS: Record<string, 'danger' | 'warning' | 'primary'> = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'primary',
};

const titleOf = (item: InvestigationSummary) =>
  item.title && !item.title_pending
    ? item.title
    : (item.subjects[0]?.summary ??
      i18n.translate('xpack.nightshift.investigationsSection.untitled', {
        defaultMessage: 'Investigation',
      }));

const InvestigationLine = ({ item }: { item: InvestigationSummary }) => {
  const { euiTheme } = useEuiTheme();
  const investigationUrl = useInvestigationUrl();
  const inAppClick = useInAppClick();
  const href = investigationUrl(item.id);
  const title = titleOf(item);
  const severity = item.metadata?.severity;
  const color = SEVERITY_COLORS[severity ?? ''];
  return (
    <ItemRow
      testSubject={`nightshiftFlyoutInvestigation-${item.id}`}
      icon={
        <EuiIcon
          type="dot"
          color={color ? euiTheme.colors[color] : euiTheme.colors.mediumShade}
          aria-label={severity ?? ''}
        />
      }
      name={
        <EuiLink
          data-test-subj="nightshiftInvestigationLineLink"
          href={href}
          onClick={inAppClick(href)}
          title={title}
          css={oneLine}
        >
          {title}
        </EuiLink>
      }
      trailing={[
        <EuiToolTip key="time" content={relativeTime(item.updated_at)}>
          <EuiText size="xs" color="subdued" tabIndex={0} css={{ whiteSpace: 'nowrap' }}>
            {item.in_progress
              ? i18n.translate('xpack.nightshift.investigationsSection.running', {
                  defaultMessage: 'Running',
                })
              : shortAgo(item.updated_at)}
          </EuiText>
        </EuiToolTip>,
      ]}
    />
  );
};

/** Up to five, newest first, so the Evidence tab can list five and Overview the first three. */
export const EVIDENCE_INVESTIGATIONS = 5;

/** The newest investigations about a team or service, how many there are, and where to see all. */
export const useRecentInvestigations = (
  filter: { team: string } | { service: string },
  total?: number
) => {
  const { application } = useKibana().services;
  const scope = 'team' in filter ? { teams: [filter.team] } : { services: [filter.service] };
  const running = useFetchInvestigations({ ...scope, inProgress: true });
  const rest = useFetchInvestigations({
    ...scope,
    inProgress: false,
    perPage: EVIDENCE_INVESTIGATIONS,
  });
  const investigations = recentInvestigations(
    [running.investigations, rest.investigations],
    EVIDENCE_INVESTIGATIONS
  );
  const count = Math.max(total ?? 0, running.total + rest.total);
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path:
      'team' in filter
        ? `/investigations?${NIGHTSHIFT_TEAM_QUERY_PARAM}=${encodeURIComponent(filter.team)}`
        : `/investigations?service=${encodeURIComponent(filter.service)}`,
  });
  return { investigations, count, href };
};

/**
 * "Investigations (N)": the newest three about a team or a service, then "View all" on the
 * Investigations page with the same filter.
 */
export const InvestigationsSection = ({
  filter,
  total,
}: {
  filter: { team: string } | { service: string };
  /** All investigations about it, when known (the rows are only the newest open ones). */
  total?: number;
}) => {
  const inAppClick = useInAppClick();
  const { investigations, count, href } = useRecentInvestigations(filter, total);
  const rows = investigations.slice(0, MAX_FLYOUT_INVESTIGATIONS);
  return (
    <FlyoutSection
      title={i18n.translate('xpack.nightshift.investigationsSection.title', {
        defaultMessage: 'Investigations',
      })}
      count={count}
      testSubject="nightshiftFlyoutInvestigations"
    >
      {rows.length === 0 ? (
        <SectionEmpty
          testSubject="nightshiftFlyoutInvestigationsEmpty"
          text={i18n.translate('xpack.nightshift.investigationsSection.none', {
            defaultMessage: 'No open investigations',
          })}
        />
      ) : (
        rows.map((item) => <InvestigationLine key={item.id} item={item} />)
      )}
      <SectionViewAll
        label={i18n.translate('xpack.nightshift.investigationsSection.viewAll', {
          defaultMessage: '{count, plural, =0 {View investigations} other {View all #}}',
          values: { count },
        })}
        href={href}
        onClick={inAppClick(href)}
        testSubject="nightshiftFlyoutInvestigationsViewAll"
      />
    </FlyoutSection>
  );
};
