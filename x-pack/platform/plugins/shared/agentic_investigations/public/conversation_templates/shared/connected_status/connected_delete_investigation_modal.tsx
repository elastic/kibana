/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { EuiConfirmModal, EuiText, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import type { DeleteInvestigationModalRenderProps } from '@kbn/agentic-investigations-common';
import { escalationQueryKeys } from '../../../escalations/query_keys';
import { statusSignal } from './status_signal';

/** Investigations are Agent Builder conversations; this public API deletes one. */
const AGENT_BUILDER_CONVERSATIONS_URL = '/api/agent_builder/conversations';
const AGENT_BUILDER_PUBLIC_API_VERSION = '2023-10-31';

/**
 * Confirms and deletes the investigation's Agent Builder conversation, with the same API and
 * wording as the Nightshift card's Delete. The host closes the flyout as the delete starts: Agent
 * Builder drops the conversation before the request returns, so a flyout left open would poll it
 * and report it missing. The outcome is reported with a toast.
 */
export const ConnectedDeleteInvestigationModal: React.FC<DeleteInvestigationModalRenderProps> = ({
  investigation,
  onClose,
  onDeleting,
}) => {
  const { services } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const titleId = useGeneratedHtmlId({ prefix: 'deleteInvestigation' });
  const conversationId = investigation.conversationId ?? investigation.id;

  const handleConfirm = useCallback(() => {
    const deleteInvestigation = async () => {
      try {
        await services.http.delete(
          `${AGENT_BUILDER_CONVERSATIONS_URL}/${encodeURIComponent(conversationId)}`,
          { version: AGENT_BUILDER_PUBLIC_API_VERSION }
        );
      } catch (error) {
        services.notifications.toasts.addError(error as Error, {
          title: i18n.translate('xpack.agenticInvestigations.deleteInvestigation.errorToastTitle', {
            defaultMessage: 'Could not delete the investigation',
          }),
        });
        return;
      }
      services.notifications.toasts.addSuccess({
        title: i18n.translate('xpack.agenticInvestigations.deleteInvestigation.successToastTitle', {
          defaultMessage: 'Investigation deleted',
        }),
      });
      void queryClient.invalidateQueries({ queryKey: escalationQueryKeys.all });
      // Lists outside this query client, such as a solution's home page, refresh on the signal.
      statusSignal.bump();
    };
    void deleteInvestigation();
    onDeleting();
  }, [conversationId, onDeleting, queryClient, services.http, services.notifications.toasts]);

  return (
    <EuiConfirmModal
      aria-labelledby={titleId}
      titleProps={{ id: titleId }}
      title={i18n.translate('xpack.agenticInvestigations.deleteInvestigation.confirmTitle', {
        defaultMessage: 'Delete investigation?',
      })}
      onCancel={onClose}
      onConfirm={handleConfirm}
      cancelButtonText={i18n.translate(
        'xpack.agenticInvestigations.deleteInvestigation.cancelButton',
        { defaultMessage: 'Cancel' }
      )}
      confirmButtonText={i18n.translate(
        'xpack.agenticInvestigations.deleteInvestigation.confirmButton',
        { defaultMessage: 'Delete' }
      )}
      buttonColor="danger"
      defaultFocusedButton="cancel"
      data-test-subj="investigationFlyoutDeleteConfirm"
    >
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.agenticInvestigations.deleteInvestigation.confirmBody', {
            defaultMessage:
              '"{title}" and its conversation will be permanently deleted. This cannot be undone.',
            values: { title: investigation.title },
          })}
        </p>
      </EuiText>
    </EuiConfirmModal>
  );
};
