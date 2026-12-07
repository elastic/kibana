/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiSelectable,
  EuiText,
  EuiTitle,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { ActionBadge } from './action_badge';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { investigationTeams, type InvestigationMetadata } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useSetInvestigationTeam } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import {
  getTeamProvider,
  useTeamList,
  type TeamSummary,
} from '../../../../investigations/team_provider';

const EMPTY = '—';

/** The teams a person (or a confirmed owner) put the investigation in, and the ones suggested. */
export const splitTeams = (metadata: InvestigationMetadata | undefined) => {
  if (!metadata) {
    return { added: [], suggested: [] };
  }
  const mainIsSuggestion =
    metadata.team !== undefined &&
    metadata.team_status === 'suggested' &&
    metadata.team_set_by_person !== true;
  const added = investigationTeams(metadata).filter(
    (slug) => !(mainIsSuggestion && slug === metadata.team)
  );
  const removed = new Set(metadata.removed_teams ?? []);
  const suggested = [
    ...new Set([
      ...(mainIsSuggestion && metadata.team ? [metadata.team] : []),
      ...(metadata.team_suggestions ?? []),
    ]),
  ].filter((slug) => !added.includes(slug) && !removed.has(slug));
  return { added, suggested };
};

/** Opens on hover or focus, with a short delay so the pointer can move into the panel. */
const useHoverPopover = () => {
  const [isOpen, setIsOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = () => {
    clearTimeout(timer.current);
    setIsOpen(true);
  };
  const close = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIsOpen(false), 150);
  };
  return { isOpen, open, close, setIsOpen };
};

/** Why a team is suggested: which impacted services it owns, how sure the records are. */
const TeamEvidence = ({
  team,
  slug,
  services,
  teamSource,
}: {
  team: TeamSummary | undefined;
  slug: string;
  services: string[];
  teamSource?: string;
}) => {
  const owned = (team?.owned ?? []).filter((service) => services.includes(service.name));
  const lines: Array<{ key: string; icon: string; text: string }> = [
    ...owned.map((service) => ({
      key: `owns-${service.name}`,
      icon: service.status === 'confirmed' ? 'checkInCircleFilled' : 'questionInCircle',
      text:
        service.status === 'confirmed'
          ? i18n.translate('xpack.agenticInvestigations.teams.evidence.ownsConfirmed', {
              defaultMessage: 'Owns {service} (confirmed)',
              values: { service: service.name },
            })
          : i18n.translate('xpack.agenticInvestigations.teams.evidence.ownsSuggested', {
              defaultMessage: 'Owns {service}, suggested from {source}',
              values: {
                service: service.name,
                source: service.source ?? team?.source ?? 'Nightshift',
              },
            }),
    })),
    ...(team?.aliases ?? []).slice(0, 2).map((alias) => ({
      key: `alias-${alias}`,
      icon: 'tag',
      text: i18n.translate('xpack.agenticInvestigations.teams.evidence.alias', {
        defaultMessage: 'Known as {alias}',
        values: { alias },
      }),
    })),
    ...(teamSource ? [{ key: 'source', icon: 'search', text: teamSource }] : []),
  ];
  return (
    <div
      css={css`
        inline-size: 280px;
      `}
      data-test-subj="investigationTeamEvidence"
    >
      <EuiTitle size="xxs">
        <h4>
          {i18n.translate('xpack.agenticInvestigations.teams.evidence.title', {
            defaultMessage: 'Why {team}?',
            values: { team: team?.name ?? slug },
          })}
        </h4>
      </EuiTitle>
      <EuiHorizontalRule margin="s" />
      {lines.length === 0 ? (
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.agenticInvestigations.teams.evidence.none', {
            defaultMessage: 'No evidence recorded',
          })}
        </EuiText>
      ) : (
        lines.map((line) => (
          <EuiFlexGroup key={line.key} gutterSize="s" responsive={false} alignItems="flexStart">
            <EuiFlexItem grow={false}>
              <EuiIcon type={line.icon} size="s" color="subdued" aria-hidden />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="xs">{line.text}</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ))
      )}
    </div>
  );
};

const SuggestedTeam = ({
  slug,
  team,
  services,
  teamSource,
  canManage,
  onAdd,
  onDismiss,
}: {
  slug: string;
  team: TeamSummary | undefined;
  services: string[];
  teamSource?: string;
  canManage: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) => {
  const { isOpen, open, close, setIsOpen } = useHoverPopover();
  const name = team?.name ?? slug;
  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      ownFocus={false}
      anchorPosition="downLeft"
      panelProps={{ onMouseEnter: open, onMouseLeave: close }}
      button={
        <span onMouseEnter={open} onMouseLeave={close} onFocus={open} onBlur={close}>
          <ActionBadge
            dashed
            testSubj={`investigationSuggestedTeam-${slug}`}
            onClick={canManage ? onAdd : undefined}
            onClickAriaLabel={i18n.translate('xpack.agenticInvestigations.teams.addAria', {
              defaultMessage: 'Add team {team}',
              values: { team: name },
            })}
            onRemove={canManage ? onDismiss : undefined}
            removeAriaLabel={i18n.translate('xpack.agenticInvestigations.teams.dismissAria', {
              defaultMessage: 'Dismiss suggested team {team}',
              values: { team: name },
            })}
          >
            {name}
          </ActionBadge>
        </span>
      }
    >
      <TeamEvidence team={team} slug={slug} services={services} teamSource={teamSource} />
    </EuiPopover>
  );
};

