/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSkeletonText, EuiText } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { NIGHTSHIFT_TEAM_QUERY_PARAM } from '../../common/url_params';
import { useInAppClick } from '../../components/ui/service_link';
import { useFetchAutomations } from '../../data/automations/use_automations';
import { useKibana } from '../../hooks/use_kibana';
import { FlyoutSection, SectionEmpty, SectionViewAll } from './flyout_section';

/**
 * "Automations" in a team's flyout: how many are set up for the team and a link to them on the
 * Automations page; with none, one line and a "Set automations" link to the Automations page
 * filtered to the team.
 */
export const TeamAutomationsSection = ({
  team,
}: {
  team: { name: string; slug: string; status?: string };
  /** Kept so callers need no change; the empty state is the same for everyone. */
  canManage?: boolean;
}) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const { data, isLoading, isError } = useFetchAutomations();
  if (isError) return null;

  const slug = team.slug.toLowerCase();
  const automations = data?.automations ?? [];
  const count = automations.filter(({ teams }) =>
    teams?.some((candidate) => candidate.toLowerCase() === slug)
  ).length;
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: `/automations?${NIGHTSHIFT_TEAM_QUERY_PARAM}=${encodeURIComponent(team.slug)}`,
  });

  return (
    <FlyoutSection
      title={i18n.translate('xpack.nightshift.teamAutomations.title', {
        defaultMessage: 'Automations',
      })}
      testSubject="nightshiftTeamAutomations"
    >
      {isLoading ? (
        <EuiSkeletonText lines={1} size="s" data-test-subj="nightshiftTeamAutomationsLoading" />
      ) : count > 0 ? (
        <>
          <EuiText size="s" data-test-subj="nightshiftTeamAutomationsCount">
            {i18n.translate('xpack.nightshift.teamAutomations.count', {
              defaultMessage: '{count, plural, one {# automation} other {# automations}}',
              values: { count },
            })}
          </EuiText>
          <SectionViewAll
            label={i18n.translate('xpack.nightshift.teamAutomations.viewAll', {
              defaultMessage: 'View all automations',
            })}
            href={href}
            onClick={inAppClick(href)}
            testSubject="nightshiftTeamAutomationsViewAll"
          />
        </>
      ) : (
        <SectionEmpty
          testSubject="nightshiftTeamAutomationsNone"
          text={i18n.translate('xpack.nightshift.teamAutomations.none', {
            defaultMessage: 'No automations set up for this team yet',
          })}
          action={{
            label: i18n.translate('xpack.nightshift.teamAutomations.setAutomations', {
              defaultMessage: 'Set automations',
            }),
            href,
            onClick: inAppClick(href),
            testSubject: 'nightshiftTeamAutomationsOpenFiltered',
          }}
        />
      )}
    </FlyoutSection>
  );
};
