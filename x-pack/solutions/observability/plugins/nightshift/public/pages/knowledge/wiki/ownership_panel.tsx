/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import React, { useMemo, useState } from 'react';
import { ServiceLink } from '../../../components/ui/service_link';
import { TeamLink } from '../../../components/ui/team_link';
import { useOwnershipActions, useTeams } from '../../../data/ownership/use_ownership';

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const StatusBadge = ({
  status,
}: {
  status: 'suggested' | 'confirmed';
  team?: string;
  service?: string;
}) =>
  status === 'confirmed' ? (
    <EuiBadge color="success">
      {i18n.translate('xpack.nightshift.ownership.confirmed', { defaultMessage: 'Confirmed' })}
    </EuiBadge>
  ) : (
    <EuiBadge
      color="hollow"
      css={{ borderStyle: 'dashed' }}
      data-test-subj="nightshiftSuggestedBadge"
    >
      {i18n.translate('xpack.nightshift.ownership.suggested', { defaultMessage: 'Discovered' })}
    </EuiBadge>
  );

const History = ({ team }: { team: Team }) =>
  team.history.length === 0 ? null : (
    <EuiAccordion
      id={`ownership-history-${team.slug}`}
      buttonContent={i18n.translate('xpack.nightshift.ownership.history', {
        defaultMessage: 'History',
      })}
      paddingSize="s"
    >
      {team.history.slice(0, 10).map((entry) => (
        <EuiText size="xs" color="subdued" key={`${entry.at}-${entry.change}`}>
          {new Date(entry.at).toLocaleString()} · {entry.by} {entry.change}
        </EuiText>
      ))}
    </EuiAccordion>
  );

/**
 * What a team owns, with the controls to correct it: confirm the team, confirm or remove each
 * service, add services, and change how the team is reached. This is the source of truth; the
 * wiki text for a team is only a description of it.
 */
