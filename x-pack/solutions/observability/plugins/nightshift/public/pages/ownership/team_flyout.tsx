/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiButtonIcon,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { wikiFilterPath, type FlyoutFocus } from '../../common/ownership_urls';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import {
  useOwnershipApiActions,
  useOwnershipServices,
  useOwnershipTeam,
  useOwnershipTeams,
  type TeamWrite,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { recordConfidence } from './confidence';
import { RecordConfidenceIndicator } from './confidence_indicator';
import { buildEvidenceRows, type EvidenceRow } from './evidence_rows';
import { AboutSection } from './about_section';
import { fieldUpdatedAt } from './last_updated_tip';
import { askHelpUpdate, askOnboardTeam, askSuggestField, askWriteWikiPage } from './ask_missing';
import { shrinkable } from './flyout_section';
import { SeenInLogos } from './seen_in_sources';
import { TELEMETRY_LABEL, TelemetryChips } from './telemetry_cell';
import { FieldValue } from './freshness';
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
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { AliasBadges } from './alias_badges';
import { FieldRow, savedTitle } from './field_row';
import { useDecideSuggestion } from './use_decide_suggestion';
import { SuggestionsTab } from './suggestions_tab';
import { TeamAutomationsSection } from './team_automations_section';
import { sameAsRowsFor, teamSameAsRows } from './same_as';
import { suggestionsForField, teamSuggestions, type SuggestionView } from './suggestions';
import {
  buildServiceRows,
  isKnownState,
  latestLastSet,
  recordUpdatedAt,
  serviceState,
  teamSources,
  teamState,
  type KnownState,
  type ServiceRow,
} from './ownership_model';
import { stateTooltip } from './record_line';
import { OwnershipStateBadge, StateMark, stateMarkLabel } from './state_badge';
import { RecordCodeView, type EditTab } from './record_edit_tabs';
import { teamYaml } from './record_yaml';
import { fieldError, FORM_LABELS, PLACEHOLDERS, type FormField } from './team_form';
import { tagsEditor, teamEditor, textEditor } from './inline_editors';
import { FIELD_LABELS } from './to_confirm';
import { useObjectEvidence } from './use_object_evidence';

const confirmedTitle = (name: string) =>
  i18n.translate('xpack.nightshift.teamFlyout.confirmed', {
    defaultMessage: 'Confirmed {name}',
    values: { name },
  });

const HELP_POPULATE = i18n.translate('xpack.nightshift.teamFlyout.helpPopulate', {
  defaultMessage: 'Help me populate details',
});

const TEAM_LABEL = i18n.translate('xpack.nightshift.teamFlyout.type', { defaultMessage: 'Team' });

/** One line of the Services tab: a service of the team that is confirmed or known. */
interface ServiceTabRow {
  key: string;
  name: string;
  state: KnownState;
  /** An owner move suggested for the service. */
  move?: SuggestionView;
  model?: ServiceRow;
}

/**
 * The team's services that are confirmed or known (suggested ones are on the Suggestions tab):
 * one table, each row one line: the state mark, the name (it opens the service in this flyout),
 * the owner state, where it was seen and its telemetry.
 */
/**
 * A nudge at the top of the Services tab when sources suggested services for the team: how many,
 * and Review, which opens them in the Suggestions tab.
 */
export const SuggestedServicesNudge = ({
  count,
  hasKnown,
  onReview,
}: {
  count: number;
  /** Without known services it also says there are none yet. */
  hasKnown: boolean;
  onReview: () => void;
}) =>
  count > 0 ? (
    <>
      <EuiCallOut
        announceOnMount
        size="s"
        color="primary"
        iconType="sparkles"
        data-test-subj="nightshiftTeamSuggestedServicesNudge"
        // Title only: one line, the count and Review together.
        title={
          <>
            {hasKnown
              ? i18n.translate('xpack.nightshift.teamFlyout.suggestedServices', {
                  defaultMessage:
                    '{count, plural, one {# suggested service} other {# suggested services}}',
                  values: { count },
                })
              : i18n.translate('xpack.nightshift.teamFlyout.noKnownSuggestedServices', {
                  defaultMessage:
                    'No known services yet. {count, plural, one {# suggested service} other {# suggested services}} to review.',
                  values: { count },
                })}{' '}
            <EuiLink onClick={onReview} data-test-subj="nightshiftTeamReviewSuggestedServices">
              {i18n.translate('xpack.nightshift.teamFlyout.reviewSuggestedServices', {
                defaultMessage: 'Review',
              })}
            </EuiLink>
          </>
        }
      />
      <EuiSpacer size="m" />
    </>
  ) : null;

const ServicesTab = ({
  team,
  rows,
  suggestedCount,
  onReviewSuggested,
}: {
  team: OwnershipTeam;
  rows: ServiceTabRow[];
  /** Services sources suggested for the team, waiting in the Suggestions tab. */
  suggestedCount: number;
  onReviewSuggested: () => void;
}) => {
  const { resolve } = useConnectedSources();
  const openSuggestion = useOpenSuggestion({ kind: 'team', id: team.slug });
  const recordOf = (name: string) => team.services.find((service) => service.name === name);

  const columns: Array<EuiBasicTableColumn<ServiceTabRow>> = [
    {
      field: 'state',
      name: '',
      width: '28px',
      render: (_state: unknown, row) => {
        const connector = recordOf(row.name)?.source;
        return (
          <StateMark
            state={row.state}
            label={stateMarkLabel({
              state: row.state,
              lastSet: row.model ? latestLastSet(row.model.service.meta) : undefined,
              sources: connector ? [resolve(connector).name] : undefined,
            })}
          />
        );
      },
    },
    {
      field: 'name',
      name: i18n.translate('xpack.nightshift.teamFlyout.servicesTab.service', {
        defaultMessage: 'Service',
      }),
      truncateText: true,
      render: (_name: unknown, row) => (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
          <EuiFlexItem grow={false} css={shrinkable}>
            <RelatedLink to={{ kind: 'service', id: row.name }} truncate>
              {row.name}
            </RelatedLink>
          </EuiFlexItem>
          {row.move ? (
            <EuiFlexItem grow={false}>
              <EuiText size="xs">
                <EuiLink
                  onClick={() => openSuggestion(row.move!)}
                  data-test-subj={`nightshiftServiceMove-${row.name}`}
                >
                  {i18n.translate('xpack.nightshift.teamFlyout.moveSuggested', {
                    defaultMessage: 'Move suggested',
                  })}
                </EuiLink>
              </EuiText>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ),
    },
    {
      field: 'model',
      name: i18n.translate('xpack.nightshift.teamFlyout.servicesTab.seenIn', {
        defaultMessage: 'Seen in',
      }),
      width: '100px',
      render: (_model: unknown, row) =>
        row.model ? (
          <SeenInLogos
            seenIn={row.model.seenIn}
            resolve={resolve}
            testSubject={`nightshiftTeamServiceSeenIn-${row.name}`}
          />
        ) : (
          <span>—</span>
        ),
    },
    {
      field: 'model',
      name: TELEMETRY_LABEL,
      width: '150px',
      render: (_model: unknown, row) =>
        row.model ? (
          <TelemetryChips
            telemetry={row.model.telemetry}
            signals={row.model.signals}
            testSubject={`nightshiftTeamServiceTelemetry-${row.name}`}
          />
        ) : (
          <span>—</span>
        ),
    },
  ];

  return (
    <div data-test-subj="nightshiftTeamServices">
      <SuggestedServicesNudge
        count={suggestedCount}
        hasKnown={rows.length > 0}
        onReview={onReviewSuggested}
      />
      {rows.length === 0 && suggestedCount > 0 ? null : rows.length === 0 ? (
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.nightshift.teamPage.noServices', {
            defaultMessage: 'No known services yet',
          })}
        </EuiText>
      ) : (
        <EuiBasicTable<ServiceTabRow>
          tableLayout="auto"
          compressed
          items={rows}
          columns={columns}
          tableCaption={i18n.translate('xpack.nightshift.teamFlyout.servicesTab.caption', {
            defaultMessage: 'Services',
          })}
          rowProps={(row) => ({
            'data-test-subj': `nightshiftTeamServiceRow-${row.name}`,
            'data-state': row.state,
          })}
        />
      )}
    </div>
  );
};

