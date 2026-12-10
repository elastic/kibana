/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonIcon,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import {
  SERVICE_KINDS,
  type ServiceKind,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import {
  useOwnershipApiActions,
  useOwnershipService,
  useOwnershipServices,
  useOwnershipTeams,
  type ServiceWrite,
} from '../../data/ownership/use_ownership_api';
import type { FlyoutFocus } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';
import { recordConfidence } from './confidence';
import { RecordConfidenceIndicator } from './confidence_indicator';
import { FreshnessDot } from './freshness';
import { AboutSection } from './about_section';
import { fieldUpdatedAt } from './last_updated_tip';
import { askHelpUpdate, askSuggestField, askWriteWikiPage } from './ask_missing';
import { DetectionsSection } from './detections_section';
import { InvestigationsSection } from './investigations_section';
import {
  DetailsSection,
  HeaderDecision,
  ObjectFlyout,
  RelatedLink,
  useObjectTabs,
  useOpenSuggestion,
} from './object_flyout';
import { HeaderWikiLink } from './header_badges';
import { useKnowledgeEntryCount } from './knowledge_card';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { FieldRow, savedTitle, type InlineEdit } from './field_row';
import { choiceEditor, tagsEditor, teamEditor } from './inline_editors';
import { RecordCodeView, type EditTab } from './record_edit_tabs';
import { serviceYaml } from './record_yaml';
import { useDecideSuggestion } from './use_decide_suggestion';
import { serviceSuggestions, suggestionsForField, type SuggestionView } from './suggestions';
import {
  latestLastSet,
  recordUpdatedAt,
  serviceSources,
  serviceState,
  teamState,
  type KnownState,
} from './ownership_model';
import { seenInDataLine } from './seen_in_data';
import { SignalBadges } from './signal_badges';
import { SuggestionsTab } from './suggestions_tab';
import { sameAsRowsFor, serviceSameAsRows } from './same_as';
import { buildEvidenceRows } from './evidence_rows';
import { stateTooltip } from './record_line';
import { OwnershipStateBadge, TeamStateBadge } from './state_badge';
import { FIELD_LABELS } from './to_confirm';
import { useObjectEvidence } from './use_object_evidence';

/** Accepting a service whose only pending owner is one team names that team. */
const decisionOf = (service: ServiceRecord) => ({
  id: service.name,
  team: service.owner?.status === 'suggested' ? service.owner.team : undefined,
});

/** The kinds of service, as the kind's editor offers them. */
export const KIND_LABELS: Record<ServiceKind, string> = {
  service: i18n.translate('xpack.nightshift.serviceFlyout.kind.service', {
    defaultMessage: 'Service',
  }),
  job: i18n.translate('xpack.nightshift.serviceFlyout.kind.job', { defaultMessage: 'Job' }),
  database: i18n.translate('xpack.nightshift.serviceFlyout.kind.database', {
    defaultMessage: 'Database',
  }),
  queue: i18n.translate('xpack.nightshift.serviceFlyout.kind.queue', { defaultMessage: 'Queue' }),
  other: i18n.translate('xpack.nightshift.serviceFlyout.kind.other', {
    defaultMessage: 'Other (for example an external dependency)',
  }),
};

const NO_TEAM = i18n.translate('xpack.nightshift.serviceFlyout.pickTeam', {
  defaultMessage: 'Pick a team.',
});

/** The fields a person edits in place; each write is accepted and records who. */
type ServiceField = 'owner' | 'kind' | 'telemetry_names';

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFlyout.type', {
  defaultMessage: 'Service',
});

/**
 * A service, in the one object layout: Details (owner with its state, seen in data, kind), then
 * investigations, knowledge and evidence. The owner is the team, so there is no separate Team row.
 */