export const TeamOwnershipPanel = ({ team, canManage }: { team: Team; canManage: boolean }) => {
  const { euiTheme } = useEuiTheme();
  const { data } = useTeams();
  const { updateTeam, setServiceOwner, confirmService, removeService } = useOwnershipActions();
  const [isAdding, setIsAdding] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [reachedVia, setReachedVia] = useState(team.reached_via ?? '');
  const [slackChannel, setSlackChannel] = useState(team.destinations?.slack_channel ?? '');
  const [routingKey, setRoutingKey] = useState(team.destinations?.pagerduty_routing_key ?? '');
  const [aliases, setAliases] = useState(team.aliases.join(', '));

  // Services other teams hold, offered so a service can be moved here from its current owner.
  const options = useMemo<Array<EuiComboBoxOptionOption<string>>>(
    () =>
      (data?.teams ?? [])
        .filter((other) => other.slug !== team.slug)
        .flatMap((other) =>
          other.services.map((service) => ({
            label: service.name,
            key: `${other.slug}:${service.name}`,
            append: (
              <EuiText size="xs" color="subdued">
                {other.name}
              </EuiText>
            ),
          }))
        ),
    [data?.teams, team.slug]
  );

  const addService = (name: string) => {
    if (!name.trim() || team.services.some((s) => sameName(s.name, name))) {
      return;
    }
    setServiceOwner.mutate({ service: name.trim(), team: team.slug });
    setIsAdding(false);
  };

  return (
    <div data-test-subj="nightshiftTeamOwnershipPanel">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <StatusBadge status={team.status} team={team.slug} />
        </EuiFlexItem>
        {team.source ? (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.nightshift.ownership.from', {
                defaultMessage: 'from {source}',
                values: { source: team.source },
              })}
            </EuiText>
          </EuiFlexItem>
        ) : null}
        {canManage && team.status === 'suggested' ? (
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              isLoading={updateTeam.isLoading}
              onClick={() => updateTeam.mutate({ slug: team.slug, body: { status: 'confirmed' } })}
              data-test-subj="nightshiftTeamConfirm"
            >
              {i18n.translate('xpack.nightshift.ownership.confirmTeam', {
                defaultMessage: 'Confirm team',
              })}
            </EuiButton>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>

      <EuiSpacer size="l" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.nightshift.ownership.ownedServices', {
                defaultMessage: 'Owned services',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        {canManage && !isAdding ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="plus"
              onClick={() => setIsAdding(true)}
              data-test-subj="nightshiftTeamAddService"
            >
              {i18n.translate('xpack.nightshift.ownership.addService', {
                defaultMessage: 'Add service',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {isAdding ? (
        <>
          <EuiSpacer size="s" />
          <EuiComboBox<string>
            autoFocus
            fullWidth
            compressed
            singleSelection={{ asPlainText: true }}
            aria-label={i18n.translate('xpack.nightshift.ownership.serviceName', {
              defaultMessage: 'Service name',
            })}
            placeholder={i18n.translate('xpack.nightshift.ownership.serviceNamePlaceholder', {
              defaultMessage: 'Service name',
            })}
            options={options}
            selectedOptions={[]}
            onChange={([chosen]) => chosen && addService(chosen.label)}
            onCreateOption={addService}
            onBlur={() => setIsAdding(false)}
            data-test-subj="nightshiftTeamServiceInput"
          />
        </>
      ) : null}
      <EuiSpacer size="s" />
      {team.services.length === 0 ? (
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.nightshift.ownership.noServices', {
            defaultMessage: 'No services yet',
          })}
        </EuiText>
      ) : (
        team.services.map((service) => (
          <EuiFlexGroup
            key={service.name}
            gutterSize="s"
            alignItems="center"
            responsive={false}
            css={css`
              padding: ${euiTheme.size.xs} 0;
              border-bottom: ${euiTheme.border.thin};
            `}
            data-test-subj={`nightshiftTeamService-${service.name}`}
          >
            <EuiFlexItem>
              <ServiceLink service={service.name} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <StatusBadge status={service.status} team={team.slug} service={service.name} />
            </EuiFlexItem>
            {canManage ? (
              <>
                <EuiFlexItem grow={false}>
                  {service.status === 'suggested' ? (
                    <EuiButtonIcon
                      iconType="check"
                      color="success"
                      aria-label={i18n.translate('xpack.nightshift.ownership.confirmAria', {
                        defaultMessage: 'Confirm {service}',
                        values: { service: service.name },
                      })}
                      onClick={() =>
                        confirmService.mutate({ team: team.slug, service: service.name })
                      }
                    />
                  ) : null}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonIcon
                    iconType="cross"
                    color="danger"
                    aria-label={i18n.translate('xpack.nightshift.ownership.removeAria', {
                      defaultMessage: 'Remove {service}',
                      values: { service: service.name },
                    })}
                    onClick={() => removeService.mutate({ team: team.slug, service: service.name })}
                  />
                </EuiFlexItem>
              </>
            ) : null}
          </EuiFlexGroup>
        ))
      )}

      <EuiSpacer size="l" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.nightshift.ownership.details', {
                defaultMessage: 'Details',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        {canManage && !isEditing ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="s" iconType="pencil" onClick={() => setIsEditing(true)}>
              {i18n.translate('xpack.nightshift.ownership.edit', { defaultMessage: 'Edit' })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {isEditing ? (
        <>
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.ownership.reachedVia', {
              defaultMessage: 'Reached through',
            })}
          >
            <EuiFieldText
              fullWidth
              compressed
              value={reachedVia}
              onChange={(event) => setReachedVia(event.target.value)}
            />
          </EuiFormRow>
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.ownership.aliases', {
              defaultMessage: 'Also known as',
            })}
          >
            <EuiFieldText
              fullWidth
              compressed
              value={aliases}
              onChange={(event) => setAliases(event.target.value)}
            />
          </EuiFormRow>
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.ownership.slackChannel', {
              defaultMessage: 'Slack channel',
            })}
          >
            <EuiFieldText
              fullWidth
              compressed
              placeholder="#team-oncall"
              value={slackChannel}
              onChange={(event) => setSlackChannel(event.target.value)}
              data-test-subj="nightshiftTeamSlackChannel"
            />
          </EuiFormRow>
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.ownership.pagerdutyKey', {
              defaultMessage: 'PagerDuty routing key',
            })}
          >
            <EuiFieldText
              fullWidth
              compressed
              value={routingKey}
              onChange={(event) => setRoutingKey(event.target.value)}
              data-test-subj="nightshiftTeamPagerDutyKey"
            />
          </EuiFormRow>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                isLoading={updateTeam.isLoading}
                onClick={async () => {
                  await updateTeam.mutateAsync({
                    slug: team.slug,
                    body: {
                      reached_via: reachedVia,
                      destinations: {
                        slack_channel: slackChannel,
                        pagerduty_routing_key: routingKey,
                      },
                      aliases: aliases
                        .split(',')
                        .map((alias) => alias.trim())
                        .filter(Boolean),
                    },
                  });
                  setIsEditing(false);
                }}
              >
                {i18n.translate('xpack.nightshift.ownership.save', { defaultMessage: 'Save' })}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" onClick={() => setIsEditing(false)}>
                {i18n.translate('xpack.nightshift.ownership.cancel', { defaultMessage: 'Cancel' })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      ) : (
        <>
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.ownership.reachedVia', {
                defaultMessage: 'Reached through',
              })}
              :
            </strong>{' '}
            {team.reached_via || '—'}
          </EuiText>
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.ownership.aliases', {
                defaultMessage: 'Also known as',
              })}
              :
            </strong>{' '}
            {team.aliases.length ? team.aliases.join(', ') : '—'}
          </EuiText>
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.ownership.slackChannel', {
                defaultMessage: 'Slack channel',
              })}
              :
            </strong>{' '}
            {team.destinations?.slack_channel || '—'}
          </EuiText>
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.ownership.pagerdutyKey', {
                defaultMessage: 'PagerDuty routing key',
              })}
              :
            </strong>{' '}
            {team.destinations?.pagerduty_routing_key ? 'set' : '—'}
          </EuiText>
        </>
      )}
      <EuiSpacer size="m" />
      <History team={team} />
    </div>
  );
};

