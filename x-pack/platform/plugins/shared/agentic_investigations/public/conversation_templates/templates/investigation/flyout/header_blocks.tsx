/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiLink,
  EuiPanel,
  EuiPopover,
  EuiSelectable,
  EuiText,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { EntityChip } from './entity_chip';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { investigationTeams } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useSetInvestigationTeam } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import {
  getTeamProvider,
  useTeamList,
  type TeamSummary,
} from '../../../../investigations/team_provider';

/** Chips wrap in a row that never outgrows its column; the add button is its last item. */
const chipRowCss = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-inline-size: 0;
  max-inline-size: 100%;
`;

const NO_TEAM = i18n.translate('xpack.agenticInvestigations.teams.empty', {
  defaultMessage: 'No team yet',
});
const NO_SERVICES = i18n.translate('xpack.agenticInvestigations.services.empty', {
  defaultMessage: 'No services found',
});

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
          iconType="plusCircle"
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

/** The teams the investigation belongs to, as plain chips, with a button to add another. */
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
  const removed = metadata?.removed_teams ?? [];
  const added = metadata
    ? investigationTeams(metadata).filter((slug) => !removed.includes(slug))
    : [];
  const byslug = (slug: string) => teams.find((team) => team.slug === slug);
  const teamUrl = getTeamProvider()?.getTeamUrl;

  // A team a person removes is remembered, so the owner records do not add it back.
  const save = async (next: string[], dismissed: string[]) => {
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
    <div css={chipRowCss} data-test-subj="investigationTeamsBlock">
      {added.map((slug) => {
        const name = byslug(slug)?.name ?? slug;
        return (
          <EntityChip
            key={slug}
            name={name}
            testSubj={`investigationTeam-${slug}`}
            onRemove={
              canManage
                ? () =>
                    void save(
                      added.filter((other) => other !== slug),
                      [...new Set([...removed, slug])]
                    )
                : undefined
            }
            removeAriaLabel={i18n.translate('xpack.agenticInvestigations.teams.removeAria', {
              defaultMessage: 'Remove team {team}',
              values: { team: name },
            })}
          >
            {teamUrl ? <EuiLink href={teamUrl(slug)}>{name}</EuiLink> : name}
          </EntityChip>
        );
      })}
      {added.length === 0 ? (
        <EuiText size="s" color="subdued" data-test-subj="investigationTeamsEmpty">
          {NO_TEAM}
        </EuiText>
      ) : null}
      {canManage ? (
        <AddTeamButton
          exclude={added}
          teams={teams}
          onAdd={(slug) =>
            void save(
              [...added, slug],
              removed.filter((other) => other !== slug)
            )
          }
        />
      ) : null}
    </div>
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
    return (
      <EuiText size="s" color="subdued" data-test-subj="investigationServicesEmpty">
        {NO_SERVICES}
      </EuiText>
    );
  }
  const chip = (service: string) => (
    <EntityChip key={service} name={service} testSubj={`investigationService-${service}`}>
      {serviceUrl ? <EuiLink href={serviceUrl(service)}>{service}</EuiLink> : service}
    </EntityChip>
  );
  const hidden = services.slice(VISIBLE_SERVICES);
  return (
    <div css={chipRowCss} data-test-subj="investigationServicesBlock">
      {services.slice(0, VISIBLE_SERVICES).map(chip)}
      {hidden.length > 0 ? (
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
          <div
            css={[
              chipRowCss,
              css`
                inline-size: 280px;
              `,
            ]}
          >
            {hidden.map(chip)}
          </div>
        </EuiPopover>
      ) : null}
    </div>
  );
};

export const TEAMS_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.teams', {
  defaultMessage: 'Teams',
});
export const SERVICES_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.services', {
  defaultMessage: 'Impacted services',
});

const CONTAINER = 'investigationOwnership';
const STACK_BELOW = 480;

/**
 * Teams and Impacted services as two equal columns in a bordered row that reads as part of the
 * info blocks above it, stacking to one column when its container is narrow.
 */
export const InvestigationOwnershipRow: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const { euiTheme } = useEuiTheme();
  const cell = css`
    position: relative;
    min-inline-size: 0;
    padding: ${euiTheme.size.m};
  `;
  const grid = css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    & > :first-of-type::after {
      content: '';
      position: absolute;
      inset-inline-end: 0;
      inset-block: ${euiTheme.size.base};
      inline-size: ${euiTheme.border.width.thin};
      background-color: ${euiTheme.border.color};
    }
    @container ${CONTAINER} (width < ${STACK_BELOW}px) {
      grid-template-columns: minmax(0, 1fr);
      & > :first-of-type::after {
        inset-inline: ${euiTheme.size.base};
        inset-block: auto 0;
        inline-size: auto;
        block-size: ${euiTheme.border.width.thin};
      }
    }
  `;
  const column = (title: string, subj: string, body: React.ReactNode) => (
    <div css={cell} data-test-subj={subj}>
      <EuiText size="xs" color="subdued">
        {title}
      </EuiText>
      <div
        css={css`
          margin-block-start: ${euiTheme.size.xxs};
          font-size: ${euiTheme.size.m};
        `}
      >
        {body}
      </div>
    </div>
  );
  return (
    <div
      css={css`
        container-type: inline-size;
        container-name: ${CONTAINER};
        margin-block-end: ${euiTheme.size.m};
      `}
    >
      <EuiPanel
        paddingSize="none"
        hasShadow={false}
        hasBorder
        data-test-subj="investigationOwnershipRow"
      >
        <div css={grid} data-test-subj="investigationOwnershipGrid">
          {column(
            TEAMS_TITLE,
            'investigationOwnershipTeams',
            <InvestigationTeamsBlock conversationId={conversationId} />
          )}
          {column(
            SERVICES_TITLE,
            'investigationOwnershipServices',
            <InvestigationServicesBlock conversationId={conversationId} />
          )}
        </div>
      </EuiPanel>
    </div>
  );
};
