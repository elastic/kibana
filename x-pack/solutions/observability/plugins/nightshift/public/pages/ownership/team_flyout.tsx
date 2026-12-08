/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiCallOut, EuiLink, EuiLoadingSpinner, EuiText } from '@elastic/eui';
import { TEAM_FIELDS, type OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import {
  useOwnershipApiActions,
  useOwnershipServices,
  useOwnershipTeam,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { buildEvidenceRows, type EvidenceRow } from './evidence_rows';
import { askMissingForTeam, missingForTeam } from './ask_missing';
import { FlyoutSection, ItemRow, RowDecisions } from './flyout_section';
import { FieldValue, FreshnessDot } from './freshness';
import { InvestigationsSection } from './investigations_section';
import { KnowledgeSection } from './knowledge_card';
import {
  DetailsSection,
  ObjectFlyout,
  RelatedLink,
  useObjectTabs,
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
import { stateTooltip } from './record_line';
import { OwnershipStateBadge, StateMark, stateMarkLabel } from './state_badge';
import { TeamFormFlyout } from './team_form';
import { FIELD_LABELS, ToConfirmBlock } from './to_confirm';
import { useObjectEvidence } from './use_object_evidence';
import { useRunDecisions } from './use_run_decisions';

/** The services list shows this many rows, then "Show all N". */
export const FLYOUT_SERVICE_ROWS = 10;

const TEAM_LABEL = i18n.translate('xpack.nightshift.teamFlyout.type', { defaultMessage: 'Team' });

/**
 * "Services (N)": one list, the ones we know first, then suggestions with small Add and Dismiss
 * buttons, and "Accept all suggested (N)" beside the heading. Each row is one line.
 */
const ServicesSection = ({ team, canManage }: { team: OwnershipTeam; canManage: boolean }) => {
  const { toConnector, resolve } = useConnectedSources();
  const { data: list } = useOwnershipServices();
  const { acceptService, dismissService } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const [showAll, setShowAll] = useState(false);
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
  const known = withState.filter(({ state }) => isKnownState(state));
  const suggested = withState.filter(({ state }) => !isKnownState(state));
  const rows = [...known, ...suggested];
  const shown = showAll ? rows : rows.slice(0, FLYOUT_SERVICE_ROWS);

  const decide = (
    services: Array<(typeof rows)[number]['service']>,
    accept: boolean,
    message: (count: number) => string
  ) =>
    runDecisions(
      services,
      (item) =>
        (accept ? acceptService : dismissService).mutateAsync({ id: item.name, team: team.slug }),
      message
    );

  return (
    <FlyoutSection
      title={i18n.translate('xpack.nightshift.teamFlyout.services', {
        defaultMessage: 'Services',
      })}
      count={rows.length}
      testSubject="nightshiftTeamServicesSection"
      extraAction={
        canManage && suggested.length > 0 ? (
          <EuiLink
            onClick={() =>
              decide(
                suggested.map(({ service }) => service),
                true,
                (count) =>
                  i18n.translate('xpack.nightshift.teamPage.addedAll', {
                    defaultMessage: 'Added {count, plural, one {# service} other {# services}}',
                    values: { count },
                  })
              )
            }
            data-test-subj="nightshiftAcceptAllServices"
          >
            <EuiText size="xs">
              {i18n.translate('xpack.nightshift.teamFlyout.acceptAllSuggested', {
                defaultMessage: 'Accept all suggested ({count})',
                values: { count: suggested.length },
              })}
            </EuiText>
          </EuiLink>
        ) : undefined
      }
    >
      <div data-test-subj="nightshiftTeamServices">
        {rows.length === 0 ? (
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.nightshift.teamPage.noServices', {
              defaultMessage: 'No known services yet',
            })}
          </EuiText>
        ) : null}
        {shown.map(({ service, state, seen }) => {
          const connector = service.source ? toConnector(service.source) : undefined;
          return (
            <ItemRow
              key={service.name}
              testSubject={`nightshiftTeamServiceRow-${service.name}`}
              state={state}
              name={
                <RelatedLink to={{ kind: 'service', id: service.name }} truncate>
                  {service.name}
                </RelatedLink>
              }
              besideName={<FreshnessDot value={team.name} meta={service.meta?.owner} dotOnly />}
              trailing={[
                <StateMark
                  key="state"
                  state={state}
                  label={stateMarkLabel({
                    state,
                    lastSet: latestLastSet(service.meta),
                    sources: connector ? [resolve(connector).name] : undefined,
                  })}
                />,
                canManage && !isKnownState(state) ? (
                  <RowDecisions
                    key="decide"
                    name={service.name}
                    onAdd={() =>
                      decide([service], true, () =>
                        i18n.translate('xpack.nightshift.teamPage.added', {
                          defaultMessage: 'Added {name}',
                          values: { name: service.name },
                        })
                      )
                    }
                    onDismiss={() =>
                      decide([service], false, () =>
                        i18n.translate('xpack.nightshift.teamPage.dismissedService', {
                          defaultMessage: 'Dismissed {name}',
                          values: { name: service.name },
                        })
                      )
                    }
                  />
                ) : null,
              ]}
            />
          );
        })}
        {rows.length > shown.length ? (
          <EuiLink onClick={() => setShowAll(true)} data-test-subj="nightshiftTeamServicesShowAll">
            <EuiText size="xs">
              {i18n.translate('xpack.nightshift.teamFlyout.showAllServices', {
                defaultMessage: 'Show all {count}',
                values: { count: rows.length },
              })}
            </EuiText>
          </EuiLink>
        ) : null}
      </div>
    </FlyoutSection>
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
  const { counts: investigationTeams } = useFetchInvestigationTeams();
  const { data: team, isLoading, isError } = useOwnershipTeam(id);
  const { data: all } = useOwnershipTeams();
  const { acceptTeam, dismissTeam, patchTeam } = useOwnershipApiActions();
  const [isEditing, setIsEditing] = useState(false);
  const tabs = useObjectTabs(level);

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

  const hasValue = (value: unknown) => (Array.isArray(value) ? value.length > 0 : Boolean(value));
  // Only the fields that have a value; an empty one is one click away in Edit.
  const keyFacts: KeyFact[] = team
    ? TEAM_FIELDS.filter((field) => hasValue(team[field])).map((field) => ({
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

  const investigationTotal = investigationTeams.find((entry) => entry.team === id)?.count;
  const evidenceTab = useObjectEvidence(evidence, { team: id }, investigationTotal);
  // Suggested services are under Services with their own buttons; only the other items are here.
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
        evidence={evidenceTab.items}
        evidenceViewAll={evidenceTab.viewAll}
        tabs={tabs}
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
                  defaultMessage: 'Confirm',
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
        details={
          team ? (
            <DetailsSection
              facts={keyFacts}
              emptyText={i18n.translate('xpack.nightshift.teamFlyout.noContact', {
                defaultMessage: 'No contact details yet',
              })}
              onAdd={canManage ? () => setIsEditing(true) : undefined}
              missing={missingForTeam(team)}
              askMessage={askMissingForTeam(
                team.name,
                missingForTeam(team),
                team.aliases,
                sources.filter((source) => source !== 'person')
              )}
              toConfirm={
                toConfirmItems.length > 0 ? (
                  <ToConfirmBlock items={toConfirmItems} canManage={canManage} compact />
                ) : undefined
              }
            />
          ) : undefined
        }
        related={team ? <ServicesSection team={team} canManage={canManage} /> : undefined}
        investigations={
          team ? (
            <InvestigationsSection filter={{ team: team.slug }} total={investigationTotal} />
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