/** Who owns one service, with the controls to confirm that owner or pick a different one. */
export const ServiceOwnerPanel = ({
  service,
  canManage,
}: {
  service: string;
  canManage: boolean;
}) => {
  const { data } = useTeams();
  const { setServiceOwner, confirmService } = useOwnershipActions();
  const [isChanging, setIsChanging] = useState(false);

  const teams = data?.teams ?? [];
  const owners = teams.flatMap((team) =>
    team.services.filter((s) => sameName(s.name, service)).map((s) => ({ team, status: s.status }))
  );
  const options = teams.map((team) => ({ label: team.name, key: team.slug }));

  return (
    <div data-test-subj="nightshiftServiceOwnerPanel">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.ownership.owner', { defaultMessage: 'Owner' })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        {owners.length === 0 ? (
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.ownership.noOwner', {
                defaultMessage: 'No owner yet',
              })}
            </EuiText>
          </EuiFlexItem>
        ) : (
          owners.map(({ team, status }) => (
            <React.Fragment key={team.slug}>
              <EuiFlexItem grow={false}>
                <TeamLink slug={team.slug} name={team.name} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <StatusBadge status={status} team={team.slug} service={service} />
              </EuiFlexItem>
              {canManage && status === 'suggested' ? (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="xs"
                    iconType="check"
                    onClick={() => confirmService.mutate({ team: team.slug, service })}
                    data-test-subj="nightshiftServiceOwnerConfirm"
                  >
                    {i18n.translate('xpack.nightshift.ownership.confirm', {
                      defaultMessage: 'Confirm',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              ) : null}
            </React.Fragment>
          ))
        )}
        {canManage && !isChanging ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="pencil"
              onClick={() => setIsChanging(true)}
              data-test-subj="nightshiftServiceOwnerChange"
            >
              {i18n.translate('xpack.nightshift.ownership.changeOwner', {
                defaultMessage: 'Change owner',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {isChanging ? (
        <>
          <EuiSpacer size="s" />
          <EuiComboBox<string>
            autoFocus
            fullWidth
            compressed
            singleSelection={{ asPlainText: true }}
            aria-label={i18n.translate('xpack.nightshift.ownership.pickTeam', {
              defaultMessage: 'Team',
            })}
            placeholder={i18n.translate('xpack.nightshift.ownership.pickTeamPlaceholder', {
              defaultMessage: 'Choose a team',
            })}
            options={options}
            selectedOptions={[]}
            onChange={([chosen]) => {
              if (chosen?.key) {
                setServiceOwner.mutate({ service, team: chosen.key });
              }
              setIsChanging(false);
            }}
            onBlur={() => setIsChanging(false)}
            data-test-subj="nightshiftServiceOwnerInput"
          />
        </>
      ) : null}
    </div>
  );
};
