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
import type { InvestigationTeamRole } from '../../../../../common';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import {
  getTeamProvider,
  useTeamList,
  type TeamSummary,
} from '../../../../investigations/team_provider';
import {
  affectedPatch,
  handoverPatch,
  responsiblePatch,
  type OwnershipView,
  type RawMetadata,
} from './ownership_view';
import { affectedWhy, WhoIsInvolved } from './responsible_blocks';
import { useOpenOwnershipObject } from './use_open_ownership_object';
import { useOwnership, useOwnershipChange } from './use_ownership';

export const RESPONSIBLE_TITLE = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.responsible',
  { defaultMessage: 'Responsible' }
);
export const AFFECTED_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.affected', {
  defaultMessage: 'Affected',
});
export const SERVICES_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.services', {
  defaultMessage: 'Services',
});
const RESPONSIBLE_HELP = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.responsibleHelp',
  {
    defaultMessage: 'The team that takes action to remediate this investigation.',
  }
);
const AFFECTED_HELP = i18n.translate('xpack.agenticInvestigations.flyout.header.affectedHelp', {
  defaultMessage: 'Teams whose services are impacted. They are informed but do not need to act.',
});
const SERVICES_HELP = i18n.translate('xpack.agenticInvestigations.flyout.header.servicesHelp', {
  defaultMessage:
    'The service the alert fired on, followed by services the investigation found impacted.',
});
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

