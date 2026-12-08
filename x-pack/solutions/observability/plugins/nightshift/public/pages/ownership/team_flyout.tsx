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
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiTitle,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { TEAM_FIELDS, type OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { NIGHTSHIFT_TEAM_QUERY_PARAM } from '../../common/url_params';
import { useInAppClick } from '../../components/ui/service_link';
import {
  useOwnershipApiActions,
  useOwnershipServices,
  useOwnershipTeam,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { buildEvidenceRows, type EvidenceRow } from './evidence_rows';
import { FieldValue, FreshnessDot } from './freshness';
import { KnowledgeSection } from './knowledge_card';
import { SuggestionRowActions } from './known_suggestions';
import {
  ObjectFlyout,
  RelatedLink,
  useEvidenceToggle,
  type FlyoutLevel,
  type KeyFact,
} from './object_flyout';
import {
  isKnownState,
  latestLastSet,
  serviceState,
  teamReviewItems,
  teamSources,
  teamState,
  type KnownState,
} from './ownership_model';
import { evidenceSummary, stateTooltip } from './record_line';
import { OwnershipStateBadge } from './state_badge';
import { TeamFormFlyout } from './team_form';
import { FIELD_LABELS, ToConfirmBlock } from './to_confirm';
import { useRunDecisions } from './use_run_decisions';

/** A suggested section with more than this many rows starts collapsed. */
export const SUGGESTED_COLLAPSE_AFTER = 5;

const TEAM_LABEL = i18n.translate('xpack.nightshift.teamFlyout.type', { defaultMessage: 'Team' });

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
      render: ({ service }: Row) => (
        <RelatedLink to={{ kind: 'service', id: service.name }}>{service.name}</RelatedLink>
      ),
    },
    {
      name: i18n.translate('xpack.nightshift.teamPage.status', { defaultMessage: 'Status' }),
      width: '170px',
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
    ...(withActions && canManage
      ? [
          {
            name: '',
            width: '180px',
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
      compressed
      data-test-subj={testSubject}
    />
  );

  const suggestedTitle = i18n.translate('xpack.nightshift.teamPage.suggestedServices', {
    defaultMessage: 'Suggested services ({count})',
    values: { count: suggested.length },
  });

  return (
    <>
      <EuiTitle size="xxs">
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
          <EuiSpacer size="m" />
          <EuiAccordion
            id="nightshiftTeamSuggestedServices"
            // Collapsed when there are many, so a long list of suggestions does not bury the rest.
            initialIsOpen={suggested.length <= SUGGESTED_COLLAPSE_AFTER}
            buttonContent={
              <EuiTitle size="xxs">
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

/** A team, in the one object layout: contact as key facts, its services, knowledge, evidence. */
export const TeamFlyout = ({
  id,
  level,
  onClose,
  onOpenAsMain,
}: {
  id: string;
  level: FlyoutLevel;
  onClose: () => void;
  onOpenAsMain?: () => void;
}) => {
  const { application } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const inAppClick = useInAppClick();
  const { data: team, isLoading, isError } = useOwnershipTeam(id);
  const { data: all } = useOwnershipTeams();
  const { acceptTeam, dismissTeam, patchTeam } = useOwnershipApiActions();
  const [isEditing, setIsEditing] = useState(false);
  const evidenceState = useEvidenceToggle(level);

  const state = team ? (teamState(team) as KnownState) : undefined;
  const sources = team ? teamSources(team) : [];
  const evidence: EvidenceRow[] = team
    ? buildEvidenceRows({
        record: team,
        meta: team.meta,
        suggestions: team.suggestions,
        // From the team's own route: the list leaves wiki links out, to stay fast.
        wiki: team.wiki_evidence,
        sources,
        aliases: team.aliases,
      })
    : [];
  if (team?.previously_dismissed) {
    evidence.splice(1, 0, {
      key: 'previously_dismissed',
      text: i18n.translate('xpack.nightshift.teamFlyout.previouslyDismissed', {
        defaultMessage: 'Dismissed before, suggested again by a new source',
      }),
      links: [],
    });
  }
  const isSuggested = team?.status === 'suggested';
  const fallbackName = (slug: string) =>
    all?.teams.find((other) => other.slug === slug || other.name === slug)?.name ?? slug;

  const keyFacts: KeyFact[] = team
    ? TEAM_FIELDS.map((field) => ({
        key: field,
        label: FIELD_LABELS[field],
        value: (
          <FieldValue
            value={
              field === 'fallback_team' && team.fallback_team
                ? fallbackName(team.fallback_team)
                : team[field]
            }
            meta={team.meta?.[field]}
            testSubject={`nightshiftTeamField-${field}`}
          />
        ),
      }))
    : [];

  const investigationsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: `/investigations?${NIGHTSHIFT_TEAM_QUERY_PARAM}=${encodeURIComponent(id)}`,
  });
  // Suggested services are under Related with their own buttons; only the other items are here.
  const toConfirmItems = team
    ? teamReviewItems(team, all?.teams ?? []).filter(
        ({ kind }) => kind !== 'new_service' && kind !== 'suggested_service'
      )
    : [];

  return (
    <>
      <ObjectFlyout
        level={level}
        onClose={onClose}
        testSubject="nightshiftTeamFlyout"
        evidence={evidence}
        evidenceState={evidenceState}
        header={{
          typeLabel: TEAM_LABEL,
          name: team?.name ?? id,
          badge:
            team && state ? (
              <OwnershipStateBadge
                state={state}
                lastSet={latestLastSet(team.meta)}
                tooltip={stateTooltip(team, state)}
              />
            ) : undefined,
          evidenceCount: evidence.length,
          evidenceSummary: team && state ? evidenceSummary(team, state, sources) : undefined,
          onEvidence: evidenceState.reveal,
          confirm:
            canManage && team && isSuggested ? (
              <EuiButton
                size="s"
                fill
                iconType="check"
                onClick={() => acceptTeam.mutate({ id: team.slug })}
                data-test-subj="nightshiftTeamConfirm"
              >
                {i18n.translate('xpack.nightshift.teamFlyout.confirm', {
                  defaultMessage: 'Confirm team',
                })}
              </EuiButton>
            ) : undefined,
          onEdit: canManage && team ? () => setIsEditing(true) : undefined,
          onDismiss:
            canManage && team && isSuggested
              ? () => dismissTeam.mutate({ id: team.slug })
              : undefined,
          api: { entity: 'team', id },
          level,
          onOpenAsMain,
          testSubject: 'nightshiftTeamFlyout',
        }}
        replaceBody={
          isLoading ? (
            <EuiLoadingSpinner size="l" data-test-subj="nightshiftTeamFlyoutLoading" />
          ) : isError || !team ? (
            <EuiCallOut
              announceOnMount
              color="warning"
              iconType="warning"
              title={i18n.translate('xpack.nightshift.teamPage.notFound', {
                defaultMessage: 'Nightshift has no team "{id}"',
                values: { id },
              })}
              data-test-subj="nightshiftTeamPageNotFound"
            />
          ) : undefined
        }
        keyFacts={keyFacts}
        toConfirm={
          toConfirmItems.length > 0 ? (
            <ToConfirmBlock items={toConfirmItems} canManage={canManage} compact />
          ) : undefined
        }
        related={
          team ? (
            <>
              <ServicesSections team={team} canManage={canManage} />
              <EuiSpacer size="m" />
              <EuiLink
                href={investigationsHref}
                onClick={inAppClick(investigationsHref)}
                data-test-subj="nightshiftTeamInvestigations"
              >
                {i18n.translate('xpack.nightshift.teamPage.investigations', {
                  defaultMessage: "This team's investigations →",
                })}
              </EuiLink>
            </>
          ) : undefined
        }
        knowledge={
          team ? <KnowledgeSection filter={{ team: team.slug }} name={team.name} /> : undefined
        }
      />
      {isEditing && team ? (
        <TeamFormFlyout
          team={team}
          onClose={() => setIsEditing(false)}
          onSave={(body) => patchTeam.mutateAsync({ id: team.slug, body })}
        />
      ) : null}
    </>
  );
};