const AddTeamButton = ({
  exclude,
  teams,
  onAdd,
}: {
  exclude: string[];
  teams: TeamSummary[];
  onAdd: (slug: string) => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const options: EuiSelectableOption[] = teams
    .filter((team) => !exclude.includes(team.slug))
    .map((team) => ({ key: team.slug, label: team.name }));
  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      button={
        <EuiButtonIcon
          iconType="plusInCircle"
          size="xs"
          aria-label={i18n.translate('xpack.agenticInvestigations.teams.addButton', {
            defaultMessage: 'Add a team',
          })}
          onClick={() => setIsOpen((current) => !current)}
          data-test-subj="investigationTeamsAdd"
        />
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
            onAdd(chosen.key);
            setIsOpen(false);
          }
        }}
        listProps={{ bordered: false }}
        data-test-subj="investigationTeamsAddSelect"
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

/** The teams the investigation belongs to, and the teams owning its services, to add in a click. */
export const InvestigationTeamsBlock: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const canManage = useCanManageInvestigations() && getTeamProvider() !== undefined;
  const { data } = useInvestigation(conversationId);
  const { teams } = useTeamList();
  const { mutateAsync } = useSetInvestigationTeam();
  const metadata = data?.metadata;
  const { added, suggested } = splitTeams(metadata);
  const services = metadata?.services ?? [];
  const removed = metadata?.removed_teams ?? [];
  const byslug = (slug: string) => teams.find((team) => team.slug === slug);
  const teamUrl = getTeamProvider()?.getTeamUrl;

  const save = async (next: string[], dismissed: string[] = removed) => {
    try {
      await mutateAsync({
        investigationId: conversationId,
        body: { team: next[0] ?? null, teams: next, removed_teams: dismissed },
      });
      await queryClient.invalidateQueries({ queryKey: investigationQueryKeys.all });
    } catch (e) {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.agenticInvestigations.teams.saveError', {
          defaultMessage: 'Could not change the teams',
        }),
        text: (e as { body?: { message?: string } })?.body?.message,
      });
    }
  };

  return (
    <EuiFlexGroup
      gutterSize="xs"
      wrap
      responsive={false}
      alignItems="center"
      data-test-subj="investigationTeamsBlock"
    >
      {added.map((slug) => {
        const name = byslug(slug)?.name ?? slug;
        return (
          <EuiFlexItem grow={false} key={slug}>
            <ActionBadge
              testSubj={`investigationTeam-${slug}`}
              onRemove={
                canManage ? () => void save(added.filter((other) => other !== slug)) : undefined
              }
              removeAriaLabel={i18n.translate('xpack.agenticInvestigations.teams.removeAria', {
                defaultMessage: 'Remove team {team}',
                values: { team: name },
              })}
            >
              {teamUrl ? <EuiLink href={teamUrl(slug)}>{name}</EuiLink> : name}
            </ActionBadge>
          </EuiFlexItem>
        );
      })}
      {suggested.map((slug) => (
        <EuiFlexItem grow={false} key={slug}>
          <SuggestedTeam
            slug={slug}
            team={byslug(slug)}
            services={services}
            teamSource={slug === metadata?.team ? metadata?.team_source : undefined}
            canManage={canManage}
            onAdd={() => void save([...added, slug])}
            onDismiss={() => void save(added, [...removed, slug])}
          />
        </EuiFlexItem>
      ))}
      {canManage ? (
        <EuiFlexItem grow={false}>
          <AddTeamButton
            exclude={added}
            teams={teams}
            onAdd={(slug) => void save([...added, slug])}
          />
        </EuiFlexItem>
      ) : added.length === 0 && suggested.length === 0 ? (
        <EuiText size="s">{EMPTY}</EuiText>
      ) : null}
    </EuiFlexGroup>
  );
};

const VISIBLE_SERVICES = 3;

/** The services the investigation concerns, the alerted one first, each linked to its entry. */
export const InvestigationServicesBlock: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const { data } = useInvestigation(conversationId);
  const [isOpen, setIsOpen] = useState(false);
  const services = data?.metadata.services ?? [];
  const serviceUrl = getTeamProvider()?.getServiceUrl;
  if (services.length === 0) {
    return <EuiText size="s">{EMPTY}</EuiText>;
  }
  const badge = (service: string) => (
    <EuiBadge color="hollow" key={service} data-test-subj={`investigationService-${service}`}>
      {serviceUrl ? <EuiLink href={serviceUrl(service)}>{service}</EuiLink> : service}
    </EuiBadge>
  );
  const hidden = services.slice(VISIBLE_SERVICES);
  return (
    <EuiFlexGroup
      gutterSize="xs"
      wrap
      responsive={false}
      alignItems="center"
      data-test-subj="investigationServicesBlock"
    >
      {services.slice(0, VISIBLE_SERVICES).map((service) => (
        <EuiFlexItem grow={false} key={service}>
          {badge(service)}
        </EuiFlexItem>
      ))}
      {hidden.length > 0 ? (
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={isOpen}
            closePopover={() => setIsOpen(false)}
            button={
              <EuiBadge
                color="hollow"
                onClick={() => setIsOpen((current) => !current)}
                onClickAriaLabel={i18n.translate('xpack.agenticInvestigations.services.moreAria', {
                  defaultMessage: 'Show all services',
                })}
                data-test-subj="investigationServicesMore"
              >
                {`+${hidden.length}`}
              </EuiBadge>
            }
          >
            <EuiFlexGroup gutterSize="xs" wrap responsive={false} style={{ maxWidth: 280 }}>
              {hidden.map((service) => (
                <EuiFlexItem grow={false} key={service}>
                  {badge(service)}
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          </EuiPopover>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
