/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useParams } from 'react-router-dom';
import { EuiEmptyPrompt, EuiLoadingSpinner } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { useBreadcrumb } from '../hooks/use_breadcrumbs';
import { useTemplatedConversations } from '../hooks/use_templated_conversations';
import { appPaths } from '../utils/app_paths';
import { TemplateConversationsTable } from '../components/templated_conversations/template_conversations_table';

export const AgentBuilderTemplateConversationsPage: React.FC = () => {
  const { agentId = '', templateId = '' } = useParams<{
    agentId: string;
    templateId: string;
  }>();
  const { data, isLoading } = useTemplatedConversations();
  const template = data?.templates.find((item) => item.id === templateId);

  useBreadcrumb([
    {
      text: template?.name ?? templateId,
      path: appPaths.agent.templates.byId({ agentId, templateId }),
    },
  ]);

  if (isLoading) {
    return <EuiLoadingSpinner data-test-subj="templatedConversationsLoading" />;
  }

  if (!data?.enabled || !template) {
    return (
      <EuiEmptyPrompt
        iconType="documents"
        title={
          <h2>
            <FormattedMessage
              id="xpack.agentBuilder.templatedConversations.unavailableTitle"
              defaultMessage="This template is not available"
            />
          </h2>
        }
        body={
          <FormattedMessage
            id="xpack.agentBuilder.templatedConversations.unavailableBody"
            defaultMessage="Templated conversations are turned off, or this template is not registered."
          />
        }
        data-test-subj="templatedConversationsUnavailable"
      />
    );
  }

  return <TemplateConversationsTable key={template.id} agentId={agentId} template={template} />;
};
