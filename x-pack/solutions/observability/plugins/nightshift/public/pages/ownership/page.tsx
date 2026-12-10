/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPageTemplate } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { Route, Routes } from '@kbn/shared-ux-router';
import React, { useMemo, useState } from 'react';
import {
  FOCUS_FLYOUT_PARAM,
  SERVICE_FLYOUT_PARAM,
  TEAM_FLYOUT_PARAM,
} from '../../common/ownership_urls';
import { NightshiftAppHeader, type AppHeaderAction } from '../../components/app_header';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { useKibana } from '../../hooks/use_kibana';
import { agentActionItems } from '../../chat/agent_action_items';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { ApiFlyout } from './api_flyout';
import { MANAGE_SERVICES_PROMPT, MANAGE_TEAMS_PROMPT } from './ask_missing';
import { useUrlParams } from './list_controls';
import { ServiceFormFlyout } from './service_form';
import { ServicesList } from './services_list';
import { TeamFormFlyout } from './team_form';
import { TeamPage } from './team_page';
import { TeamsList } from './teams_list';

/**
 * Teams (`/teams`, `/teams/:id`) and Services (`/services`, flyout `?service=<id>`). The page's
 * actions (Add, Give context, Manage with the API) are in the header, with the forms they open.
 */
export function OwnershipPage({ page }: { page: 'teams' | 'services' }): React.ReactElement {
  const paddingSize = usePageSectionPaddingSize();
  const { application, notifications } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const { createTeam, createService } = useOwnershipApiActions();
  const { set, params } = useUrlParams();
  const [isAdding, setIsAdding] = useState(false);
  // "Create team" in a dropdown elsewhere lands here with ?create=team&name=...
  const createName = params.get('name') ?? undefined;
  const wantsCreate = params.get('create') === (page === 'teams' ? 'team' : 'service');
  const closeAdd = () => {
    setIsAdding(false);
    if (params.get('create')) {
      set({ create: undefined, name: undefined });
    }
  };
  const [isApiOpen, setIsApiOpen] = useState(false);
  const isTeams = page === 'teams';

  const { primaryAction, actions } = useMemo(() => {
    const manage: AppHeaderAction = {
      id: 'nightshiftOwnershipManageWithApi',
      label: i18n.translate('xpack.nightshift.ownershipPage.manageWithApi', {
        defaultMessage: 'Manage with the API',
      }),
      iconType: 'code',
      testId: 'nightshiftManageWithApi',
      onClick: () => setIsApiOpen(true),
    };
    const giveContext: AppHeaderAction = {
      id: 'nightshiftOwnershipGiveContext',
      label: isTeams
        ? i18n.translate('xpack.nightshift.ownershipPage.manageTeams', {
            defaultMessage: 'Manage teams',
          })
        : i18n.translate('xpack.nightshift.ownershipPage.manageServices', {
            defaultMessage: 'Manage services',
          }),
      iconType: 'sparkles',
      testId: 'nightshiftGiveContext',
      items: agentActionItems({
        id: 'nightshiftGiveContext',
        message: isTeams ? MANAGE_TEAMS_PROMPT : MANAGE_SERVICES_PROMPT,
        ask,
        copy,
        topic: 'owners',
      }),
    };
    const add: AppHeaderAction | undefined = canManage
      ? {
          id: 'nightshiftOwnershipAdd',
          label: isTeams
            ? i18n.translate('xpack.nightshift.ownershipPage.addTeam', {
                defaultMessage: 'Add team',
              })
            : i18n.translate('xpack.nightshift.ownershipPage.addService', {
                defaultMessage: 'Add service',
              }),
          iconType: 'plus',
          testId: isTeams ? 'nightshiftAddTeam' : 'nightshiftAddService',
          onClick: () => setIsAdding(true),
        }
      : undefined;
    return {
      primaryAction: add,
      actions: [giveContext, manage],
    };
  }, [ask, copy, canManage, isTeams]);

  const open = (param: string, id: string) =>
    set({ [param]: id, child: undefined, [FOCUS_FLYOUT_PARAM]: undefined }, { push: true });

  return (
    <>
      <NightshiftAppHeader page={page} primaryAction={primaryAction} actions={actions} />
      <EuiPageTemplate.Section
        component="div"
        color="transparent"
        restrictWidth={false}
        paddingSize={paddingSize}
      >
        {isTeams ? (
          <Routes>
            <Route path="/teams/:id" component={TeamPage} />
            <Route path="/teams">
              <TeamsList onAdd={canManage ? () => setIsAdding(true) : undefined} />
            </Route>
          </Routes>
        ) : (
          <ServicesList onAdd={canManage ? () => setIsAdding(true) : undefined} />
        )}
      </EuiPageTemplate.Section>
      {isApiOpen ? (
        <ApiFlyout
          target={{ entity: isTeams ? 'team' : 'service' }}
          onClose={() => setIsApiOpen(false)}
        />
      ) : null}
      {(isAdding || wantsCreate) && canManage && isTeams ? (
        <TeamFormFlyout
          initialName={createName}
          onClose={closeAdd}
          onSave={async (body) => {
            const team = await createTeam.mutateAsync({ ...body, name: body.name ?? '' });
            open(TEAM_FLYOUT_PARAM, team.slug);
          }}
        />
      ) : null}
      {(isAdding || wantsCreate) && canManage && !isTeams ? (
        <ServiceFormFlyout
          initialName={createName}
          onClose={closeAdd}
          onSave={async (body) => {
            const service = await createService.mutateAsync(body);
            notifications.toasts.addSuccess({
              title: i18n.translate('xpack.nightshift.ownershipPage.serviceAdded', {
                defaultMessage: 'Added {name}',
                values: { name: service.name ?? body.name },
              }),
            });
            open(SERVICE_FLYOUT_PARAM, service.name ?? body.name);
          }}
        />
      ) : null}
    </>
  );
}
