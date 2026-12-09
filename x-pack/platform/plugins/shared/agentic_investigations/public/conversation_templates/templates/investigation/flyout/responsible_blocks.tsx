/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiLink,
  EuiPopover,
  EuiSelectable,
  EuiText,
  EuiTitle,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import type { InvestigationRoutingView, InvestigationTeamRole } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import {
  getTeamProvider,
  refreshTeams,
  useTeamList,
  type TeamSummary,
} from '../../../../investigations/team_provider';
import { EntityChip } from './entity_chip';
import { useOpenOwnershipObject } from './use_open_ownership_object';

const rowCss = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-inline-size: 0;
  max-inline-size: 100%;
`;

/** Read again whenever the investigation's routing fields change, so an answer shows at once. */
const routingSignature = (metadata: Record<string, unknown> | undefined) =>
  JSON.stringify([
    metadata?.team,
    metadata?.teams,
    metadata?.team_roles,
    metadata?.routing,
    metadata?.handover_team,
    metadata?.removed_teams,
  ]);

export const routingQueryKey = (conversationId: string) =>
  [...investigationQueryKeys.all, 'routing', conversationId] as const;

/** The investigation's routing from the provider; undefined without one that offers it. */
export const useInvestigationRouting = (conversationId: string) => {
  const { data } = useInvestigation(conversationId);
  const provider = getTeamProvider();
  const signature = routingSignature(
    data?.metadata as unknown as Record<string, unknown> | undefined
  );
  return useQuery({
    queryKey: [...routingQueryKey(conversationId), signature],
    enabled: Boolean(provider?.getRouting),
    queryFn: () => provider!.getRouting!(conversationId),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
};

/** Runs an answer, then reads the investigation and its routing again; a failure is a toast. */
const useRoutingAction = (conversationId: string) => {
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const run = async (action: () => Promise<void> | void) => {
    setIsBusy(true);
    try {
      await action();
      refreshTeams();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: investigationQueryKeys.detail(conversationId) }),
        queryClient.invalidateQueries({ queryKey: routingQueryKey(conversationId) }),
      ]);
    } catch (e) {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.agenticInvestigations.routing.saveError', {
          defaultMessage: 'Could not change who the investigation goes to',
        }),
        text: (e as { body?: { message?: string } })?.body?.message,
      });
    } finally {
      setIsBusy(false);
    }
  };
  return { run, isBusy };
};

/** A team picker with Active and Suggested sections, as a button that opens it. */
export const TeamPickerButton = ({
  label,
  teams,
  exclude = [],
  onPick,
  testSubj,
  isDisabled,
}: {
  label: string;
  teams: TeamSummary[];
  exclude?: string[];
  onPick: (slug: string) => void;
  testSubj: string;
  isDisabled?: boolean;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const shown = teams.filter((team) => !exclude.includes(team.slug));
  const section = (status: 'accepted' | 'suggested', title: string): EuiSelectableOption[] => {
    const inSection = shown.filter((team) => (team.status ?? 'accepted') === status);
    return inSection.length > 0
      ? [
          { label: title, isGroupLabel: true },
          ...inSection.map((team) => ({ key: team.slug, label: team.name })),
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
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      button={
        <EuiButtonEmpty
          size="xs"
          flush="left"
          onClick={() => setIsOpen((current) => !current)}
          isDisabled={isDisabled}
          data-test-subj={testSubj}
        >
          {label}
        </EuiButtonEmpty>
      }
    >
      <EuiSelectable
        searchable
        singleSelection
        options={options}
        searchProps={{ compressed: true }}
        onChange={(next) => {
          const chosen = next.find((option) => option.checked === 'on');
          if (chosen?.key) {
            onPick(chosen.key);
            setIsOpen(false);
          }
        }}
        listProps={{ bordered: false }}
        data-test-subj={`${testSubj}-select`}
      >
        {(list, search) => (
          <div
            css={css`
              inline-size: 240px;
            `}
          >
            <div
              css={css`
                padding: 8px;
              `}
            >
              {search}
            </div>
            {list}
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};

const Muted: React.FC<{ children: React.ReactNode; testSubj?: string }> = ({
  children,
  testSubj,
}) => (
  <EuiText size="xs" color="subdued" data-test-subj={testSubj}>
    {children}
  </EuiText>
);

/** "owns frontend · alerted on · confirmed by Roshan": why a team is responsible. */
export const responsibleReason = (
  role: InvestigationRoutingView['responsible'][number],
  service?: string
): string => {
  const parts: string[] = [];
  const about = role.service ?? service;
  if (role.reason === 'alerted_on' && about) {
    parts.push(
      i18n.translate('xpack.agenticInvestigations.routing.reason.owns', {
        defaultMessage: 'owns {service}',
        values: { service: about },
      }),
      i18n.translate('xpack.agenticInvestigations.routing.reason.alertedOn', {
        defaultMessage: 'alerted on',
      })
    );
  } else if (role.reason === 'likely_cause' && about) {
    parts.push(
      i18n.translate('xpack.agenticInvestigations.routing.reason.owns', {
        defaultMessage: 'owns {service}',
        values: { service: about },
      }),
      i18n.translate('xpack.agenticInvestigations.routing.reason.likelyCause', {
        defaultMessage: 'likely cause',
      })
    );
  } else if (role.reason === 'fallback') {
    parts.push(
      i18n.translate('xpack.agenticInvestigations.routing.reason.fallback', {
        defaultMessage: 'fallback team',
      })
    );
  }
  const by = role.set_by === 'person' ? role.set_by_user : role.confirmed_by;
  if (by) {
    parts.push(
      role.set_by === 'person' && role.reason !== 'alerted_on'
        ? i18n.translate('xpack.agenticInvestigations.routing.reason.chosenBy', {
            defaultMessage: 'chosen by {user}',
            values: { user: by },
          })
        : i18n.translate('xpack.agenticInvestigations.routing.reason.confirmedBy', {
            defaultMessage: 'confirmed by {user}',
            values: { user: by },
          })
    );
  } else if (role.set_by === 'person' && role.reason === 'person') {
    parts.push(
      i18n.translate('xpack.agenticInvestigations.routing.reason.chosen', {
        defaultMessage: 'chosen by a person',
      })
    );
  }
  return parts.join(' · ');
};

const CONFIRM_OWNER = i18n.translate('xpack.agenticInvestigations.routing.confirmOwner', {
  defaultMessage: 'Confirm owner',
});
const CHOOSE_ANOTHER = i18n.translate('xpack.agenticInvestigations.routing.chooseAnother', {
  defaultMessage: 'Choose another team',
});
const SET_OWNER = i18n.translate('xpack.agenticInvestigations.routing.setOwner', {
  defaultMessage: 'Set owner',
});

/**
 * The Responsible row: who the investigation goes to and why, or why nobody has it yet with the
 * one or two things a person can do about it. Then the hand-off offer, when the findings place the
 * cause in a service another team owns.
 */
export const InvestigationResponsibleBlock: React.FC<{
  conversationId: string;
  routing: InvestigationRoutingView;
}> = ({ conversationId, routing }) => {
  const canManage = useCanManageInvestigations();
  const provider = getTeamProvider();
  const { teams } = useTeamList();
  const open = useOpenOwnershipObject();
  const { run, isBusy } = useRoutingAction(conversationId);
  const { state, service, responsible, suggested, fallback, handover } = routing;
  const canSet = canManage && Boolean(provider?.setResponsible);

  const setResponsible = (team: string, confirmLink: boolean) =>
    run(() => provider!.setResponsible!(conversationId, { team, service, confirmLink }));

  const chip = (team: string, name: string, variant: 'solid' | 'dashed', label = name) => (
    <EntityChip
      key={team}
      name={label}
      variant={variant}
      testSubj={`investigationResponsible-${team}`}
      onOpen={() => open({ kind: 'team', id: team })}
      openAriaLabel={i18n.translate('xpack.agenticInvestigations.routing.openTeam', {
        defaultMessage: 'Open team {team}',
        values: { team: name },
      })}
    />
  );
  const setOwnerPicker = (testSubj: string) =>
    canSet ? (
      <TeamPickerButton
        label={SET_OWNER}
        teams={teams}
        onPick={(team) => void setResponsible(team, Boolean(service))}
        testSubj={testSubj}
        isDisabled={isBusy}
      />
    ) : null;
  const chooseAnother = (exclude: string[]) =>
    canSet ? (
      <TeamPickerButton
        label={CHOOSE_ANOTHER}
        teams={teams}
        exclude={exclude}
        onPick={(team) => void setResponsible(team, Boolean(service))}
        testSubj="investigationResponsibleChoose"
        isDisabled={isBusy}
      />
    ) : null;

  let body: React.ReactNode;
  const routedBy = responsible.filter(({ reason }) => reason !== 'fallback');
  if (routedBy.length > 0) {
    body = (
      <>
        <div css={rowCss}>{routedBy.map(({ team_id: id, name }) => chip(id, name, 'solid'))}</div>
        <Muted testSubj="investigationResponsibleReason">
          {routedBy.map((role) => responsibleReason(role, service)).join('; ')}
        </Muted>
      </>
    );
  } else if (state === 'fallback' && fallback) {
    const [current] = responsible;
    body = (
      <>
        <div css={rowCss}>
          {chip(current?.team_id ?? fallback.team, current?.name ?? fallback.name, 'solid')}
        </div>
        <div css={rowCss}>
          <Muted testSubj="investigationResponsibleFallback">
            {service
              ? i18n.translate('xpack.agenticInvestigations.routing.fallbackLine', {
                  defaultMessage: 'Routed to fallback: {team} · {service} has no confirmed owner',
                  values: { team: current?.name ?? fallback.name, service },
                })
              : i18n.translate('xpack.agenticInvestigations.routing.fallbackLineNoService', {
                  defaultMessage: 'Routed to fallback: {team}',
                  values: { team: current?.name ?? fallback.name },
                })}
          </Muted>
          {service ? setOwnerPicker('investigationResponsibleFallbackSetOwner') : null}
        </div>
      </>
    );
  } else if (state === 'owner_not_confirmed' && suggested.length > 0) {
    const [owner] = suggested;
    body = (
      <>
        <div css={rowCss}>{chip(owner.team, owner.name, 'dashed', `${owner.name}?`)}</div>
        <Muted testSubj="investigationResponsibleSuggestedBy">
          {owner.accepted
            ? i18n.translate('xpack.agenticInvestigations.routing.confirmedLater', {
                defaultMessage:
                  '{team} was confirmed as owner of {service} after this investigation started',
                values: { team: owner.name, service },
              })
            : owner.source
              ? i18n.translate('xpack.agenticInvestigations.routing.sourceSays', {
                  defaultMessage: '{source} says it owns {service}',
                  values: { source: owner.source, service },
                })
              : i18n.translate('xpack.agenticInvestigations.routing.suggestedOwns', {
                  defaultMessage: 'Suggested as owner of {service}',
                  values: { service },
                })}
        </Muted>
        {canSet ? (
          <div css={rowCss}>
            <EuiButtonEmpty
              size="xs"
              flush="left"
              isLoading={isBusy}
              onClick={() => void setResponsible(owner.team, !owner.accepted)}
              data-test-subj="investigationResponsibleConfirm"
            >
              {owner.accepted
                ? i18n.translate('xpack.agenticInvestigations.routing.makeResponsible', {
                    defaultMessage: 'Make responsible',
                  })
                : CONFIRM_OWNER}
            </EuiButtonEmpty>
            {chooseAnother([owner.team])}
          </div>
        ) : null}
      </>
    );
  } else if (state === 'several_suggested' && suggested.length > 0) {
    body = (
      <>
        <Muted>
          {i18n.translate('xpack.agenticInvestigations.routing.severalSuggested', {
            defaultMessage: 'Several teams may own {service}. Pick one:',
            values: { service },
          })}
        </Muted>
        <div css={rowCss}>
          {suggested.map((owner) => (
            <span key={owner.team} css={rowCss}>
              {chip(owner.team, owner.name, 'dashed', `${owner.name}?`)}
              {canSet ? (
                <EuiButtonIcon
                  iconType="check"
                  size="xs"
                  isDisabled={isBusy}
                  aria-label={i18n.translate('xpack.agenticInvestigations.routing.pickOwner', {
                    defaultMessage: 'Confirm {team} as owner',
                    values: { team: owner.name },
                  })}
                  onClick={() => void setResponsible(owner.team, true)}
                  data-test-subj={`investigationResponsiblePick-${owner.team}`}
                />
              ) : null}
            </span>
          ))}
          {chooseAnother(suggested.map(({ team }) => team))}
        </div>
      </>
    );
  } else if (
    state === 'no_owner' ||
    state === 'owner_not_confirmed' ||
    state === 'several_suggested'
  ) {
    body = (
      <div css={rowCss}>
        <Muted testSubj="investigationResponsibleNoOwner">
          {i18n.translate('xpack.agenticInvestigations.routing.noOwner', {
            defaultMessage: '{service} has no owner',
            values: { service },
          })}
        </Muted>
        {setOwnerPicker('investigationResponsibleSetOwner')}
        {provider?.askAgent && service ? (
          <EuiButtonEmpty
            size="xs"
            flush="left"
            iconType="sparkles"
            onClick={() =>
              provider.askAgent!(
                i18n.translate('xpack.agenticInvestigations.routing.askAgentMessage', {
                  defaultMessage: 'Help me find the owner of {service}',
                  values: { service },
                })
              )
            }
            data-test-subj="investigationResponsibleAskAgent"
          >
            {i18n.translate('xpack.agenticInvestigations.routing.askAgent', {
              defaultMessage: 'Help me find the owner',
            })}
          </EuiButtonEmpty>
        ) : null}
      </div>
    );
  } else if (state === 'not_recorded' && service) {
    body = (
      <div css={rowCss}>
        <Muted testSubj="investigationResponsibleNotRecorded">
          {i18n.translate('xpack.agenticInvestigations.routing.notRecorded', {
            defaultMessage: "{service} isn't a known service",
            values: { service },
          })}
        </Muted>
        {canManage && provider?.addService ? (
          <EuiButtonEmpty
            size="xs"
            flush="left"
            isLoading={isBusy}
            onClick={() => void run(() => provider.addService!(service))}
            data-test-subj="investigationResponsibleAddService"
          >
            {i18n.translate('xpack.agenticInvestigations.routing.addService', {
              defaultMessage: 'Add it',
            })}
          </EuiButtonEmpty>
        ) : null}
      </div>
    );
  } else {
    body = (
      <div css={rowCss}>
        <Muted testSubj="investigationResponsibleNone">
          {i18n.translate('xpack.agenticInvestigations.routing.none', {
            defaultMessage: 'No team yet',
          })}
        </Muted>
        {canSet ? (
          <TeamPickerButton
            label={i18n.translate('xpack.agenticInvestigations.routing.chooseTeam', {
              defaultMessage: 'Choose a team',
            })}
            teams={teams}
            onPick={(team) => void setResponsible(team, false)}
            testSubj="investigationResponsibleChoose"
            isDisabled={isBusy}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div
      css={css`
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-inline-size: 0;
      `}
      data-test-subj={`investigationResponsible-${state}`}
    >
      {body}
      {handover ? (
        <div css={rowCss} data-test-subj="investigationHandover">
          <EuiText size="xs">
            {i18n.translate('xpack.agenticInvestigations.routing.handover', {
              defaultMessage:
                'Cause looks like {service}, owned by {team}. Make {team} responsible?',
              values: { service: handover.service, team: handover.name },
            })}
          </EuiText>
          {canManage && provider?.decideHandover ? (
            <>
              <EuiButtonIcon
                iconType="check"
                size="xs"
                isDisabled={isBusy}
                aria-label={i18n.translate('xpack.agenticInvestigations.routing.handoverAccept', {
                  defaultMessage: 'Make {team} responsible',
                  values: { team: handover.name },
                })}
                onClick={() => void run(() => provider.decideHandover!(conversationId, true))}
                data-test-subj="investigationHandoverAccept"
              />
              <EuiButtonIcon
                iconType="cross"
                size="xs"
                color="text"
                isDisabled={isBusy}
                aria-label={i18n.translate('xpack.agenticInvestigations.routing.handoverDecline', {
                  defaultMessage: 'Keep the current team',
                })}
                onClick={() => void run(() => provider.decideHandover!(conversationId, false))}
                data-test-subj="investigationHandoverDecline"
              />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

/** Why an affected team is there, for its tooltip. */
export const affectedWhy = (role: InvestigationTeamRole, alerted?: string): string => {
  if (role.was_responsible_until) {
    return i18n.translate('xpack.agenticInvestigations.routing.affected.wasResponsible', {
      defaultMessage: 'Was responsible until {time}',
      values: { time: new Date(role.was_responsible_until).toLocaleString() },
    });
  }
  if (role.service && alerted) {
    return i18n.translate('xpack.agenticInvestigations.routing.affected.impactOf', {
      defaultMessage: "Owns {service}, impacted by {alerted} · from the investigation's findings",
      values: { service: role.service, alerted },
    });
  }
  return role.service
    ? i18n.translate('xpack.agenticInvestigations.routing.affected.impact', {
        defaultMessage: "Owns {service}, impacted · from the investigation's findings",
        values: { service: role.service },
      })
    : i18n.translate('xpack.agenticInvestigations.routing.affected.findings', {
        defaultMessage: "From the investigation's findings",
      });
};

/** Affected teams: small plain chips for information, the reason on hover, no actions. */
export const InvestigationAffectedBlock: React.FC<{ routing: InvestigationRoutingView }> = ({
  routing,
}) => {
  const open = useOpenOwnershipObject();
  if (routing.affected.length === 0) {
    return null;
  }
  return (
    <div css={rowCss} data-test-subj="investigationAffectedBlock">
      {routing.affected.map((role) => (
        <EntityChip
          key={role.team_id}
          name={role.name}
          variant="small"
          tooltip={affectedWhy(role, routing.service)}
          testSubj={`investigationAffected-${role.team_id}`}
          onOpen={() => open({ kind: 'team', id: role.team_id })}
          openAriaLabel={i18n.translate('xpack.agenticInvestigations.routing.openTeam', {
            defaultMessage: 'Open team {team}',
            values: { team: role.name },
          })}
        />
      ))}
    </div>
  );
};

/** "A, B and C". */
const joinNames = (nodes: React.ReactNode[]): React.ReactNode[] =>
  nodes.flatMap((node, index) =>
    index === 0
      ? [node]
      : index === nodes.length - 1
        ? [
            i18n.translate('xpack.agenticInvestigations.routing.and', { defaultMessage: ' and ' }),
            node,
          ]
        : [', ', node]
  );

/**
 * Who's involved, in plain sentences, at the top of the Overview tab: who is responsible and why,
 * and who is affected and why. Teams and services open their own flyouts.
 */
export const WhoIsInvolved: React.FC<{ conversationId: string }> = ({ conversationId }) => {
  const { data: routing } = useInvestigationRouting(conversationId);
  const open = useOpenOwnershipObject();
  if (!routing) {
    return null;
  }
  const teamLink = (id: string, name: string) => (
    <EuiLink key={id} onClick={() => open({ kind: 'team', id })} data-test-subj={`whoTeam-${id}`}>
      {name}
    </EuiLink>
  );
  const serviceLink = (name: string) => (
    <EuiLink
      key={name}
      onClick={() => open({ kind: 'service', id: name })}
      data-test-subj={`whoService-${name}`}
    >
      {name}
    </EuiLink>
  );

  const responsibleLines = routing.responsible.map((role) => {
    const team = teamLink(role.team_id, role.name);
    const service = role.service ?? routing.service;
    if (role.reason === 'alerted_on' && service) {
      return (
        <>
          {team}
          {i18n.translate('xpack.agenticInvestigations.who.alertedOn.before', {
            defaultMessage: ' is responsible because the alert fired on ',
          })}
          {serviceLink(service)}
          {i18n.translate('xpack.agenticInvestigations.who.alertedOn.after', {
            defaultMessage: ', which they own.',
          })}
        </>
      );
    }
    if (role.reason === 'likely_cause' && service) {
      return (
        <>
          {team}
          {i18n.translate('xpack.agenticInvestigations.who.cause.before', {
            defaultMessage: ' is responsible because the cause looks like ',
          })}
          {serviceLink(service)}
          {i18n.translate('xpack.agenticInvestigations.who.cause.after', {
            defaultMessage: ', which they own.',
          })}
        </>
      );
    }
    if (role.reason === 'fallback') {
      return (
        <>
          {team}
          {i18n.translate('xpack.agenticInvestigations.who.fallback', {
            defaultMessage:
              ' is responsible as the fallback team: nobody has confirmed an owner of ',
          })}
          {service ? serviceLink(service) : null}
          {'.'}
        </>
      );
    }
    return (
      <>
        {team}
        {role.set_by_user
          ? i18n.translate('xpack.agenticInvestigations.who.chosenBy', {
              defaultMessage: ' is responsible: {user} chose them.',
              values: { user: role.set_by_user },
            })
          : i18n.translate('xpack.agenticInvestigations.who.chosen', {
              defaultMessage: ' is responsible: a person chose them.',
            })}
      </>
    );
  });
  if (routing.responsible.length === 0) {
    responsibleLines.push(
      routing.service ? (
        <>
          {i18n.translate('xpack.agenticInvestigations.who.nobody.before', {
            defaultMessage: 'Nobody is responsible yet: nobody has confirmed an owner of ',
          })}
          {serviceLink(routing.service)}
          {'.'}
        </>
      ) : (
        <>
          {i18n.translate('xpack.agenticInvestigations.who.nobody', {
            defaultMessage: 'Nobody is responsible yet.',
          })}
        </>
      )
    );
  }

  const affected = routing.affected;
  const affectedServices = [
    ...new Set(affected.map(({ service }) => service).filter(Boolean) as string[]),
  ];

  return (
    <div
      css={css`
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-block-end: 12px;
      `}
      data-test-subj="investigationWhoIsInvolved"
    >
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.agenticInvestigations.who.title', {
            defaultMessage: "Who's involved",
          })}
        </h3>
      </EuiTitle>
      {responsibleLines.map((line, index) => (
        <EuiText size="s" key={`r${index}`} data-test-subj="whoResponsibleLine">
          {line}
        </EuiText>
      ))}
      {affected.length > 0 ? (
        <EuiText size="s" data-test-subj="whoAffectedLine">
          {joinNames(affected.map(({ team_id: id, name }) => teamLink(id, name)))}
          {affected.length === 1
            ? i18n.translate('xpack.agenticInvestigations.who.affectedOne', {
                defaultMessage: ' is affected',
              })
            : i18n.translate('xpack.agenticInvestigations.who.affectedMany', {
                defaultMessage: ' are affected',
              })}
          {affectedServices.length > 0 ? (
            <>
              {i18n.translate('xpack.agenticInvestigations.who.because', {
                defaultMessage: ' because ',
              })}
              {joinNames(affectedServices.map(serviceLink))}
              {affectedServices.length === 1
                ? i18n.translate('xpack.agenticInvestigations.who.wasImpacted', {
                    defaultMessage: ' was impacted',
                  })
                : i18n.translate('xpack.agenticInvestigations.who.wereImpacted', {
                    defaultMessage: ' were impacted',
                  })}
            </>
          ) : null}
          {i18n.translate('xpack.agenticInvestigations.who.fromFindings', {
            defaultMessage: " (from the investigation's findings).",
          })}
        </EuiText>
      ) : null}
      {affected.some(({ was_responsible_until: until }) => until)
        ? affected
            .filter(({ was_responsible_until: until }) => until)
            .map(({ team_id: id, name, was_responsible_until: until }) => (
              <EuiText size="xs" color="subdued" key={`w${id}`}>
                {name}{' '}
                {i18n.translate('xpack.agenticInvestigations.who.wasResponsible', {
                  defaultMessage: 'was responsible until',
                })}{' '}
                {new Date(until!).toLocaleString()}
              </EuiText>
            ))
        : null}
    </div>
  );
};
