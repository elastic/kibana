/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import useMountedState from 'react-use/lib/useMountedState';

import type { ServiceAccount } from '@kbn/core-security-browser';
import type { PublicMethodsOf } from '@kbn/utility-types';

import { CreateServiceAccountFlyout } from './create_service_account_flyout';
import type { DeleteServiceAccountOutcome } from './delete_service_account_modal';
import { DeleteServiceAccountModal } from './delete_service_account_modal';
import { ServiceAccountsPage } from './service_accounts_page';
import type { ServiceAccountTableItem } from './service_accounts_table';
import { ServiceAccountWorkloadsModal } from './view_service_account_workloads_modal';
import type { ServiceAccountsAPIClient } from '../../service_accounts';
import type { RolesAPIClient } from '../roles';

interface Props {
  isServerless: boolean;
  canCreate: boolean;
  serviceAccountsAPIClient: Pick<
    PublicMethodsOf<ServiceAccountsAPIClient>,
    'create' | 'list' | 'delete' | 'listWorkloads'
  >;
  rolesAPIClient: Pick<PublicMethodsOf<RolesAPIClient>, 'getRoles'>;
  createRoleUrl?: string;
  onCreated: (account: ServiceAccount) => void;
  onDeleted: (account: ServiceAccountTableItem, outcome: DeleteServiceAccountOutcome) => void;
  onError: (error: Error, title: string) => void;
}

export const ServiceAccountsApp = ({
  isServerless,
  canCreate,
  serviceAccountsAPIClient,
  rolesAPIClient,
  createRoleUrl,
  onCreated,
  onDeleted,
  onError,
}: Props) => {
  const history = useHistory();
  const location = useLocation();
  const [refreshKey, setRefreshKey] = useState(0);
  const [accountToDelete, setAccountToDelete] = useState<ServiceAccountTableItem>();
  const [accountToView, setAccountToView] = useState<ServiceAccountTableItem>();
  const isMounted = useMountedState();
  const creationClient = useMemo(
    () => ({
      create: async (params: Parameters<ServiceAccountsAPIClient['create']>[0]) => {
        const account = await serviceAccountsAPIClient.create(params);
        if (isMounted()) {
          setRefreshKey((value) => value + 1);
          onCreated(account);
        }
        return account;
      },
    }),
    [serviceAccountsAPIClient, isMounted, onCreated]
  );

  return (
    <>
      <ServiceAccountsPage
        key={refreshKey}
        isServerless={isServerless}
        canCreate={canCreate}
        serviceAccountsAPIClient={serviceAccountsAPIClient}
        onCreateAccount={() => history.push('/create')}
        // Deleting takes the same privilege as creating.
        onDeleteAccount={canCreate ? setAccountToDelete : undefined}
        onViewWorkloads={setAccountToView}
      />
      {accountToView && (
        <ServiceAccountWorkloadsModal
          key={accountToView.id}
          serviceAccount={accountToView}
          serviceAccountsAPIClient={serviceAccountsAPIClient}
          onClose={() => setAccountToView(undefined)}
          onError={onError}
        />
      )}
      {accountToDelete && (
        <DeleteServiceAccountModal
          key={accountToDelete.id}
          serviceAccount={accountToDelete}
          serviceAccountsAPIClient={serviceAccountsAPIClient}
          onClose={() => setAccountToDelete(undefined)}
          onDeleted={(outcome) => {
            setAccountToDelete(undefined);
            setRefreshKey((value) => value + 1);
            onDeleted(accountToDelete, outcome);
          }}
          onError={onError}
        />
      )}
      {canCreate && location.pathname === '/create' && (
        <CreateServiceAccountFlyout
          isServerless={isServerless}
          serviceAccountsAPIClient={creationClient}
          rolesAPIClient={rolesAPIClient}
          createRoleUrl={createRoleUrl}
          onClose={() => history.replace('/')}
          onCreated={() => history.replace('/')}
          onError={onError}
        />
      )}
    </>
  );
};