/** A team picker in Active and Suggested sections, with the current team checked. */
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
  const section = (status: 'accepted' | 'suggested', title: string): EuiSelectableOption[] => {
    const inSection = teams.filter((team) => (team.status ?? 'accepted') === status);
    return inSection.length > 0
      ? [
          { label: title, isGroupLabel: true },
          ...inSection.map((team): EuiSelectableOption => {
            const mark = marked.find(({ team: slug }) => slug === team.slug);
            return {
              key: team.slug,
              label: team.name,
              checked: checked.includes(team.slug) ? 'on' : undefined,
              ...(mark && { append: <EuiBadge color="hollow">{mark.label}</EuiBadge> }),
              'data-test-subj': `${testSubj}-option-${team.slug}`,
            };
          }),
        ]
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
        defaultMessage: 'Suggested',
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
  const badge = (
    <EuiBadge
      color={color}
      css={[
        badgeCss,
        isMuted &&
          css`
            font-weight: normal;
            opacity: 0.8;
          `,
      ]}
      {...(canSet
        ? {
            iconType: 'chevronSingleDown',
            iconSide: 'right' as const,
            onClick: () => setIsOpen((current) => !current),
            onClickAriaLabel: CHANGE_RESPONSIBLE,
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

  return (
    <div css={valueCss} data-test-subj={`investigationResponsible-${state}`}>
      {canSet ? (
        <EuiPopover
          isOpen={isOpen}
          closePopover={close}
          panelPaddingSize="none"
          anchorPosition="downLeft"
          button={badge}
          aria-label={CHANGE_RESPONSIBLE}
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
  const { run } = useOwnershipChange(conversationId, refetchConversation);
  const [isOpen, setIsOpen] = useState(false);
  const { teams, isLoading } = useTeamList({ enabled: isOpen });
  const canEdit = canManage && Boolean(provider?.setAffected);
  const { affected, responsible } = view;
  const hidden = affected.slice(VISIBLE_AFFECTED);
  const responsibleIds = responsible.map(({ team_id: id }) => id);
  // Teams the list does not know (removed since) still show, so they can be taken off.
  const options = [
    ...teams,
    ...affected
      .filter(({ team_id: id }) => !teams.some(({ slug }) => slug === id))
      .map(({ team_id: id, name }) => ({ slug: id, name })),
  ].filter(({ slug }) => !responsibleIds.includes(slug));

  const toggle = (slug: string, isOn: boolean) => {
    const change = isOn
      ? { add: [{ team: slug, name: nameFrom(options, slug) }] }
      : { remove: [slug] };
    void run(affectedPatch(metadata, change, now()), () =>
      provider!.setAffected!(conversationId, isOn ? { add: [slug] } : { remove: [slug] })
    );
  };

  return (
    <div css={valueCss} data-test-subj="investigationAffectedField">
      {affected.length === 0 ? (
        <EuiText size="s" color="subdued" data-test-subj="investigationAffectedNone">
          {NONE}
        </EuiText>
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
            <EuiButtonIcon
              iconType="chevronSingleDown"
              size="xs"
              color="text"
              aria-label={CHANGE_AFFECTED}
              onClick={() => setIsOpen((current) => !current)}
              data-test-subj="investigationAffectedEdit"
            />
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

const VISIBLE_SERVICES = 2;

/**
 * Services: where the alert fired, as badges that open the service; the impacted ones behind
 * "+N". Each badge says on hover whether it alerted or was impacted.
 */
export const ServicesField: React.FC<FieldProps> = ({ conversationId, conversationMetadata }) => {
  const open = useOpenOwnershipObject();
  const { view } = useOwnership(conversationId, conversationMetadata);
  const [isOpen, setIsOpen] = useState(false);
  const { alertedServices: alerted, impactedServices: impacted } = view;
  const moreAlerted = alerted.slice(VISIBLE_SERVICES);
  const more = moreAlerted.length + impacted.length;

  const serviceBadge = (name: string, tip: string) => (
    <EuiToolTip key={name} content={tip}>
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
  );
  const alertedTip = (name: string) =>
    i18n.translate('xpack.agenticInvestigations.ownership.alertedTip', {
      defaultMessage: 'The alert fired on {service}',
      values: { service: name },
    });
  const impactedTip = (name: string) =>
    i18n.translate('xpack.agenticInvestigations.ownership.impactedTip', {
      defaultMessage: 'The findings show {service} was impacted',
      values: { service: name },
    });

  if (alerted.length === 0 && impacted.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="investigationServicesNone">
        {NONE}
      </EuiText>
    );
  }
  return (
    <div css={valueCss} data-test-subj="investigationServicesField">
      {alerted.slice(0, VISIBLE_SERVICES).map((name) => serviceBadge(name, alertedTip(name)))}
      {more > 0 ? (
        <EuiPopover
          isOpen={isOpen}
          closePopover={() => setIsOpen(false)}
          anchorPosition="downLeft"
          button={
            <EuiToolTip
              content={i18n.translate('xpack.agenticInvestigations.ownership.impactedList', {
                defaultMessage: 'Impacted: {services}',
                values: { services: [...moreAlerted, ...impacted].join(', ') },
              })}
            >
              <EuiBadge
                color="hollow"
                onClick={() => setIsOpen((current) => !current)}
                onClickAriaLabel={i18n.translate(
                  'xpack.agenticInvestigations.ownership.moreServices',
                  { defaultMessage: 'Show every service' }
                )}
                data-test-subj="investigationServicesMore"
              >
                {alerted.length === 0
                  ? i18n.translate('xpack.agenticInvestigations.ownership.impactedCount', {
                      defaultMessage: '{count} impacted',
                      values: { count: more },
                    })
                  : `+${more}`}
              </EuiBadge>
            </EuiToolTip>
          }
        >
          <div
            css={[
              valueCss,
              css`
                inline-size: 260px;
              `,
            ]}
            data-test-subj="investigationServicesMoreList"
          >
            {moreAlerted.map((name) => serviceBadge(name, alertedTip(name)))}
            {impacted.map((name) => serviceBadge(name, impactedTip(name)))}
          </div>
        </EuiPopover>
      ) : null}
    </div>
  );
};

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
    ['team', 'teams', 'team_roles', 'services', 'routing'].some((key) => {
      const value = metadata[key];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    })
  );

/**
 * Responsible, Affected and Services as blocks of the header panel, between Severity and Assignees.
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
      value: <ResponsibleField {...props} />,
    },
    {
      id: 'affected',
      title: AFFECTED_TITLE,
      titleTooltip: AFFECTED_HELP,
      value: <AffectedField {...props} />,
    },
    {
      id: 'services',
      title: SERVICES_TITLE,
      titleTooltip: SERVICES_HELP,
      value: <ServicesField {...props} />,
    },
  ];
};
