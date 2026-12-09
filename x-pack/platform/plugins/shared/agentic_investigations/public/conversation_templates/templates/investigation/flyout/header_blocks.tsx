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
  EuiPopover,
  EuiSelectable,
  EuiText,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { EntityChip } from './entity_chip';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { useOpenOwnershipObject } from './use_open_ownership_object';
import {
  InvestigationAffectedBlock,
  InvestigationResponsibleBlock,
  useInvestigationRouting,
} from './responsible_blocks';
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

const VISIBLE_CHIPS = 3;

/** The first chips of a group, and the rest in a "+N" popover. */
const ChipOverflow = ({
  chips,
  moreTestSubj,
  moreAriaLabel,
}: {
  chips: React.ReactElement[];
  moreTestSubj: string;
  moreAriaLabel: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const hidden = chips.slice(VISIBLE_CHIPS);
  return (
    <>
      {chips.slice(0, VISIBLE_CHIPS)}
      {hidden.length > 0 ? (
        <EuiPopover
          isOpen={isOpen}
          closePopover={() => setIsOpen(false)}
          button={
            <EuiBadge
              color="hollow"
              onClick={() => setIsOpen((current) => !current)}
              onClickAriaLabel={moreAriaLabel}
              data-test-subj={moreTestSubj}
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
            {hidden}
          </div>
        </EuiPopover>
      ) : null}
    </>
  );
};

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
  const open = useOpenOwnershipObject();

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
      <ChipOverflow
        moreTestSubj="investigationTeamsMore"
        moreAriaLabel={i18n.translate('xpack.agenticInvestigations.teams.moreAria', {
          defaultMessage: 'Show all teams',
        })}
        chips={added.map((slug) => {
          const name = byslug(slug)?.name ?? slug;
          return (
            <EntityChip
              key={slug}
              name={name}
              testSubj={`investigationTeam-${slug}`}
              onOpen={() => open({ kind: 'team', id: slug })}
              openAriaLabel={i18n.translate('xpack.agenticInvestigations.teams.openAria', {
                defaultMessage: 'Open team {team}',
                values: { team: name },
              })}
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
            />
          );
        })}
      />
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

/** The services the investigation concerns, the alerted one first, each opening its flyout. */
export const InvestigationServicesBlock: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const { data } = useInvestigation(conversationId);
  const open = useOpenOwnershipObject();
  const services = data?.metadata.services ?? [];
  if (services.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="investigationServicesEmpty">
        {NO_SERVICES}
      </EuiText>
    );
  }
  return (
    <div css={chipRowCss} data-test-subj="investigationServicesBlock">
      <ChipOverflow
        moreTestSubj="investigationServicesMore"
        moreAriaLabel={i18n.translate('xpack.agenticInvestigations.services.moreAria', {
          defaultMessage: 'Show all services',
        })}
        chips={services.map((service) => (
          <EntityChip
            key={service}
            name={service}
            testSubj={`investigationService-${service}`}
            onOpen={() => open({ kind: 'service', id: service })}
            openAriaLabel={i18n.translate('xpack.agenticInvestigations.services.openAria', {
              defaultMessage: 'Open service {service}',
              values: { service },
            })}
          />
        ))}
      />
    </div>
  );
};

export const TEAMS_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.teams', {
  defaultMessage: 'Teams',
});
export const SERVICES_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.services', {
  defaultMessage: 'Services',
});
export const RESPONSIBLE_TITLE = i18n.translate(
  'xpack.agenticInvestigations.flyout.header.responsible',
  { defaultMessage: 'Responsible' }
);
export const AFFECTED_TITLE = i18n.translate('xpack.agenticInvestigations.flyout.header.affected', {
  defaultMessage: 'Affected (FYI)',
});

/**
 * Teams and Services as one compact line of plain chips for the flyout header, under the title
 * and above the tabs. Wraps rather than scrolls when the flyout is narrow.
 */
export const InvestigationOwnershipMeta: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  // With a provider that knows routing, Responsible and Affected replace the plain team chips.
  const { data: routing } = useInvestigationRouting(conversationId);
  const group = (title: string, subj: string, body: React.ReactNode) => (
    <div
      css={css`
        display: flex;
        align-items: baseline;
        gap: 6px;
        min-inline-size: 0;
        max-inline-size: 100%;
      `}
      data-test-subj={subj}
    >
      <EuiText size="xs" color="subdued">
        {title}
      </EuiText>
      {body}
    </div>
  );
  return (
    <div
      css={css`
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 16px;
      `}
      data-test-subj="investigationOwnershipMeta"
    >
      {routing ? (
        <>
          {group(
            RESPONSIBLE_TITLE,
            'investigationOwnershipResponsible',
            <InvestigationResponsibleBlock conversationId={conversationId} routing={routing} />
          )}
          {routing.affected.length > 0
            ? group(
                AFFECTED_TITLE,
                'investigationOwnershipAffected',
                <InvestigationAffectedBlock routing={routing} />
              )
            : null}
        </>
      ) : (
        group(
          TEAMS_TITLE,
          'investigationOwnershipTeams',
          <InvestigationTeamsBlock conversationId={conversationId} />
        )
      )}
      {group(
        SERVICES_TITLE,
        'investigationOwnershipServices',
        <InvestigationServicesBlock conversationId={conversationId} />
      )}
    </div>
  );
};
