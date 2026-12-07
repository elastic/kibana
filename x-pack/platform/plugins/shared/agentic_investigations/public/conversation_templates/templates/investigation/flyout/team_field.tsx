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
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiRadioGroup,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useSetInvestigationTeam } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { investigationQueryKeys } from '../../../../investigations/query_keys';
import {
  getTeamProvider,
  refreshTeams,
  useTeamList,
  useTeamName,
} from '../../../../investigations/team_provider';

type Scope = 'investigation' | 'always';

/**
 * The owning team of an investigation. It says where the team came from, and changing it asks
 * whether that is just for this investigation or always (the service's owner changes, so the next
 * investigation on it is right too). A person's choice is never overridden automatically.
 */
export const InvestigationTeamField: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const canManage = useCanManageInvestigations();
  const { data } = useInvestigation(conversationId);
  const { mutateAsync, isLoading } = useSetInvestigationTeam();
  const { teams } = useTeamList();
  const [isChanging, setIsChanging] = useState(false);
  const [pick, setPick] = useState('');
  const [scope, setScope] = useState<Scope>('investigation');
  const [chosenService, setChosenService] = useState<string>();

  const metadata = data?.metadata;
  const team = metadata?.team;
  const teamName = useTeamName(team);
  const handoverName = useTeamName(metadata?.handover_team);
  const provider = getTeamProvider();
  // The service "always" is about: the one that gives the investigation its current team, else the
  // alerted one. A person can pick another when the investigation concerns several.
  const investigationServices = metadata?.services ?? [];
  const currentOwnerServices = new Set(teams.find((t) => t.slug === team)?.services ?? []);
  const defaultService =
    investigationServices.find((s) => currentOwnerServices.has(s)) ?? investigationServices[0];
  const service =
    chosenService && investigationServices.includes(chosenService) ? chosenService : defaultService;

  const refresh = async () => {
    refreshTeams();
    await queryClient.invalidateQueries({ queryKey: investigationQueryKeys.all });
  };

  const fail = (error: unknown) =>
    notifications.toasts.addDanger({
      title: i18n.translate('xpack.agenticInvestigations.team.updateError', {
        defaultMessage: 'Could not change the team',
      }),
      text: (error as { body?: { message?: string } })?.body?.message,
    });

  const save = async (nextTeam: string, nextScope: Scope) => {
    try {
      if (nextScope === 'always' && service && provider) {
        await provider.setServiceOwner(service, nextTeam);
      } else {
        await mutateAsync({ investigationId: conversationId, body: { team: nextTeam } });
      }
      await refresh();
      setIsChanging(false);
    } catch (error) {
      fail(error);
    }
  };

  const reset = async () => {
    try {
      await mutateAsync({
        investigationId: conversationId,
        body: { team: null, automatic: true },
      });
      // The ownership records decide again, for this investigation's services.
      if (provider) {
        await provider.applyOwnership(metadata?.services);
      }
      await refresh();
    } catch (error) {
      fail(error);
    }
  };

  if (!metadata || (!team && !canManage && !metadata.handover_team)) {
    return null;
  }

  const options = [{ value: '', text: '' }, ...teams.map((t) => ({ value: t.slug, text: t.name }))];
  const pickedName = teams.find((t) => t.slug === pick)?.name ?? pick;

  return (
    <div
      data-test-subj="investigationTeamField"
      css={css`
        margin-bottom: 24px;
      `}
    >
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.agenticInvestigations.team.title', { defaultMessage: 'Team' })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        {team ? (
          <>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={metadata.team_source}>
                <EuiText size="s" data-test-subj="investigationTeamName">
                  {provider?.getTeamUrl ? (
                    <EuiLink href={provider.getTeamUrl(team)}>
                      <strong>{teamName}</strong>
                    </EuiLink>
                  ) : (
                    <strong>{teamName}</strong>
                  )}
                </EuiText>
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              {metadata.team_status === 'suggested' ? (
                <EuiBadge
                  color="hollow"
                  css={css`
                    border-style: dashed;
                  `}
                >
                  {i18n.translate('xpack.agenticInvestigations.team.suggested', {
                    defaultMessage: 'Suggested',
                  })}
                </EuiBadge>
              ) : (
                <EuiBadge color="success">
                  {i18n.translate('xpack.agenticInvestigations.team.confirmed', {
                    defaultMessage: 'Confirmed',
                  })}
                </EuiBadge>
              )}
            </EuiFlexItem>
            {canManage && metadata.team_status === 'suggested' ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="check"
                  isLoading={isLoading}
                  onClick={() => void save(team, 'investigation')}
                  data-test-subj="investigationTeamAccept"
                >
                  {i18n.translate('xpack.agenticInvestigations.team.accept', {
                    defaultMessage: 'Accept',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
          </>
        ) : (
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.agenticInvestigations.team.none', {
                defaultMessage: 'No team',
              })}
            </EuiText>
          </EuiFlexItem>
        )}
        {canManage && provider && !isChanging ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="pencil"
              onClick={() => setIsChanging(true)}
              data-test-subj="investigationTeamChange"
            >
              {i18n.translate('xpack.agenticInvestigations.team.change', {
                defaultMessage: 'Change',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
        {canManage && metadata.team_set_by_person ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              onClick={() => void reset()}
              data-test-subj="investigationTeamReset"
            >
              {i18n.translate('xpack.agenticInvestigations.team.reset', {
                defaultMessage: 'Use ownership records',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>

      {isChanging ? (
        <>
          <EuiSpacer size="s" />
          <EuiSelect
            compressed
            fullWidth
            options={options}
            value={pick}
            onChange={(event) => setPick(event.target.value)}
            aria-label={i18n.translate('xpack.agenticInvestigations.team.pickAria', {
              defaultMessage: 'Team',
            })}
            data-test-subj="investigationTeamSelect"
          />
          {pick ? (
            <>
              <EuiSpacer size="s" />
              <EuiRadioGroup
                name={`team-scope-${conversationId}`}
                idSelected={scope}
                onChange={(id) => setScope(id as Scope)}
                options={[
                  {
                    id: 'investigation',
                    label: i18n.translate('xpack.agenticInvestigations.team.justThis', {
                      defaultMessage: 'Just this investigation',
                    }),
                  },
                  {
                    id: 'always',
                    disabled: !service,
                    label: service
                      ? i18n.translate('xpack.agenticInvestigations.team.always', {
                          defaultMessage: 'Always: {service} is owned by {team}',
                          values: { service, team: pickedName },
                        })
                      : i18n.translate('xpack.agenticInvestigations.team.alwaysUnavailable', {
                          defaultMessage: 'Always (this investigation has no service)',
                        }),
                  },
                ]}
              />
              {scope === 'always' && investigationServices.length > 1 ? (
                <>
                  <EuiSpacer size="s" />
                  <EuiSelect
                    compressed
                    fullWidth
                    options={investigationServices.map((s) => ({ value: s, text: s }))}
                    value={service}
                    onChange={(event) => setChosenService(event.target.value)}
                    aria-label={i18n.translate('xpack.agenticInvestigations.team.serviceAria', {
                      defaultMessage: 'Service whose owner changes',
                    })}
                    data-test-subj="investigationTeamServiceSelect"
                  />
                </>
              ) : null}
              <EuiSpacer size="s" />
              <EuiFlexGroup gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    fill
                    isLoading={isLoading}
                    onClick={() => void save(pick, scope)}
                    data-test-subj="investigationTeamSave"
                  >
                    {i18n.translate('xpack.agenticInvestigations.team.save', {
                      defaultMessage: 'Save',
                    })}
                  </EuiButton>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty size="s" onClick={() => setIsChanging(false)}>
                    {i18n.translate('xpack.agenticInvestigations.team.cancel', {
                      defaultMessage: 'Cancel',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </EuiFlexGroup>
            </>
          ) : null}
        </>
      ) : null}

      {canManage && metadata.handover_team && metadata.handover_team !== team ? (
        <>
          <EuiSpacer size="s" />
          <EuiCallOut size="s" announceOnMount={false} data-test-subj="investigationTeamHandover">
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
              <EuiFlexItem>
                {i18n.translate('xpack.agenticInvestigations.team.handover', {
                  defaultMessage: 'The cause looks like it belongs to {team}.',
                  values: { team: handoverName },
                })}
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiLink
                  onClick={() => void save(metadata.handover_team as string, 'investigation')}
                  data-test-subj="investigationTeamHandoverAccept"
                >
                  {i18n.translate('xpack.agenticInvestigations.team.handoverAccept', {
                    defaultMessage: 'Hand over',
                  })}
                </EuiLink>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiCallOut>
        </>
      ) : null}
    </div>
  );
};