export const ServiceFlyout = ({
  id,
  focus,
  onClose,
}: {
  id: string;
  /** From a Review link: scroll to and focus Details, where its suggestions are. */
  focus?: FlyoutFocus;
  onClose: () => void;
}) => {
  const { application, notifications } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const { data: fetched, isLoading, isError } = useOwnershipService(id);
  // What the data shows comes with the list, not with the record.
  const { data: list } = useOwnershipServices();
  const listed = list?.services.find(({ name }) => name === id);
  const seen = listed?.seen_in_data;
  const service = fetched ? { ...fetched, seen_in_data: fetched.seen_in_data ?? seen } : undefined;
  const { services: investigationCounts } = useFetchInvestigationServices();
  const { acceptService, dismissService, patchService } = useOwnershipApiActions();
  const { data: teamList } = useOwnershipTeams();
  // A service with an owner team is covered by that team's one source, not one of its own.
  const ownerTeam = service?.owner
    ? teamList?.teams.find(({ slug }) => slug === service.owner?.team)
    : undefined;
  const ownerTeamSource = ownerTeam
    ? {
        label: ownerTeam.name,
        services: ownerTeam.services
          .filter(({ status }) => status !== 'dismissed')
          .map(({ name }) => ({
            name,
            seen: list?.services.find((candidate) => candidate.name === name)?.seen_in_data,
          })),
      }
    : undefined;
  // "Manage with the API" and "View as code" show in place of the body.
  const [codeTab, setCodeTab] = useState<Exclude<EditTab, 'form'>>();
  const decide = useDecideSuggestion();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const openSuggestion = useOpenSuggestion({ kind: 'service', id });
  const tabs = useObjectTabs(focus ? 'suggestions' : undefined);

  const investigations = investigationCounts.find(
    (entry) => entry.service.trim().toLowerCase() === id.trim().toLowerCase()
  )?.count;
  const wikiCount = useKnowledgeEntryCount({ service: id });
  const state = service ? (serviceState(service) as KnownState) : undefined;
  const sources = service ? serviceSources(service) : [];
  const evidence = service
    ? buildEvidenceRows({
        record: service,
        meta: service.meta,
        suggestions: service.suggestions,
        seen: service.seen_in_data,
        service: service.name,
        investigations,
        // From the service's own route: the list leaves wiki links out, to stay fast.
        wiki: fetched?.wiki_evidence,
        sources,
        aliases: service.aliases,
        linked: service.linked_observations,
        learnedIn: service.learned_in,
      })
    : [];

  const suggestions = service ? serviceSuggestions(service) : [];
  const sameAs = service
    ? sameAsRowsFor(
        serviceSameAsRows(
          list?.services.some(({ name }) => name === service.name)
            ? list.services.map((listedService) =>
                listedService.name === service.name ? service : listedService
              )
            : [service, ...(list?.services ?? [])]
        ),
        service.name
      )
    : [];
  /** Writes one field as a person in the UI, and says so. */
  const save = (record: ServiceRecord, label: string, body: ServiceWrite) =>
    patchService
      .mutateAsync({ id: record.name, body })
      .then(() => notifications.toasts.addSuccess({ title: savedTitle(label) }));
  const knownNames = [
    ...new Set((list?.services ?? []).flatMap((entry) => entry.telemetry_names ?? [])),
  ].sort();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editOf = (record: ServiceRecord, field: ServiceField): InlineEdit<any> =>
    field === 'owner'
      ? {
          ...teamEditor({
            value: record.owner?.team,
            teams: teamList?.teams ?? [],
            label: FIELD_LABELS.owner,
            testSubject: 'nightshiftServiceEditOwner',
          }),
          validate: (team: string) => (team ? undefined : NO_TEAM),
          onSave: (team: string) => save(record, FIELD_LABELS.owner, { team }),
        }
      : field === 'kind'
        ? {
            ...choiceEditor<ServiceKind>({
              value: record.kind,
              choices: SERVICE_KINDS.map((value) => ({ value, label: KIND_LABELS[value] })),
              label: FIELD_LABELS.kind,
              testSubject: 'nightshiftServiceEditKind',
            }),
            onSave: (kind?: ServiceKind) =>
              kind ? save(record, FIELD_LABELS.kind, { kind }) : Promise.resolve(),
          }
        : {
            ...tagsEditor({
              value: record.telemetry_names,
              label: FIELD_LABELS.telemetry_names,
              options: knownNames,
              testSubject: 'nightshiftServiceEditTelemetry',
            }),
            onSave: (names: string[]) =>
              save(record, FIELD_LABELS.telemetry_names, { telemetry_names: names }),
          };
  const rowProps = (field: ServiceField) => ({
    updated: { at: fieldUpdatedAt(service, field) },
    // Owner children already show the current owner (and Confirm when suggested) — do not
    // also render InlineSuggestion for that same team.
    suggestions: suggestionsForField(suggestions, field).filter(
      (view) => field !== 'owner' || view.objectId !== service?.owner?.team
    ),
    onOpenSuggestion: openSuggestion,
    onAcceptSuggestion: canManage ? (view: SuggestionView) => void decide(view, true) : undefined,
    onDismissSuggestion: canManage ? (view: SuggestionView) => void decide(view, false) : undefined,
    agentSuggest: service
      ? {
          onTalk: ask
            ? () => ask(askSuggestField('service', service.name, FIELD_LABELS[field]))
            : undefined,
          onCopy: () =>
            copy(askSuggestField('service', service.name, FIELD_LABELS[field]), 'owners'),
        }
      : undefined,
    edit: canManage && service ? editOf(service, field) : undefined,
  });
  const telemetryNames = service?.telemetry_names ?? [];

  const evidenceTab = useObjectEvidence(evidence, { service: id }, investigations);

  return (
    <ObjectFlyout
      onClose={onClose}
      testSubject="nightshiftServiceFlyout"
      evidence={evidenceTab.items}
      evidenceViewAll={evidenceTab.viewAll}
      tabs={tabs}
      onHelpUpdate={{
        onTalk: ask ? () => ask(askHelpUpdate(id, { kind: 'service' })) : undefined,
        onCopy: () => copy(askHelpUpdate(id, { kind: 'service' }), 'owners'),
      }}
      header={{
        typeLabel: SERVICE_LABEL,
        typeKind: 'service',
        name: id,
        about: service ? { filter: { service: service.name }, name: service.name } : undefined,
        wiki:
          service && wikiCount > 0 ? (
            <HeaderWikiLink
              filter={{ service: service.name }}
              name={service.name}
              count={wikiCount}
            />
          ) : undefined,
        badge:
          service && state ? (
            <OwnershipStateBadge
              state={state}
              lastSet={latestLastSet(service.meta)}
              seenAt={service.seen_in_data?.last_seen}
              signals={service.seen_in_data?.signals}
              tooltip={stateTooltip(service, state)}
            />
          ) : undefined,
        confidence: service ? (
          <RecordConfidenceIndicator
            confidence={recordConfidence(service)}
            testSubject="nightshiftServiceFlyoutConfidence"
            variant="badge"
          />
        ) : undefined,
        confirm:
          canManage && service && (state === 'suggested' || state === 'known') ? (
            <HeaderDecision
              noun="service"
              onConfirm={() =>
                acceptService.mutate(decisionOf(service), {
                  onSuccess: () =>
                    notifications.toasts.addSuccess({
                      title: i18n.translate('xpack.nightshift.serviceFlyout.confirmed', {
                        defaultMessage: 'Confirmed {name}',
                        values: { name: service.name },
                      }),
                    }),
                })
              }
              onDismiss={() =>
                // A known service is rejected as a whole, not by one suggested owner link.
                dismissService.mutate(
                  state === 'known' ? { id: service.name } : decisionOf(service)
                )
              }
              confirmTestSubject="nightshiftServiceFlyoutConfirm"
              dismissTestSubject="nightshiftServiceFlyoutDismiss"
            />
          ) : undefined,
        onEdit: canManage && service ? setCodeTab : undefined,
        updatedAt: service ? recordUpdatedAt(service) : undefined,
        sources,
        api: { entity: 'service', id },
      }}
      replaceBody={
        isLoading ? (
          <EuiLoadingSpinner size="l" />
        ) : isError || !service ? (
          <EuiCallOut
            announceOnMount
            color="warning"
            iconType="warning"
            title={i18n.translate('xpack.nightshift.serviceFlyout.notFound', {
              defaultMessage: 'Nightshift has no record of {id}',
              values: { id },
            })}
            data-test-subj="nightshiftServiceFlyoutNotFound"
          />
        ) : codeTab ? (
          <RecordCodeView
            initialTab={codeTab}
            target={{ entity: 'service', id: service.name }}
            yaml={serviceYaml(service)}
            testSubject="nightshiftServiceEdit"
            onDone={() => setCodeTab(undefined)}
          />
        ) : undefined
      }
      suggestionsTab={
        service
          ? {
              count: suggestions.length + sameAs.length,
              content: (
                <SuggestionsTab
                  target={{ kind: 'service', id }}
                  suggestions={suggestions}
                  sameAs={sameAs}
                  canManage={canManage}
                />
              ),
            }
          : undefined
      }
      about={
        service ? (
          <AboutSection
            about={service.about}
            name={service.name}
            kind="service"
            filter={{ service: service.name }}
            helpMessage={askWriteWikiPage(service.name, 'service')}
          />
        ) : undefined
      }
      details={
        service ? (
          <div data-test-subj="nightshiftToConfirmFocus">
            <DetailsSection>
              <FieldRow field="owner" label={FIELD_LABELS.owner} {...rowProps('owner')}>
                {service.owner ? (
                  <div data-test-subj="nightshiftServiceOwner">
                    {(() => {
                      const owner = service.owner;
                      const team = teamList?.teams.find((item) => item.slug === owner.team);
                      const recordState = team ? teamState(team) : undefined;
                      return (
                        <EuiFlexGroup
                          gutterSize="s"
                          alignItems="center"
                          responsive={false}
                          wrap={false}
                        >
                          <EuiFlexItem
                            grow={false}
                            css={{ minInlineSize: 0, maxInlineSize: '100%' }}
                          >
                            {/* Team record state lives in the badge; the link status is separate. */}
                            <TeamStateBadge
                              state={recordState}
                              testSubject="nightshiftServiceOwnerState"
                            >
                              <RelatedLink to={{ kind: 'team', id: owner.team }} truncate>
                                {owner.name}
                              </RelatedLink>
                            </TeamStateBadge>
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <FreshnessDot
                              value={owner.name}
                              meta={service.meta?.owner}
                              testSubject="nightshiftServiceOwnerDot"
                              dotOnly
                              onlyWhenStale
                            />
                          </EuiFlexItem>
                          {owner.status === 'suggested' ? (
                            <>
                              <EuiFlexItem grow={false}>
                                <EuiToolTip
                                  content={i18n.translate(
                                    'xpack.nightshift.serviceFlyout.ownerSuggestion',
                                    { defaultMessage: 'Show why Nightshift suggests this team' }
                                  )}
                                  disableScreenReaderOutput
                                >
                                  <EuiButtonIcon
                                    size="xs"
                                    display="empty"
                                    color="text"
                                    iconType="inspect"
                                    aria-label={i18n.translate(
                                      'xpack.nightshift.serviceFlyout.ownerSuggestionAria',
                                      { defaultMessage: 'Show why this team is suggested' }
                                    )}
                                    onClick={() => openSuggestion({ key: `owner:${owner.team}` })}
                                    data-test-subj="nightshiftServiceOwnerLink"
                                  />
                                </EuiToolTip>
                              </EuiFlexItem>
                              {canManage ? (
                                <EuiFlexItem grow={false}>
                                  <EuiToolTip
                                    content={i18n.translate(
                                      'xpack.nightshift.serviceFlyout.confirmOwner',
                                      { defaultMessage: 'Confirm owner' }
                                    )}
                                    disableScreenReaderOutput
                                  >
                                    <EuiButtonIcon
                                      size="xs"
                                      display="empty"
                                      color="success"
                                      iconType="check"
                                      aria-label={i18n.translate(
                                        'xpack.nightshift.serviceFlyout.confirmOwnerAria',
                                        { defaultMessage: 'Confirm owner' }
                                      )}
                                      onClick={() =>
                                        acceptService.mutate({
                                          id: service.name,
                                          team: owner.team,
                                        })
                                      }
                                      data-test-subj="nightshiftServiceOwnerConfirm"
                                    />
                                  </EuiToolTip>
                                </EuiFlexItem>
                              ) : null}
                            </>
                          ) : (
                            <EuiFlexItem grow={false}>
                              <EuiText size="xs">
                                <EuiLink
                                  onClick={() => tabs.setTab('evidence')}
                                  data-test-subj="nightshiftServiceOwnerLink"
                                >
                                  {i18n.translate('xpack.nightshift.serviceFlyout.ownerConfirmed', {
                                    defaultMessage: 'owner confirmed',
                                  })}
                                </EuiLink>
                              </EuiText>
                            </EuiFlexItem>
                          )}
                        </EuiFlexGroup>
                      );
                    })()}
                  </div>
                ) : undefined}
              </FieldRow>
              <FieldRow field="kind" label={FIELD_LABELS.kind} {...rowProps('kind')}>
                {service.kind ? (
                  <EuiText size="s" data-test-subj="nightshiftServiceKind">
                    {service.kind}
                  </EuiText>
                ) : undefined}
              </FieldRow>
              <FieldRow
                field="telemetry_names"
                label={FIELD_LABELS.telemetry_names}
                {...rowProps('telemetry_names')}
              >
                {telemetryNames.length > 0 ? (
                  <EuiText size="s" data-test-subj="nightshiftServiceTelemetryNames">
                    {telemetryNames.join(', ')}
                  </EuiText>
                ) : undefined}
              </FieldRow>
              <FieldRow
                field="seenInData"
                label={i18n.translate('xpack.nightshift.serviceFlyout.seenInData', {
                  defaultMessage: 'Seen in data',
                })}
              >
                <EuiText size="s" data-test-subj="nightshiftServiceSeenInData">
                  {seenInDataLine(service.seen_in_data)}
                </EuiText>
                {service.seen_in_data?.signals?.length ? (
                  <SignalBadges
                    types={service.seen_in_data.signals.map(({ type }) => type)}
                    signals={service.seen_in_data.signals}
                    testSubject="nightshiftServiceSignals"
                  />
                ) : null}
              </FieldRow>
            </DetailsSection>
          </div>
        ) : undefined
      }
      investigations={
        service ? (
          <>
            <InvestigationsSection filter={{ service: service.name }} total={investigations} />
            <DetectionsSection
              scope="service"
              services={[{ name: service.name, seen: service.seen_in_data }]}
              teamSource={ownerTeamSource}
            />
          </>
        ) : undefined
      }
    />
  );
};
