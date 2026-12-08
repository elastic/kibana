/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiBasicTable,
  EuiButton,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { TEAM_FIELDS, type OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { TEAMS_PATH } from '../../common/ownership_urls';
import { NIGHTSHIFT_TEAM_QUERY_PARAM } from '../../common/url_params';
import { useInAppClick } from '../../components/ui/service_link';
import {
  useOwnershipApiActions,
  useOwnershipServices,
  useOwnershipTeam,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { ManageWithApiButton } from './api_flyout';
import { FieldWithFreshness, FreshnessDot } from './freshness';
import { KnowledgeCard } from './knowledge_card';
import { buildEvidenceRows } from './evidence_rows';
import { EvidenceSection } from './evidence_section';
import { ConfirmButton } from './record_header_actions';
import { recordLine } from './record_line';
import { OwnershipStateBadge } from './state_badge';
import { useConnectedSources } from './connected_sources';
import { SuggestionRowActions } from './known_suggestions';
import { useRunDecisions } from './use_run_decisions';
import {
  latestLastSet,
  teamReviewItems,
  isKnownState,
  serviceState,
  teamSources,
  teamState,
  type KnownState,
} from './ownership_model';
import { ServiceFlyoutFromUrl } from './service_flyout';
import { OpenServiceLink } from './services_list';
import { TeamFormFlyout } from './team_form';
import { FIELD_LABELS, ToConfirmBlock } from './to_confirm';

/** A suggested section with more than this many rows starts collapsed. */
export const SUGGESTED_COLLAPSE_AFTER = 5;

/** The team's services: the ones we know first, then suggestions with Accept and Dismiss. */
const ServicesSections = ({ team, canManage }: { team: OwnershipTeam; canManage: boolean }) => {
  const { toConnector } = useConnectedSources();
  const { data: list } = useOwnershipServices();
  const { acceptService, dismissService } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const withState = team.services
    .filter(({ status }) => status !== 'dismissed')
    .map((service) => {
      const seen = list?.services.find(({ name }) => name === service.name)?.seen_in_data;
      return {
        service,
        state: serviceState({ status: service.status, seen_in_data: seen }) as KnownState,
        seen,
      };
    });
  type Row = (typeof withState)[number];
  const known = withState.filter(({ state }) => isKnownState(state));
  const suggested = withState.filter(({ state }) => !isKnownState(state));

  const columns = (withActions: boolean): Array<EuiBasicTableColumn<Row>> => [
    {
      name: i18n.translate('xpack.nightshift.teamPage.service', { defaultMessage: 'Service' }),
      render: ({ service }: Row) => <OpenServiceLink service={service.name} />,
    },
    {
      name: i18n.translate('xpack.nightshift.teamPage.status', { defaultMessage: 'Status' }),
      width: '190px',
      render: ({ service, state, seen }: Row) => (
        <OwnershipStateBadge
          state={state}
          lastSet={latestLastSet(service.meta)}
          seenAt={seen?.last_seen}
          signals={seen?.signals}
          connectors={
            service.source ? [toConnector(service.source) ?? ''].filter(Boolean) : undefined
          }
        />
      ),
    },
    {
      name: i18n.translate('xpack.nightshift.teamPage.ownerFreshness', {
        defaultMessage: 'Owner freshness',
      }),
      render: ({ service }: Row) => <FreshnessDot value={team.name} meta={service.meta?.owner} />,
    },
    {
      name: i18n.translate('xpack.nightshift.teamPage.telemetry', {
        defaultMessage: 'Telemetry',
      }),
      render: ({ service }: Row) =>
        service.telemetry_names && service.telemetry_names.length > 0 ? (
          service.telemetry_names.join(', ')
        ) : (
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.nightshift.teamPage.notSeen', { defaultMessage: 'Not seen' })}
          </EuiText>
        ),
    },
    ...(withActions && canManage
      ? [
          {
            name: '',
            width: '200px',
            render: ({ service }: Row) => (
              <SuggestionRowActions
                name={service.name}
                onAdd={() =>
                  runDecisions(
                    [service],
                    (item) => acceptService.mutateAsync({ id: item.name, team: team.slug }),
                    () =>
                      i18n.translate('xpack.nightshift.teamPage.added', {
                        defaultMessage: 'Added {name}',
                        values: { name: service.name },
                      })
                  )
                }
                onDismiss={() =>
                  runDecisions(
                    [service],
                    (item) => dismissService.mutateAsync({ id: item.name, team: team.slug }),
                    () =>
                      i18n.translate('xpack.nightshift.teamPage.dismissedService', {
                        defaultMessage: 'Dismissed {name}',
                        values: { name: service.name },
                      })
                  )
                }
              />
            ),
          } as EuiBasicTableColumn<Row>,
        ]
      : []),
  ];

  const table = (rows: Row[], testSubject: string, withActions: boolean, empty: string) => (
    <EuiBasicTable<Row>
      tableCaption={testSubject}
      items={rows}
      itemId={({ service }) => service.name}
      columns={columns(withActions)}
      noItemsMessage={empty}
      data-test-subj={testSubject}
    />
  );

  const suggestedTitle = i18n.translate('xpack.nightshift.teamPage.suggestedServices', {
    defaultMessage: 'Suggested services ({count})',
    values: { count: suggested.length },
  });

  return (
    <>
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.nightshift.teamPage.knownServices', {
            defaultMessage: 'Known services ({count})',
            values: { count: known.length },
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {table(
        known,
        'nightshiftTeamServices',
        false,
        i18n.translate('xpack.nightshift.teamPage.noServices', {
          defaultMessage: 'No known services yet',
        })
      )}
      {suggested.length > 0 ? (
        <>
          <EuiSpacer size="l" />
          <EuiAccordion
            id="nightshiftTeamSuggestedServices"
            // Collapsed when there are many, so a long list of suggestions does not bury the page.
            initialIsOpen={suggested.length <= SUGGESTED_COLLAPSE_AFTER}
            buttonContent={
              <EuiTitle size="xs">
                <h3>{suggestedTitle}</h3>
              </EuiTitle>
            }
            extraAction={
              canManage ? (
                <EuiButton
                  size="s"
                  onClick={() =>
                    runDecisions(
                      suggested.map(({ service }) => service),
                      (item) => acceptService.mutateAsync({ id: item.name, team: team.slug }),
                      (count) =>
                        i18n.translate('xpack.nightshift.teamPage.addedAll', {
                          defaultMessage:
                            'Added {count, plural, one {# service} other {# services}}',
                          values: { count },
                        })
                    )
                  }
                  data-test-subj="nightshiftAcceptAllServices"
                >
                  {i18n.translate('xpack.nightshift.teamPage.acceptAll', {
                    defaultMessage: 'Accept all',
                  })}
                </EuiButton>
              ) : undefined
            }
            data-test-subj="nightshiftTeamSuggestedAccordion"
          >
            <EuiSpacer size="s" />
            {table(suggested, 'nightshiftTeamSuggestedServices', true, '')}
          </EuiAccordion>
        </>
      ) : null}
    </>
  );
};

/** A team: who it is, how to reach it, what it owns, and what is waiting for a person. */
export const TeamPage = () => {
  const { id } = useParams<{ id: string }>();
  const { application } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const inAppClick = useInAppClick();
  const { data: team, isLoading, isError } = useOwnershipTeam(id);
  const { data: all } = useOwnershipTeams();
  const { acceptTeam, dismissTeam, patchTeam } = useOwnershipApiActions();
  const [isEditing, setIsEditing] = useState(false);

  const teamsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: TEAMS_PATH });

  if (isLoading) {
    return <EuiLoadingSpinner size="xl" data-test-subj="nightshiftTeamPageLoading" />;
  }
  if (isError || !team) {
    return (
      <EuiCallOut
        announceOnMount
        color="warning"
        iconType="warning"
        title={i18n.translate('xpack.nightshift.teamPage.notFound', {
          defaultMessage: 'Nightshift has no team "{id}"',
          values: { id },
        })}
        data-test-subj="nightshiftTeamPageNotFound"
      >
        <EuiLink href={teamsHref} onClick={inAppClick(teamsHref)}>
          {i18n.translate('xpack.nightshift.teamPage.backToTeams', {
            defaultMessage: 'Back to Teams',
          })}
        </EuiLink>
      </EuiCallOut>
    );
  }

  const isSuggested = team.status === 'suggested';
  const sources = teamSources(team);
  const investigationsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: `/investigations?${NIGHTSHIFT_TEAM_QUERY_PARAM}=${encodeURIComponent(team.slug)}`,
  });

  return (
    <div data-test-subj="nightshiftTeamPage">
      <EuiText size="xs" color="subdued">
        <EuiLink href={teamsHref} onClick={inAppClick(teamsHref)}>
          {i18n.translate('xpack.nightshift.teamPage.teams', { defaultMessage: 'Teams' })}
        </EuiLink>
        {' › '}
        {team.name}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiTitle size="m">
                <h2>{team.name}</h2>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <OwnershipStateBadge
                state={teamState(team) as KnownState}
                lastSet={latestLastSet(team.meta)}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          {recordLine(team) ? (
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftRecordLine">
              {recordLine(team)}
            </EuiText>
          ) : null}
          <EuiText size="xs" color="subdued" data-test-subj="nightshiftTeamPageSubtitle">
            {[
              team.aliases.length > 0
                ? i18n.translate('xpack.nightshift.teamPage.aliases', {
                    defaultMessage: 'aliases: {aliases}',
                    values: { aliases: team.aliases.join(', ') },
                  })
                : undefined,
              sources.length > 0
                ? i18n.translate('xpack.nightshift.teamPage.seenIn', {
                    defaultMessage: 'seen in {sources}',
                    values: { sources: sources.join(', ') },
                  })
                : undefined,
              team.previously_dismissed
                ? i18n.translate('xpack.nightshift.teamPage.previouslyDismissed', {
                    defaultMessage: 'dismissed before, suggested again by a new source',
                  })
                : undefined,
            ]
              .filter(Boolean)
              .join(' · ')}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" responsive={false} wrap>
            {canManage && isSuggested ? (
              <EuiFlexItem grow={false}>
                <ConfirmButton
                  label={i18n.translate('xpack.nightshift.teamPage.confirm', {
                    defaultMessage: 'Confirm team',
                  })}
                  onConfirm={() => acceptTeam.mutate({ id: team.slug })}
                  onDismiss={() => dismissTeam.mutate({ id: team.slug })}
                  testSubject="nightshiftTeam"
                />
              </EuiFlexItem>
            ) : null}
            {canManage ? (
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  iconType="pencil"
                  onClick={() => setIsEditing(true)}
                  data-test-subj="nightshiftTeamEdit"
                >
                  {i18n.translate('xpack.nightshift.teamPage.edit', { defaultMessage: 'Edit' })}
                </EuiButton>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <ManageWithApiButton target={{ entity: 'team', id: team.slug }} />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {/* Suggested services have their own section below; only the other items are listed here. */}
      <ToConfirmBlock
        items={teamReviewItems(team, all?.teams ?? []).filter(
          ({ kind }) => kind !== 'new_service' && kind !== 'suggested_service'
        )}
        canManage={canManage}
        compact
      />
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m" wrap>
        <EuiFlexItem css={{ minInlineSize: 320 }}>
          <EuiPanel hasBorder paddingSize="m" data-test-subj="nightshiftTeamContact">
            <EuiTitle size="xxs">
              <h3>
                {i18n.translate('xpack.nightshift.teamPage.contact', {
                  defaultMessage: 'Contact',
                })}
              </h3>
            </EuiTitle>
            <EuiSpacer size="s" />
            {TEAM_FIELDS.map((field) => (
              <React.Fragment key={field}>
                <FieldWithFreshness
                  label={FIELD_LABELS[field]}
                  value={team[field]}
                  meta={team.meta?.[field]}
                  testSubject={`nightshiftTeamField-${field}`}
                />
                <EuiSpacer size="s" />
              </React.Fragment>
            ))}
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem css={{ minInlineSize: 260 }}>
          <KnowledgeCard filter={{ team: team.slug }} />
          <EuiSpacer size="s" />
          <EuiLink
            href={investigationsHref}
            onClick={inAppClick(investigationsHref)}
            data-test-subj="nightshiftTeamInvestigations"
          >
            {i18n.translate('xpack.nightshift.teamPage.investigations', {
              defaultMessage: "This team's investigations →",
            })}
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      <ServicesSections team={team} canManage={canManage} />
      <EuiSpacer size="l" />
      <EvidenceSection
        rows={buildEvidenceRows({
          record: team,
          meta: team.meta,
          suggestions: team.suggestions,
          wiki: all?.teams.find(({ slug }) => slug === team.slug)?.wiki_evidence,
        })}
      />
      {isEditing ? (
        <TeamFormFlyout
          team={team}
          onClose={() => setIsEditing(false)}
          onSave={(body) => patchTeam.mutateAsync({ id: team.slug, body })}
        />
      ) : null}
      <ServiceFlyoutFromUrl />
    </div>
  );
};