/** A team, in the one object layout: contact as key facts, its services, knowledge, evidence. */
export const TeamFlyout = ({
  id,
  focus,
  onClose,
}: {
  id: string;
  /** From a Review link: opens on the Suggestions tab. */
  focus?: FlyoutFocus;
  onClose: () => void;
}) => {
  const { application, notifications } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const { counts: investigationTeams } = useFetchInvestigationTeams();
  const { data: team, isLoading, isError } = useOwnershipTeam(id);
  const { data: all } = useOwnershipTeams();
  const { acceptTeam, dismissTeam, patchTeam } = useOwnershipApiActions();
  // "Manage with the API" and "View as code" show in place of the body.
  const [codeTab, setCodeTab] = useState<Exclude<EditTab, 'form'>>();
  const decide = useDecideSuggestion();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const openSuggestion = useOpenSuggestion({ kind: 'team', id });
  const tabs = useObjectTabs(focus ? 'suggestions' : undefined);
  // The Suggestions group the Services tab's Review scrolls to.
  const [suggestionsFocus, setSuggestionsFocus] = useState<string>();
  const { data: listedServices } = useOwnershipServices();
  const { toConnector } = useConnectedSources();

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
        linked: team.linked_observations,
        learnedIn: team.learned_in,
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
  const wikiCount = useKnowledgeEntryCount({ team: team?.slug ?? id });
  const fallbackName = (slug: string) =>
    all?.teams.find((other) => other.slug === slug || other.name === slug)?.name ?? slug;

  const investigationTotal = investigationTeams.find((entry) => entry.team === id)?.count;
  const evidenceTab = useObjectEvidence(evidence, { team: id }, investigationTotal);
  const suggestions = team ? teamSuggestions(team, all?.teams ?? []) : [];
  const sameAs = team ? sameAsRowsFor(teamSameAsRows(all?.teams ?? [team]), team.slug) : [];
  const serviceRows: ServiceTabRow[] = (team?.services ?? [])
    .filter(({ status }) => status !== 'dismissed')
    .map((service) => {
      const model = listedServices?.services.find(({ name }) => name === service.name);
      return {
        key: service.name,
        name: service.name,
        state: serviceState({
          status: service.status,
          seen_in_data: model?.seen_in_data,
        }) as KnownState,
        move: suggestions.find(
          (view) =>
            view.objectId === service.name && view.field === 'owner' && view.entity === 'service'
        ),
        model: model ? buildServiceRows([model], toConnector)[0] : undefined,
      };
    })
    .filter(({ state }) => isKnownState(state));
  /** Writes one field as a person in the UI, and says so. */
  const save = (field: FormField, body: TeamWrite) =>
    team
      ? patchTeam
          .mutateAsync({ id: team.slug, body })
          .then(() => notifications.toasts.addSuccess({ title: savedTitle(FORM_LABELS[field]) }))
      : Promise.resolve();
  const editors = team
    ? {
        slack_channel: textEditor({
          value: team.slack_channel,
          label: FIELD_LABELS.slack_channel,
          placeholder: PLACEHOLDERS.slack_channel,
          validate: (value) => fieldError('slack_channel', value),
          testSubject: 'nightshiftTeamEdit-slack_channel',
        }),
        email: textEditor({
          value: team.email,
          label: FIELD_LABELS.email,
          placeholder: PLACEHOLDERS.email,
          validate: (value) => fieldError('email', value),
          testSubject: 'nightshiftTeamEdit-email',
        }),
        pagerduty: textEditor({
          value: team.pagerduty,
          label: FIELD_LABELS.pagerduty,
          placeholder: PLACEHOLDERS.pagerduty,
          validate: (value) => fieldError('pagerduty', value),
          testSubject: 'nightshiftTeamEdit-pagerduty',
        }),
        fallback_team: teamEditor({
          value: team.fallback_team,
          teams: all?.teams ?? [],
          exclude: team.slug,
          label: FIELD_LABELS.fallback_team,
          testSubject: 'nightshiftTeamEdit-fallback_team',
        }),
        aliases: tagsEditor({
          value: team.aliases,
          label: FIELD_LABELS.aliases,
          placeholder: PLACEHOLDERS.aliases,
          testSubject: 'nightshiftTeamEdit-aliases',
        }),
      }
    : undefined;
  const rowProps = (field: Exclude<FormField, 'name'>) => ({
    updated: { at: fieldUpdatedAt(team, field) },
    suggestions: suggestionsForField(suggestions, field),
    onOpenSuggestion: openSuggestion,
    onAcceptSuggestion: canManage ? (view: SuggestionView) => void decide(view, true) : undefined,
    onDismissSuggestion: canManage ? (view: SuggestionView) => void decide(view, false) : undefined,
    agentSuggest: team
      ? {
          onTalk: ask
            ? () => ask(askSuggestField('team', team.name, FIELD_LABELS[field]))
            : undefined,
          onCopy: () => copy(askSuggestField('team', team.name, FIELD_LABELS[field]), 'owners'),
        }
      : undefined,
    edit:
      canManage && editors
        ? field === 'aliases'
          ? { ...editors.aliases, onSave: (aliases: string[]) => save(field, { aliases }) }
          : {
              ...editors[field],
              onSave: (value: string) => save(field, { [field]: value.trim() }),
            }
        : undefined,
  });
  const contact = (field: 'slack_channel' | 'email' | 'pagerduty' | 'fallback_team') => {
    const raw = team?.[field];
    return raw ? (
      <FieldValue
        value={field === 'fallback_team' ? fallbackName(raw) : raw}
        meta={team?.meta?.[field]}
        testSubject={`nightshiftTeamField-${field}`}
      />
    ) : undefined;
  };

  return (
    <>
      <ObjectFlyout
        onClose={onClose}
        testSubject="nightshiftTeamFlyout"
        evidence={evidenceTab.items}
        evidenceViewAll={evidenceTab.viewAll}
        tabs={tabs}
        onOnboard={
          team
            ? {
                onTalk: ask
                  ? () => {
                      // The wiki graph narrowed to the team, and the agent started on onboarding it.
                      void application.navigateToApp(NIGHTSHIFT_APP_ID, {
                        path: wikiFilterPath({ team: team.slug }, undefined, 'service', {
                          graph: true,
                          open: true,
                        }),
                      });
                      ask(askOnboardTeam(team.name));
                    }
                  : undefined,
                onCopy: () => copy(askOnboardTeam(team.name), 'owners'),
              }
            : undefined
        }
        header={{
          typeLabel: TEAM_LABEL,
          typeKind: 'team',
          name: team?.name ?? id,
          about: team ? { filter: { team: team.slug }, name: team.name } : undefined,
          wiki:
            team && wikiCount > 0 ? (
              <HeaderWikiLink filter={{ team: team.slug }} name={team.name} count={wikiCount} />
            ) : undefined,
          badge:
            team && state ? (
              <OwnershipStateBadge
                state={state}
                lastSet={latestLastSet(team.meta)}
                tooltip={stateTooltip(team, state)}
              />
            ) : undefined,
          confidence: team ? (
            <RecordConfidenceIndicator
              confidence={recordConfidence(team)}
              testSubject="nightshiftTeamFlyoutConfidence"
              variant="badge"
            />
          ) : undefined,
          confirm:
            canManage && team && isSuggested ? (
              <HeaderDecision
                noun="team"
                onConfirm={() =>
                  acceptTeam.mutate(
                    { id: team.slug },
                    {
                      onSuccess: () =>
                        notifications.toasts.addSuccess({ title: confirmedTitle(team.name) }),
                    }
                  )
                }
                onDismiss={() => dismissTeam.mutate({ id: team.slug })}
                confirmTestSubject="nightshiftTeamConfirm"
                dismissTestSubject="nightshiftTeamFlyoutDismiss"
              />
            ) : undefined,
          onEdit: canManage && team ? setCodeTab : undefined,
          onRename: canManage && team ? (name: string) => save('name', { name }) : undefined,
          updatedAt: team ? recordUpdatedAt(team) : undefined,
          sources,
          api: { entity: 'team', id },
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
          ) : codeTab ? (
            <RecordCodeView
              initialTab={codeTab}
              target={{ entity: 'team', id: team.slug }}
              yaml={teamYaml(team)}
              testSubject="nightshiftTeamEdit"
              onDone={() => setCodeTab(undefined)}
            />
          ) : undefined
        }
        about={
          team ? (
            <AboutSection
              about={team.about}
              name={team.name}
              kind="team"
              filter={{ team: team.slug }}
              helpMessage={askWriteWikiPage(team.name, 'team')}
            />
          ) : undefined
        }
        details={
          team ? (
            <div data-test-subj="nightshiftToConfirmFocus">
              <DetailsSection
                extraAction={
                  <AgentActionMenu
                    onTalk={
                      ask
                        ? () => ask(askHelpUpdate(team.name, { kind: 'team', slug: team.slug }))
                        : undefined
                    }
                    onCopy={() =>
                      copy(askHelpUpdate(team.name, { kind: 'team', slug: team.slug }), 'owners')
                    }
                    button={(toggle) => (
                      <EuiToolTip content={HELP_POPULATE} disableScreenReaderOutput>
                        <EuiButtonIcon
                          iconType="sparkles"
                          size="xs"
                          color="text"
                          aria-label={HELP_POPULATE}
                          onClick={toggle}
                          data-test-subj="nightshiftObjectHelpUpdate"
                        />
                      </EuiToolTip>
                    )}
                  />
                }
              >
                {(['slack_channel', 'email', 'pagerduty', 'fallback_team'] as const).map(
                  (field) => (
                    <FieldRow
                      key={field}
                      field={field}
                      label={FIELD_LABELS[field]}
                      {...rowProps(field)}
                    >
                      {contact(field)}
                    </FieldRow>
                  )
                )}
                <FieldRow field="aliases" label={FIELD_LABELS.aliases} {...rowProps('aliases')}>
                  {team.aliases.length > 0 ? (
                    <div data-test-subj="nightshiftTeamField-aliases">
                      <AliasBadges aliases={team.aliases} />
                    </div>
                  ) : undefined}
                </FieldRow>
              </DetailsSection>
            </div>
          ) : undefined
        }
        servicesTab={
          team
            ? {
                count: serviceRows.length,
                content: (
                  <ServicesTab
                    team={team}
                    rows={serviceRows}
                    suggestedCount={suggestions.filter(({ field }) => field === 'services').length}
                    onReviewSuggested={() => {
                      setSuggestionsFocus('services');
                      tabs.setTab('suggestions');
                    }}
                  />
                ),
              }
            : undefined
        }
        suggestionsTab={
          team
            ? {
                count: suggestions.length + sameAs.length,
                content: (
                  <SuggestionsTab
                    target={{ kind: 'team', id: team.slug }}
                    suggestions={suggestions}
                    sameAs={sameAs}
                    canManage={canManage}
                    focusGroup={suggestionsFocus}
                  />
                ),
              }
            : undefined
        }
        related={team ? <TeamAutomationsSection team={team} canManage={canManage} /> : undefined}
        investigations={
          team ? (
            <>
              <InvestigationsSection filter={{ team: team.slug }} total={investigationTotal} />
              <DetectionsSection
                scope="team"
                label={team.name}
                services={team.services
                  .filter(({ status }) => status !== 'dismissed')
                  .map(({ name }) => ({
                    name,
                    seen: listedServices?.services.find((entry) => entry.name === name)
                      ?.seen_in_data,
                  }))}
              />
            </>
          ) : undefined
        }
      />
    </>
  );
};
