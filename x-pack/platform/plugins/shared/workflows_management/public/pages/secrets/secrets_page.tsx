/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPageTemplate } from '@elastic/eui';
import React from 'react';
import { Redirect } from 'react-router-dom';
import { AppHeader } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { SecretsManagement, SecretsUiProvider } from '@kbn/secrets-ui';
import { useCanManageSecrets, useSecretsApi } from '../../entities/secrets';
import { useKibana } from '../../hooks/use_kibana';
import { useWorkflowsBreadcrumbs } from '../../hooks/use_workflow_breadcrumbs/use_workflow_breadcrumbs';

const SECRETS_QUERY_KEY = 'workflows';

const pageTitle = i18n.translate('workflows.secretsPage.pageTitle', {
  defaultMessage: 'Secrets',
});

/**
 * The secrets of the current space (`/app/workflows/secrets`). The route is always registered; the
 * page sends users who may not manage secrets back to the workflows list.
 */
export const SecretsPage = React.memo(() => {
  const { notifications, userProfile } = useKibana().services;
  const secretsApi = useSecretsApi();
  const canManageSecrets = useCanManageSecrets();

  useWorkflowsBreadcrumbs(pageTitle);

  if (!canManageSecrets) {
    return <Redirect to="/" />;
  }

  return (
    <EuiPageTemplate offset={0} restrictWidth={false} data-test-subj="workflowSecretsPage">
      <AppHeader title={pageTitle} spacing="compact" />
      <EuiPageTemplate.Section restrictWidth={false}>
        <SecretsUiProvider
          api={secretsApi}
          notifications={notifications}
          userProfile={userProfile}
          queryKey={SECRETS_QUERY_KEY}
        >
          <SecretsManagement />
        </SecretsUiProvider>
      </EuiPageTemplate.Section>
    </EuiPageTemplate>
  );
});
SecretsPage.displayName = 'SecretsPage';
