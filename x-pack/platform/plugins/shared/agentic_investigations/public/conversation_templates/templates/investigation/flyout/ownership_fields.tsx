/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCallOut,
  EuiContextMenuItem,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPopover,
  EuiPopoverTitle,
  EuiSelectable,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { Conversation } from '@kbn/agent-builder-common';
import type {
  HeaderBlockDescriptor,
  HeaderBlocksRenderProps,
} from '@kbn/agentic-investigations-common';
import type { InvestigationSuggestedTeam, InvestigationTeamRole } from '../../../../../common';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import {
  getTeamProvider,
  refreshServices,
  useServiceList,
  useTeamList,
  type ServiceSummary,
  type TeamSummary,
} from '../../../../investigations/team_provider';
import {
  affectedPatch,
  handoverPatch,
  responsiblePatch,
  servicesPatch,
  type OwnershipView,
  type RawMetadata,
} from './ownership_view';
import { affectedWhy, WhoIsInvolved } from './responsible_blocks';
import { OwnershipOptionActions } from './ownership_option_actions';
import { useOpenOwnershipObject } from './use_open_ownership_object';
import { SuggestedTeamEvidence } from './suggested_team_evidence';
import { useOwnership, useOwnershipChange } from './use_ownership';

export const RESPONSIBLE_TITLE = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.responsible',
  { defaultMessage: 'Responsible team' }
);
export const AFFECTED_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.affected', {
  defaultMessage: 'Affected teams',
});

/** A team icon before the value, so it reads as a team and not a person or a service. */
const WithTeamIcon: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type="users" size="m" aria-hidden="true" color="subdued" />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>{children}</EuiFlexItem>
  </EuiFlexGroup>
);
export const CAUSAL_SERVICE_TITLE = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.causalService',
  { defaultMessage: 'Causal service' }
);
export const IMPACTED_SERVICES_TITLE = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.impactedServices',
  { defaultMessage: 'Impacted services' }
);
const RESPONSIBLE_HELP = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.responsibleHelp',
  {
    defaultMessage: 'The team that takes action to remediate this investigation.',
  }
);
const AFFECTED_HELP = i18n.translate('xpack.agenticInvestigations.flyout.header.affectedHelp', {
  defaultMessage: 'Teams whose services are impacted. They are informed but do not need to act.',
});
const CAUSAL_SERVICE_HELP = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.causalServiceHelp',
  { defaultMessage: 'The service causing the problem, which needs the fix.' }
);
const IMPACTED_SERVICES_HELP = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.impactedServicesHelp',
  { defaultMessage: 'Services affected by the problem.' }
);
const NONE = i18n.translate('xpack.agenticInvestigations.ownership.none', {
  defaultMessage: 'None',
});

/** Badges wrap inside their cell and never widen it. */
const valueCss = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-inline-size: 0;
  max-inline-size: 100%;
`;
const badgeCss = css`
  max-inline-size: 140px;
  margin-inline-start: 0 !important;
`;
const menuCss = css`
  inline-size: 280px;
