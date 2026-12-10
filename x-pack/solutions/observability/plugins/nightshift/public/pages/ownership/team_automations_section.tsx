/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiFlexGroup, EuiFlexItem, EuiLink, EuiSkeletonText, EuiSpacer, EuiText } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { NIGHTSHIFT_TEAM_QUERY_PARAM } from '../../common/url_params';
import { useInAppClick } from '../../components/ui/service_link';
import { useFetchAutomations } from '../../data/automations/use_automations';
import { useKibana } from '../../hooks/use_kibana';
import { AddExistingAutomations } from '../automations/list/add_existing_automations';
import { buildSuggestAutomationsPrompt } from '../automations/utils/suggest_automations_prompt';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { FlyoutSection } from './flyout_section';

/**
 * "Automations" in a team's flyout: how many are set up for the team and a link to them on the
 * Automations page; with none, a link to the team-filtered Automations page and (when manageable)
 * Add existing + Suggest automations.
 */
export const TeamAutomationsSection = ({
  team,
  canManage,
}: {
  team: { name: string; slug: string; status?: string };
  canManage: boolean;
}) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const ask = useAskNightshiftMessage();
  const { data, isLoading, isError } = useFetchAutomations();
  if (isError) return null;

  const slug = team.slug.toLowerCase();
  const automations = data?.automations ?? [];
  const count = automations.filter(({ teams }) =>
    teams?.some((candidate) => candidate.toLowerCase() === slug)
  ).length;
  const unassigned = automations.filter(({ teams }) => !teams?.length);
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
          <EuiSpacer size="s" />
          <EuiText size="s">
            <EuiLink
              href={href}
              onClick={inAppClick(href)}
              data-test-subj="nightshiftTeamAutomationsViewAll"
            >
              {i18n.translate('xpack.nightshift.teamAutomations.viewAll', {
                defaultMessage: 'View all automations',
              })}
            </EuiLink>
          </EuiText>
        </>
      ) : (
        <>
          <EuiText size="s" color="subdued" data-test-subj="nightshiftTeamAutomationsNone">
            {i18n.translate('xpack.nightshift.teamAutomations.none', {
              defaultMessage: 'No automations set up for this team yet',
            })}
          </EuiText>
          <EuiSpacer size="s" />
          <EuiText size="s">
            <EuiLink
              href={href}
              onClick={inAppClick(href)}
              data-test-subj="nightshiftTeamAutomationsOpenFiltered"
            >
              {i18n.translate('xpack.nightshift.teamAutomations.openFiltered', {
                defaultMessage: 'Open Automations for this team',
              })}
            </EuiLink>
          </EuiText>
          {canManage ? (
            <>
              <EuiSpacer size="s" />
              <EuiFlexGroup gutterSize="s" responsive={false} wrap>
                <EuiFlexItem grow={false}>
                  <AddExistingAutomations
                    teamSlug={team.slug}
                    unassigned={unassigned}
                    canManage={canManage}
                    testSubject="nightshiftTeamAutomationsAddExisting"
                    saveTestSubject="nightshiftTeamAutomationsAddExistingSave"
                  />
                </EuiFlexItem>
                {ask ? (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      iconType="sparkles"
                      onClick={() =>
                        ask(
                          buildSuggestAutomationsPrompt({
                            teams: [{ name: team.name, slug: team.slug }],
                          })
                        )
                      }
                      data-test-subj="nightshiftTeamAutomationsSuggest"
                    >
                      {i18n.translate('xpack.nightshift.teamAutomations.suggest', {
                        defaultMessage: 'Suggest automations',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                ) : null}
              </EuiFlexGroup>
            </>
          ) : null}
        </>
      )}
    </FlyoutSection>
  );
};