`;

interface FieldProps {
  conversationId: string;
  /** The conversation's metadata, shown until the polled investigation is read. */
  conversationMetadata?: RawMetadata;
  refetchConversation?: () => Promise<void>;
}

const now = () => new Date().toISOString();

const nameFrom = (teams: TeamSummary[], slug: string, fallback = slug) =>
  teams.find((team) => team.slug === slug)?.name ?? fallback;

/** A team picker in Active and Discovered sections, a state icon on each row, the current team checked. */
const TeamList = ({
  teams,
  isLoading,
  checked,
  marked = [],
  multi = false,
  onToggle,
  testSubj,
}: {
  teams: TeamSummary[];
  isLoading: boolean;
  checked: string[];
  /** Teams to mark, such as the suggested owners of the alerted-on service. */
  marked?: Array<{ team: string; label: string }>;
  multi?: boolean;
  onToggle: (slug: string, isOn: boolean) => void;
  testSubj: string;
}) => {
  // Teams confirmed from this list show as confirmed at once, before the list is read again.
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const statusOf = (team: TeamSummary) =>
    confirmed.includes(team.slug) ? 'accepted' : (team.status ?? 'accepted');
  const toOption = (team: TeamSummary): EuiSelectableOption => {
    const status = statusOf(team);
    const state = status === 'suggested' ? 'suggested' : 'confirmed';
    const icon = SERVICE_STATE_ICON[state];
    const mark = marked.find(({ team: slug }) => slug === team.slug);
    return {
      key: team.slug,
      label: team.name,
      checked: checked.includes(team.slug) ? 'on' : undefined,
      prepend: (
        <EuiIcon
          type={icon.type}
          color={icon.color}
          size="s"
          title={SERVICE_STATE_LABEL[state]}
          data-test-subj={`${testSubj}-state-${team.slug}`}
        />
      ),
      append: (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
          {mark ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">{mark.label}</EuiBadge>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            <OwnershipOptionActions
              target={{ kind: 'team', id: team.slug }}
              name={team.name}
              suggested={status === 'suggested'}
              onConfirmed={(id) => setConfirmed((current) => [...current, id])}
              testSubj={testSubj}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
      'data-test-subj': `${testSubj}-option-${team.slug}`,
    };
  };
  const section = (status: 'accepted' | 'suggested', title: string): EuiSelectableOption[] => {
    const inSection = teams.filter((team) => statusOf(team) === status);
    return inSection.length > 0
      ? [{ label: title, isGroupLabel: true }, ...inSection.map(toOption)]
      : [];
  };
  const options = [
    ...section(
      'accepted',
      i18n.translate('xpack.agenticInvestigations.routing.picker.active', {
        defaultMessage: 'Active',
      })
    ),
    ...section(
      'suggested',
      i18n.translate('xpack.agenticInvestigations.routing.picker.suggested', {
        defaultMessage: 'Discovered',
      })
    ),
  ];
  return (
    <EuiSelectable
      searchable
      singleSelection={!multi}
      isLoading={isLoading}
      options={options}
      searchProps={{ compressed: true, 'data-test-subj': `${testSubj}-search` }}
      onChange={(next, _event, changed) => {
        if (changed?.key) {
          onToggle(changed.key, changed.checked === 'on');
        }
      }}
      listProps={{ bordered: false }}
      data-test-subj={testSubj}
    >
      {(list, search) => (
        <>
          <div
            css={css`
              padding: 8px;
            `}
          >
            {search}
          </div>
          {list}
        </>
      )}
    </EuiSelectable>
  );
};

/** Why the responsible team has it, or why nobody does, in plain words. */
export const responsibleWhy = (view: OwnershipView, names: (slug: string) => string): string => {
  const { state, service, responsible, suggested } = view;
  const [role] = responsible.filter(({ reason }) => reason !== 'fallback');
  if (role) {
    const about = role.service ?? service;
    const base =
      role.reason === 'alerted_on' && about
        ? i18n.translate('xpack.agenticInvestigations.ownership.why.alertedOn', {
            defaultMessage: 'Owns {service}, where the alert fired.',
            values: { service: about },
          })
        : role.reason === 'likely_cause' && about
          ? i18n.translate('xpack.agenticInvestigations.ownership.why.cause', {
              defaultMessage: 'Owns {service}, where the cause looks to be.',
              values: { service: about },
            })
          : role.set_by_user
            ? i18n.translate('xpack.agenticInvestigations.ownership.why.chosenBy', {
                defaultMessage: 'Chosen by {user}.',
                values: { user: role.set_by_user },
              })
            : i18n.translate('xpack.agenticInvestigations.ownership.why.chosen', {
                defaultMessage: 'Chosen by a person.',
              });
    return role.reason !== 'person' && role.set_by === 'person' && role.set_by_user
      ? `${base} ${i18n.translate('xpack.agenticInvestigations.ownership.why.confirmedBy', {
          defaultMessage: 'Confirmed by {user}.',
          values: { user: role.set_by_user },
        })}`
      : base;
  }
  if (state === 'fallback') {
    return service
      ? i18n.translate('xpack.agenticInvestigations.ownership.why.fallback', {
          defaultMessage: 'Fallback team: {service} has no confirmed owner.',
          values: { service },
        })
      : i18n.translate('xpack.agenticInvestigations.ownership.why.fallbackNoService', {
          defaultMessage: 'Fallback team: nobody else has it.',
        });
  }
  if (state === 'owner_not_confirmed' && suggested[0]) {
    return i18n.translate('xpack.agenticInvestigations.ownership.why.notConfirmed', {
      defaultMessage: '{team} may own {service}. Nobody has confirmed it yet.',
      values: { team: names(suggested[0].team), service },
    });
  }
  if (state === 'several_suggested') {
    return i18n.translate('xpack.agenticInvestigations.ownership.why.several', {
      defaultMessage: '{count} teams may own {service}. Confirm one to make it responsible.',
      values: { count: suggested.length, service },
    });
  }
  if (state === 'not_recorded' && service) {
    return i18n.translate('xpack.agenticInvestigations.ownership.why.notRecorded', {
      defaultMessage: "{service} isn't a known service yet, so nobody owns it.",
      values: { service },
    });
  }
  return service
    ? i18n.translate('xpack.agenticInvestigations.ownership.why.noOwner', {
        defaultMessage: '{service} has no owner yet.',
        values: { service },
      })
    : i18n.translate('xpack.agenticInvestigations.ownership.why.noTeam', {
        defaultMessage: 'No team has been chosen yet.',
      });
};

const SHOW_EVIDENCE = i18n.translate('xpack.agenticInvestigations.ownership.showEvidence', {
  defaultMessage: 'Why is this team suggested?',
});
const CHANGE_RESPONSIBLE = i18n.translate(
  'xpack.agenticInvestigations.ownership.changeResponsible',
  {
    defaultMessage: 'Change who is responsible',
  }
);

/**
 * Responsible: the team the investigation goes to, as a badge with ▾ to change it, like Severity.
 * Routed is a solid badge; an owner nobody confirmed is a hollow "Team?"; several are "N possible
 * owners"; the fallback team carries a warning; nobody is "None". The menu offers the one or two
 * answers that fit first, then every team.
 */
export const ResponsibleField: React.FC<FieldProps> = ({
  conversationId,
  conversationMetadata,
  refetchConversation,
}) => {
  const canManage = useCanManageInvestigations();
  const provider = getTeamProvider();
  const open = useOpenOwnershipObject();
  const { view, metadata } = useOwnership(conversationId, conversationMetadata);
  const { run, isBusy } = useOwnershipChange(conversationId, refetchConversation);
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<'responsible' | 'owner'>('responsible');
  // Names the stored roles do not carry are read in the background; the badge keeps its place.
  const needsNames = view.suggested.some(({ team, name }) => team === name);
  const { teams, isLoading } = useTeamList({ enabled: isOpen || needsNames });

  const { state, service, responsible, suggested } = view;
  const names = (slug: string, fallback?: string) => nameFrom(teams, slug, fallback);
  const canSet = canManage && Boolean(provider?.setResponsible);
  const routedBy = responsible.filter(({ reason }) => reason !== 'fallback');
  const shown = routedBy.length > 0 ? routedBy : responsible;
  const isFallback = routedBy.length === 0 && responsible.length > 0;

  const close = () => {
    setIsOpen(false);
    setMode('responsible');
  };
  const makeResponsible = (team: string, confirmLink: boolean) => {
    close();
    const link = confirmLink && service ? service : undefined;
    const role: InvestigationTeamRole = {
      team_id: team,
      name: names(team, suggested.find(({ team: slug }) => slug === team)?.name),
      role: 'responsible',
      reason: link ? 'alerted_on' : 'person',
      set_by: 'person',
      set_at: now(),
      ...(link && { service: link }),
    };
    void run(
      responsiblePatch(metadata, role),
      () =>
        provider!.setResponsible!(
          conversationId,
          link ? { team, service: link, confirmLink: true } : { team }
        ),
      { teamsChanged: Boolean(link) }
    );
  };

  const rejectOwner = (team: string) => {
    if (!service || !provider?.rejectOwner) {
      return;
    }
    close();
    void run(
      { suggested_owners: suggested.filter(({ team: slug }) => slug !== team).map((s) => s.team) },
      () => provider.rejectOwner!(service, team)
    );
  };

  let label: string;
  // The fallback team carries the warning colour: nobody who owns the service has it.
  let color: 'default' | 'hollow' | 'warning' = 'hollow';
  let isMuted = false;
  if (shown.length > 0) {
    label = shown[0].name;
    color = isFallback ? 'warning' : 'default';
  } else if (state === 'owner_not_confirmed' && suggested[0]) {
    label = `${names(suggested[0].team, suggested[0].name)}?`;
  } else if (state === 'several_suggested' && suggested.length > 0) {
    label = i18n.translate('xpack.agenticInvestigations.ownership.possibleOwners', {
      defaultMessage: '{count} possible owners',
      values: { count: suggested.length },
    });
  } else {
    label = NONE;
    isMuted = true;
  }

  const why = responsibleWhy(view, (slug) =>
    names(slug, suggested.find(({ team }) => team === slug)?.name)
  );
  // A suggested owner is not a confirmed one: its badge is dashed, and opens the evidence.
  const isSuggestedBadge = shown.length === 0 && suggested.length > 0;
  const hasPopover = canSet || isSuggestedBadge;
  const badge = (
    <EuiBadge
      color={color}
      css={[
        badgeCss,
        isSuggestedBadge &&
          css`
            border-style: dashed;
          `,
        isMuted &&
          css`
            font-weight: normal;
            opacity: 0.8;
          `,
      ]}
      {...(hasPopover
        ? {
            iconType: 'chevronSingleDown',
            iconSide: 'right' as const,
            onClick: () => setIsOpen((current) => !current),
            onClickAriaLabel: canSet ? CHANGE_RESPONSIBLE : SHOW_EVIDENCE,
            isDisabled: isBusy,
          }
        : shown.length > 0
          ? {
              onClick: () => open({ kind: 'team', id: shown[0].team_id }),
              onClickAriaLabel: i18n.translate('xpack.agenticInvestigations.ownership.openTeam', {
                defaultMessage: 'Open team {team}',
                values: { team: shown[0].name },
              }),
            }
          : {})}
      data-test-subj="investigationResponsibleBadge"
    >
      {label}
    </EuiBadge>
  );

  // Without the menu, the reason is the badge's tooltip.
  const readOnlyBadge = (
    <EuiToolTip content={why}>
      <span tabIndex={shown.length > 0 ? -1 : 0}>{badge}</span>
    </EuiToolTip>
  );

  const confirmItems =
    shown.length === 0 &&
    service &&
    (state === 'owner_not_confirmed' || state === 'several_suggested')
      ? suggested.map(({ team, name }) => (
          <EuiContextMenuItem
            key={`confirm-${team}`}
            icon="check"
            onClick={() => makeResponsible(team, true)}
            data-test-subj={`investigationResponsibleConfirm-${team}`}
          >
            {i18n.translate('xpack.agenticInvestigations.ownership.confirmOwner', {
              defaultMessage: 'Confirm {team} owns {service}',
              values: { team: names(team, name), service },
            })}
          </EuiContextMenuItem>
        ))
      : [];
  const setOwnerItem =
    service && (isFallback || shown.length === 0) ? (
      <EuiContextMenuItem
        key="set-owner"
        icon="pencil"
        onClick={() => setMode('owner')}
        data-test-subj="investigationResponsibleSetOwner"
      >
        {i18n.translate('xpack.agenticInvestigations.ownership.setOwner', {
          defaultMessage: 'Set owner of {service}…',
          values: { service },
        })}
      </EuiContextMenuItem>
    ) : null;
  const askItem =
    shown.length === 0 && service && provider?.askAgent ? (
      <EuiContextMenuItem
        key="ask"
        icon="sparkles"
        onClick={() => {
          close();
          provider.askAgent!(
            i18n.translate('xpack.agenticInvestigations.routing.askAgentMessage', {
              defaultMessage: 'Help me find the owner of {service}',
              values: { service },
            })
          );
        }}
        data-test-subj="investigationResponsibleAskAgent"
      >
        {i18n.translate('xpack.agenticInvestigations.routing.askAgent', {
          defaultMessage: 'Help me find the owner',
        })}
      </EuiContextMenuItem>
    ) : null;
  const addServiceItem =
    state === 'not_recorded' && service && provider?.addService ? (
      <EuiContextMenuItem
        key="add-service"
        icon="plusCircle"
        onClick={() => {
          close();
          void run({}, () => provider.addService!(service), { teamsChanged: true });
        }}
        data-test-subj="investigationResponsibleAddService"
      >
        {i18n.translate('xpack.agenticInvestigations.ownership.addService', {
          defaultMessage: 'Add {service} as a service',
          values: { service },
        })}
      </EuiContextMenuItem>
    ) : null;
  const openItems = shown.map(({ team_id: id, name }) => (
    <EuiContextMenuItem
      key={`open-${id}`}
      icon="users"
      onClick={() => {
        close();
        open({ kind: 'team', id });
      }}
      data-test-subj={`investigationResponsibleOpen-${id}`}
    >
      {i18n.translate('xpack.agenticInvestigations.ownership.openTeam', {
        defaultMessage: 'Open team {team}',
        values: { team: name },
      })}
    </EuiContextMenuItem>
  ));
  const firstItems =
    mode === 'owner'
      ? []
      : [...confirmItems, setOwnerItem, askItem, addServiceItem, ...openItems].filter(Boolean);

  const listTitle =
    mode === 'owner' && service
      ? i18n.translate('xpack.agenticInvestigations.ownership.whoOwns', {
          defaultMessage: 'Who owns {service}? They become responsible.',
          values: { service },
        })
      : shown.length > 0
        ? i18n.translate('xpack.agenticInvestigations.ownership.makeAnother', {
            defaultMessage: 'Make another team responsible',
          })
        : i18n.translate('xpack.agenticInvestigations.ownership.chooseTeam', {
            defaultMessage: 'Or choose the responsible team',
          });

  const evidence =
    shown.length === 0 && service
      ? suggested.map((suggestion) => (
          <div
            key={`evidence-${suggestion.team}`}
            css={css`
              padding: 8px 12px;
            `}
          >
            <SuggestedTeamEvidence
              suggestion={suggestion}
              heading={i18n.translate('xpack.agenticInvestigations.ownership.evidence.ownerOf', {
                defaultMessage: '{team} may own {service}',
                values: { team: names(suggestion.team, suggestion.name), service },
              })}
              acceptLabel={i18n.translate('xpack.agenticInvestigations.ownership.evidence.accept', {
                defaultMessage: 'Accept',
              })}
              rejectLabel={i18n.translate('xpack.agenticInvestigations.ownership.evidence.reject', {
                defaultMessage: 'Reject',
              })}
              onAccept={canSet ? () => makeResponsible(suggestion.team, true) : undefined}
              onReject={
                canSet && provider?.rejectOwner ? () => rejectOwner(suggestion.team) : undefined
              }
              isBusy={isBusy}
              testSubject={`investigationResponsibleEvidence-${suggestion.team}`}
            />
          </div>
        ))
      : [];

  return (
    <div css={valueCss} data-test-subj={`investigationResponsible-${state}`}>
      {hasPopover ? (
        <EuiPopover
          isOpen={isOpen}
          closePopover={close}
          panelPaddingSize="none"
          anchorPosition="downLeft"
          button={badge}
          aria-label={canSet ? CHANGE_RESPONSIBLE : SHOW_EVIDENCE}
          data-test-subj="investigationResponsiblePopover"
        >
          <div css={menuCss}>
            <EuiText
              size="xs"
              color="subdued"
              css={css`
                padding: 8px 12px;
              `}
              data-test-subj="investigationResponsibleWhy"
            >
              {why}
            </EuiText>
            <EuiHorizontalRule margin="none" />
            {mode === 'responsible' && evidence.length > 0 ? (
              <>
                {evidence}
                <EuiHorizontalRule margin="none" />
              </>
            ) : null}
            {canSet ? (
              <>
                {firstItems.length > 0 ? (
                  <>
                    {firstItems}
                    <EuiHorizontalRule margin="none" />
                  </>
                ) : null}
                <EuiPopoverTitle paddingSize="s">
                  <EuiText size="xs">{listTitle}</EuiText>
                </EuiPopoverTitle>
                <TeamList
                  teams={teams}
                  isLoading={isLoading}
                  checked={shown.map(({ team_id: id }) => id)}
                  marked={suggested.map(({ team }) => ({
                    team,
                    label: i18n.translate('xpack.agenticInvestigations.ownership.suggestedOwner', {
                      defaultMessage: 'Suggested owner',
                    }),
                  }))}
                  onToggle={(slug) => makeResponsible(slug, mode === 'owner')}
                  testSubj="investigationResponsibleTeams"
                />
              </>
            ) : null}
          </div>
        </EuiPopover>
      ) : (
        readOnlyBadge
      )}
      {shown.length > 1 ? (
        <EuiToolTip content={shown.map(({ name }) => name).join(', ')}>
          <EuiBadge color="hollow" tabIndex={0} data-test-subj="investigationResponsibleMore">
            {`+${shown.length - 1}`}
          </EuiBadge>
        </EuiToolTip>
      ) : null}
    </div>
  );
};

/** A team that owns another impacted service, not affected yet: dashed, with its evidence. */
const SuggestedAffectedBadge: React.FC<{
  suggestion: InvestigationSuggestedTeam;
  canEdit: boolean;
  isBusy?: boolean;
  onAccept: () => void;
  onReject: () => void;
}> = ({ suggestion, canEdit, isBusy, onAccept, onReject }) => {
  const [isOpen, setIsOpen] = useState(false);
  const decide = (answer: () => void) => () => {
    setIsOpen(false);
    answer();
  };
  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      aria-label={SHOW_EVIDENCE}
      button={
        <EuiBadge
          color="hollow"
          css={[
            badgeCss,
            css`
              border-style: dashed;
            `,
          ]}
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((current) => !current)}
          onClickAriaLabel={SHOW_EVIDENCE}
          data-test-subj={`investigationAffectedSuggested-${suggestion.team}`}
        >
          {`${suggestion.name}?`}
        </EuiBadge>
      }
    >
      <div css={menuCss}>
        <SuggestedTeamEvidence
          suggestion={suggestion}
          heading={
            suggestion.service
              ? i18n.translate('xpack.agenticInvestigations.ownership.evidence.affectedBy', {
                  defaultMessage: '{team} may own {service}, which is impacted',
                  values: { team: suggestion.name, service: suggestion.service },
                })
              : suggestion.name
          }
          acceptLabel={i18n.translate(
            'xpack.agenticInvestigations.ownership.evidence.addAffected',
            {
              defaultMessage: 'Add as affected',
            }
          )}
          rejectLabel={i18n.translate(
            'xpack.agenticInvestigations.ownership.evidence.notAffected',
            {
              defaultMessage: 'Not affected',
            }
          )}
          onAccept={canEdit ? decide(onAccept) : undefined}
          onReject={canEdit ? decide(onReject) : undefined}
          isBusy={isBusy}
          testSubject={`investigationAffectedEvidence-${suggestion.team}`}
        />
      </div>
    </EuiPopover>
  );
};

const CHANGE_AFFECTED = i18n.translate('xpack.agenticInvestigations.ownership.changeAffected', {
  defaultMessage: 'Change affected teams',
});
const VISIBLE_AFFECTED = 2;

/**
 * Affected: teams told for their information, never routed to. Two badges, then "+N" with every
 * name on hover; ▾ opens the team list to add or remove one.
 */
export const AffectedField: React.FC<FieldProps> = ({
  conversationId,
  conversationMetadata,
  refetchConversation,
}) => {
  const canManage = useCanManageInvestigations();
  const provider = getTeamProvider();
  const open = useOpenOwnershipObject();
  const { view, metadata } = useOwnership(conversationId, conversationMetadata);
  const { run, isBusy } = useOwnershipChange(conversationId, refetchConversation);
  const [isOpen, setIsOpen] = useState(false);
  const { teams, isLoading } = useTeamList({ enabled: isOpen });
  const canEdit = canManage && Boolean(provider?.setAffected);
  const { affected, responsible } = view;
  const suggestedAffected = view.suggested_affected ?? [];
  const hidden = affected.slice(VISIBLE_AFFECTED);
  const responsibleIds = responsible.map(({ team_id: id }) => id);
  // Teams the list does not know (removed since) still show, so they can be taken off.
  const options = [
    ...teams,
    ...affected
      .filter(({ team_id: id }) => !teams.some(({ slug }) => slug === id))
      .map(({ team_id: id, name }) => ({ slug: id, name })),
  ].filter(({ slug }) => !responsibleIds.includes(slug));

  const toggle = (slug: string, isOn: boolean, name = nameFrom(options, slug)) => {
    const change = isOn ? { add: [{ team: slug, name }] } : { remove: [slug] };
    void run(affectedPatch(metadata, change, now()), () =>
      provider!.setAffected!(conversationId, isOn ? { add: [slug] } : { remove: [slug] })
    );
  };

  return (
    <div css={valueCss} data-test-subj="investigationAffectedField">
      {affected.length === 0 && suggestedAffected.length === 0 && !canEdit ? (
        // The same hollow badge as Responsible, so both empty fields read alike.
        <EuiBadge color="hollow" css={badgeCss} data-test-subj="investigationAffectedNone">
          {NONE}
        </EuiBadge>
      ) : null}
      {affected.slice(0, VISIBLE_AFFECTED).map((role) => (
        <EuiToolTip key={role.team_id} content={affectedWhy(role, view.service)}>
          <EuiBadge
            color="hollow"
            css={badgeCss}
            onClick={() => open({ kind: 'team', id: role.team_id })}
            onClickAriaLabel={i18n.translate('xpack.agenticInvestigations.ownership.openTeam', {
              defaultMessage: 'Open team {team}',
              values: { team: role.name },
            })}
            data-test-subj={`investigationAffected-${role.team_id}`}
          >
            {role.name}
          </EuiBadge>
        </EuiToolTip>
      ))}
      {suggestedAffected.map((suggestion) => (
        <SuggestedAffectedBadge
          key={suggestion.team}
          suggestion={suggestion}
          canEdit={canEdit}
          isBusy={isBusy}
          onAccept={() => toggle(suggestion.team, true, suggestion.name)}
          onReject={() => toggle(suggestion.team, false, suggestion.name)}
        />
      ))}
      {hidden.length > 0 ? (
        <EuiToolTip content={affected.map(({ name }) => name).join(', ')}>
          <EuiBadge color="hollow" tabIndex={0} data-test-subj="investigationAffectedMore">
            {`+${hidden.length}`}
          </EuiBadge>
        </EuiToolTip>
      ) : null}
      {canEdit ? (
        <EuiPopover
          isOpen={isOpen}
          closePopover={() => setIsOpen(false)}
          panelPaddingSize="none"
          anchorPosition="downLeft"
          aria-label={CHANGE_AFFECTED}
          button={
            affected.length === 0 && suggestedAffected.length === 0 ? (
              <EuiBadge
                color="hollow"
                css={badgeCss}
                iconType="chevronSingleDown"
                iconSide="right"
                onClick={() => setIsOpen((current) => !current)}
                onClickAriaLabel={CHANGE_AFFECTED}
                data-test-subj="investigationAffectedNone"
              >
                {NONE}
              </EuiBadge>
            ) : (
              <EuiButtonIcon
                iconType="chevronSingleDown"
                size="xs"
                color="text"
                aria-label={CHANGE_AFFECTED}
                onClick={() => setIsOpen((current) => !current)}
                data-test-subj="investigationAffectedEdit"
              />
            )
          }
        >
          <div css={menuCss}>
            <TeamList
              multi
              teams={options}
              isLoading={isLoading}
              checked={affected.map(({ team_id: id }) => id)}
              onToggle={toggle}
              testSubj="investigationAffectedTeams"
            />
          </div>
        </EuiPopover>
      ) : null}
    </div>
  );
};

const SERVICE_STATE_LABEL: Record<ServiceSummary['state'], string> = {
  confirmed: i18n.translate('xpack.agenticInvestigations.services.state.confirmed', {
    defaultMessage: 'Confirmed',
  }),
  known: i18n.translate('xpack.agenticInvestigations.services.state.known', {
    defaultMessage: 'Known',
  }),
  suggested: i18n.translate('xpack.agenticInvestigations.services.state.suggested', {
    defaultMessage: 'Discovered',
  }),
};
/** The icon of each state, as on the Services page: solid tick, outlined tick, dashed circle. */
const SERVICE_STATE_ICON: Record<ServiceSummary['state'], { type: string; color: string }> = {
  confirmed: { type: 'checkCircleFill', color: 'success' },
  known: { type: 'checkCircle', color: 'primary' },
  suggested: { type: 'dashedCircle', color: 'subdued' },
};
const STATE_ORDER: Array<ServiceSummary['state']> = ['confirmed', 'known', 'suggested'];

/**
 * A service picker: searchable, each service with its state icon, and a footer to add a name that
 * is not listed. Names a person typed that the list does not know are shown as suggested.
 */
const ServiceList = ({
  services,
  isLoading,
  checked,
  multi = false,
  onToggle,
  onAdd,
  testSubj,
}: {
  services: ServiceSummary[];
  isLoading: boolean;
  checked: string[];
  multi?: boolean;
  onToggle: (name: string, isOn: boolean) => void;
  /** Without it the footer is not offered. */
  onAdd?: (name: string) => void;
  testSubj: string;
}) => {
  const [query, setQuery] = useState('');
  // Services confirmed from this list show as confirmed at once, before the list is read again.
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const options = services
    .map((service): ServiceSummary =>
      confirmed.includes(service.name) ? { ...service, state: 'confirmed' } : service
    )
    .sort(
      (a, b) =>
        STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || a.name.localeCompare(b.name)
    )
    .map((service): EuiSelectableOption => {
      const icon = SERVICE_STATE_ICON[service.state];
      return {
        key: service.name,
        label: service.name,
        checked: checked.includes(service.name) ? 'on' : undefined,
        prepend: (
          <EuiIcon
            type={icon.type}
            color={icon.color}
            size="s"
            title={SERVICE_STATE_LABEL[service.state]}
            data-test-subj={`${testSubj}-state-${service.name}`}
          />
        ),
        append: (
          <OwnershipOptionActions
            target={{ kind: 'service', id: service.name }}
            name={service.name}
            suggested={service.state === 'suggested'}
            onConfirmed={(id) => setConfirmed((current) => [...current, id])}
            testSubj={testSubj}
          />
        ),
        'data-test-subj': `${testSubj}-option-${service.name}`,
      };
    });
  const typed = query.trim().toLowerCase();
  const canAddTyped =
    Boolean(onAdd) && typed.length > 0 && !services.some(({ name }) => name === typed);
  return (
    <EuiSelectable
      searchable
      singleSelection={!multi}
      isLoading={isLoading}
      options={options}
      searchProps={{
        compressed: true,
        onChange: (value: string) => setQuery(value),
        'data-test-subj': `${testSubj}-search`,
      }}
      onChange={(_next, _event, changed) => {
        if (changed?.key) {
          onToggle(changed.key, changed.checked === 'on');
        }
      }}
      listProps={{ bordered: false }}
      data-test-subj={testSubj}
    >
      {(list, search) => (
        <>
          <div
            css={css`
              padding: 8px;
            `}
          >
            {search}
          </div>
          {list}
          {canAddTyped ? (
            <>
              <EuiHorizontalRule margin="none" />
              <EuiContextMenuItem
                icon="plusCircle"
                onClick={() => onAdd!(typed)}
                data-test-subj={`${testSubj}-add`}
              >
                {i18n.translate('xpack.agenticInvestigations.services.addByName', {
                  defaultMessage: 'Add {service} as a service',
                  values: { service: typed },
                })}
              </EuiContextMenuItem>
            </>
          ) : null}
        </>
      )}
    </EuiSelectable>
  );
};

const SERVICES_SAVE_ERROR = i18n.translate('xpack.agenticInvestigations.services.saveError', {
  defaultMessage: 'Could not change the services',
});
const VISIBLE_SERVICES = 2;

type ServiceRole = 'causal' | 'impacted';

const ROLE_TEXT: Record<
  ServiceRole,
  { change: string; subject: string; tip: (s: string) => string }
> = {
  causal: {
    change: i18n.translate('xpack.agenticInvestigations.services.changeCausal', {
      defaultMessage: 'Change the causal services',
    }),
    subject: 'investigationCausalServices',
    tip: (service) =>
      i18n.translate('xpack.agenticInvestigations.services.causalTip', {
        defaultMessage: '{service} is causing the problem',
        values: { service },
      }),
  },
  impacted: {
    change: i18n.translate('xpack.agenticInvestigations.services.changeImpacted', {
      defaultMessage: 'Change the impacted services',
    }),
    subject: 'investigationImpactedServices',
    tip: (service) =>
      i18n.translate('xpack.agenticInvestigations.ownership.impactedTip', {
        defaultMessage: '{service} is affected by the problem',
        values: { service },
      }),
  },
};

/**
 * Causal and Impacted services: badges that open the service (two, then "+N" with every name on
 * hover), ▾ to add or remove from a searchable list, and a muted "None" that opens the same list.
 * A service is in one role at a time: choosing it here takes it out of the other. Neither role
 * routes the investigation; a causal service another team owns offers the hand-off, on the server.
 */
const ServicesRoleField: React.FC<FieldProps & { role: ServiceRole }> = ({
  role,
  conversationId,
  conversationMetadata,
  refetchConversation,
}) => {
  const open = useOpenOwnershipObject();
  const canManage = useCanManageInvestigations();
  const provider = getTeamProvider();
  const { view, metadata } = useOwnership(conversationId, conversationMetadata);
  const { run } = useOwnershipChange(conversationId, refetchConversation);
  const [isOpen, setIsOpen] = useState(false);
  const { services: known, isLoading } = useServiceList({ enabled: isOpen });
  const text = ROLE_TEXT[role];
  const canEdit = canManage && Boolean(provider?.setServices);
  const { causalServices: causal, impactedServices: impacted } = view;
  const mine = role === 'causal' ? causal : impacted;
  const hidden = mine.slice(VISIBLE_SERVICES);
  // Names the stored lists hold that the list does not know (typed, or removed since) still show.
  const options: ServiceSummary[] = [
    ...known,
    ...mine
      .filter((name) => !known.some((service) => service.name === name))
      .map((name): ServiceSummary => ({ name, state: 'suggested' })),
  ];

  /**
   * Saves both roles at once, shown at once. A name the list does not know is first recorded as a
   * suggested service when the provider can, and otherwise only stored on the investigation.
   */
  const toggle = (name: string, isOn: boolean, added?: string) => {
    const others = (role === 'causal' ? impacted : causal).filter((other) => other !== name);
    const next = isOn
      ? [...mine.filter((other) => other !== name), name]
      : mine.filter((o) => o !== name);
    const nextCausal = role === 'causal' ? next : others;
    const nextImpacted = role === 'causal' ? others : next;
    void run(
      servicesPatch(metadata, nextCausal, nextImpacted),
      async () => {
        if (added && provider?.addService) {
          await provider.addService(added, { suggested: true });
          refreshServices();
        }
        await provider!.setServices!(conversationId, {
          causal: nextCausal,
          impacted: nextImpacted,
        });
      },
      { errorTitle: SERVICES_SAVE_ERROR }
    );
  };

  const noneBadge = canEdit ? (
    <EuiBadge
      color="hollow"
      css={[
        badgeCss,
        css`
          font-weight: normal;
          opacity: 0.8;
        `,
      ]}
      iconType="chevronSingleDown"
      iconSide="right"
      onClick={() => setIsOpen(!isOpen)}
      onClickAriaLabel={text.change}
      data-test-subj={`${text.subject}None`}
    >
      {NONE}
    </EuiBadge>
  ) : (
    <EuiText size="s" color="subdued" data-test-subj={`${text.subject}None`}>
      {NONE}
    </EuiText>
  );

  return (
    <div css={valueCss} data-test-subj={`${text.subject}Field`}>
      {mine.length === 0 && !canEdit ? noneBadge : null}
      {mine.slice(0, VISIBLE_SERVICES).map((name) => (
        <EuiToolTip key={name} content={text.tip(name)}>
          <EuiBadge
            color="hollow"
            css={badgeCss}
            onClick={() => open({ kind: 'service', id: name })}
            onClickAriaLabel={i18n.translate('xpack.agenticInvestigations.services.openAria', {
              defaultMessage: 'Open service {service}',
              values: { service: name },
            })}
            data-test-subj={`investigationService-${name}`}
          >
            {name}
          </EuiBadge>
        </EuiToolTip>
      ))}
      {hidden.length > 0 ? (
        <EuiToolTip content={mine.join(', ')}>
          <EuiBadge color="hollow" tabIndex={0} data-test-subj={`${text.subject}More`}>
            {`+${hidden.length}`}
          </EuiBadge>
        </EuiToolTip>
      ) : null}
      {canEdit ? (
        <EuiPopover
          isOpen={isOpen}
          closePopover={() => setIsOpen(false)}
          panelPaddingSize="none"
          anchorPosition="downLeft"
          aria-label={text.change}
          button={
            mine.length === 0 ? (
              noneBadge
            ) : (
              <EuiButtonIcon
                iconType="chevronSingleDown"
                size="xs"
                color="text"
                aria-label={text.change}
                onClick={() => setIsOpen(!isOpen)}
                data-test-subj={`${text.subject}Edit`}
              />
            )
          }
        >
          <div css={menuCss}>
            <ServiceList
              multi
              services={options}
              isLoading={isLoading}
              checked={mine}
              onToggle={(name, isOn) => toggle(name, isOn)}
              onAdd={(name) => toggle(name, true, name)}
              testSubj={`${text.subject}List`}
            />
          </div>
        </EuiPopover>
      ) : null}
    </div>
  );
};

export const CausalServicesField: React.FC<FieldProps> = (props) => (
  <ServicesRoleField {...props} role="causal" />
);

export const ImpactedServicesField: React.FC<FieldProps> = (props) => (
  <ServicesRoleField {...props} role="impacted" />
);

/**
 * The hand-off offer, when the findings place the cause in a service another team owns: one small
 * callout with the two answers.
 */
export const HandoverCallout: React.FC<FieldProps> = ({
  conversationId,
  conversationMetadata,
  refetchConversation,
}) => {
  const canManage = useCanManageInvestigations();
  const provider = getTeamProvider();
  const { view, metadata } = useOwnership(conversationId, conversationMetadata);
  const { run, isBusy } = useOwnershipChange(conversationId, refetchConversation);
  const { handover } = view;
  const { teams } = useTeamList({
    enabled: Boolean(handover && handover.name === handover.team),
  });
  if (!handover) {
    return null;
  }
  const team = nameFrom(teams, handover.team, handover.name);
  const decide = (accept: boolean) =>
    void run(handoverPatch(metadata, accept, now()), () =>
      provider!.decideHandover!(conversationId, accept)
    );
  return (
    <>
      <EuiCallOut
        size="s"
        iconType="merge"
        title={i18n.translate('xpack.agenticInvestigations.ownership.handover', {
          defaultMessage: 'Cause looks like {service}, owned by {team}.',
          values: { service: handover.service, team },
        })}
        data-test-subj="investigationHandover"
      >
        {canManage && provider?.decideHandover ? (
          <EuiFlexGroup gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                isDisabled={isBusy}
                onClick={() => decide(true)}
                data-test-subj="investigationHandoverAccept"
              >
                {i18n.translate('xpack.agenticInvestigations.ownership.handoverAccept', {
                  defaultMessage: 'Make {team} responsible',
                  values: { team },
                })}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                isDisabled={isBusy}
                onClick={() => decide(false)}
                data-test-subj="investigationHandoverDecline"
              >
                {i18n.translate('xpack.agenticInvestigations.ownership.handoverDismiss', {
                  defaultMessage: 'Dismiss',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : null}
      </EuiCallOut>
      <EuiSpacer size="m" />
    </>
  );
};

/** The top of the Overview tab: the hand-off offer, then who's involved, read like the header. */
export const OverviewOwnership: React.FC<{
  conversationId: string;
  conversation?: Conversation;
}> = ({ conversationId, conversation }) => {
  const conversationMetadata = conversation?.metadata as RawMetadata | undefined;
  const { view } = useOwnership(conversationId, conversationMetadata);
  return (
    <>
      <HandoverCallout
        conversationId={conversationId}
        conversationMetadata={conversationMetadata}
      />
      <WhoIsInvolved routing={view} />
    </>
  );
};

const hasOwnership = (metadata: RawMetadata | undefined) =>
  Boolean(
    metadata &&
    ['team', 'teams', 'team_roles', 'services', 'causal_services', 'routing'].some((key) => {
      const value = metadata[key];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    })
  );

/**
 * Responsible, Affected, Causal service and Impacted services as blocks of the header panel, between Severity and Assignees.
 * Built from the conversation the flyout already has: no request, so they are there on the first
 * render and only their values change after.
 */
export const useOwnershipHeaderBlocks = ({
  conversation,
  refetchConversation,
}: HeaderBlocksRenderProps): HeaderBlockDescriptor[] => {
  const conversationMetadata = conversation.metadata as RawMetadata | undefined;
  // Without a team provider or anything stored, there is nothing to show or change.
  if (!getTeamProvider() && !hasOwnership(conversationMetadata)) {
    return [];
  }
  const props = { conversationId: conversation.id, conversationMetadata, refetchConversation };
  return [
    {
      id: 'responsible',
      title: RESPONSIBLE_TITLE,
      titleTooltip: RESPONSIBLE_HELP,
      value: (
        <WithTeamIcon>
          <ResponsibleField {...props} />
        </WithTeamIcon>
      ),
    },
    {
      id: 'affected',
      title: AFFECTED_TITLE,
      titleTooltip: AFFECTED_HELP,
      value: (
        <WithTeamIcon>
          <AffectedField {...props} />
        </WithTeamIcon>
      ),
    },
    {
      id: 'causal-service',
      title: CAUSAL_SERVICE_TITLE,
      titleTooltip: CAUSAL_SERVICE_HELP,
      value: <CausalServicesField {...props} />,
    },
    {
      id: 'impacted-services',
      title: IMPACTED_SERVICES_TITLE,
      titleTooltip: IMPACTED_SERVICES_HELP,
      value: <ImpactedServicesField {...props} />,
    },
  ];
};
