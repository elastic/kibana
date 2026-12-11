/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  GENERAL_CASES_OWNER,
  MAX_ASSIGNEES_PER_CASE,
  OBSERVABILITY_OWNER,
  SECURITY_SOLUTION_OWNER,
} from '@kbn/cases-plugin/common';
import type {
  CaseAttachmentsWithoutOwner,
  CasesOwners,
  CasesPublicStart,
} from '@kbn/cases-plugin/public';
import { getSharedInvestigationsQueryClient } from '../shared_query_client';
import { AlreadyInCaseCallout } from './already_in_case_callout';
import {
  CASES_BY_CONVERSATION_IDS_QUERY_KEY,
  fetchCasesByConversationIds,
  getReadableCaseOwners,
  type LinkedCaseSummary,
} from './use_cases_by_conversation_ids';

export type AddInvestigationToCaseMode = 'createCase' | 'addToCase';

export interface AddInvestigationToCaseRequest {
  conversationId: string;
  mode: AddInvestigationToCaseMode;
  fallbackTitle?: string;
}

export interface UseAddInvestigationToCaseOptions {
  owners?: CasesOwners[];
}

export interface UseAddInvestigationToCaseResult {
  canCreateCase: boolean;
  canAddToExistingCase: boolean;
  canAddToCase: boolean;
  isLoading: boolean;
  openAddToCase: (request: AddInvestigationToCaseRequest) => Promise<void>;
}

const DEFAULT_OWNERS: CasesOwners[] = [
  SECURITY_SOLUTION_OWNER,
  OBSERVABILITY_OWNER,
  GENERAL_CASES_OWNER,
];

const useNoopFlyoutOrModal = () => ({ open: () => {}, close: () => {} });

/**
 * Translates an Agent Builder conversation / investigation into Cases attachments and opens either
 * the "Add to new case" flyout or the "Add to existing case" modal with pre-populated metadata.
 * When the investigation is already attached to existing case(s), surfaces a warning callout in
 * the Create Case flyout header and invalidates linked-case queries upon attach/create.
 */
export const useAddInvestigationToCase = ({
  owners,
}: UseAddInvestigationToCaseOptions = {}): UseAddInvestigationToCaseResult => {
  const { application, cases, notifications } = useKibana<
    CoreStart & { cases?: CasesPublicStart }
  >().services;
  const [isLoading, setIsLoading] = useState(false);

  const effectiveOwners = owners ?? DEFAULT_OWNERS;

  const invalidateLinkedCases = useCallback(() => {
    void getSharedInvestigationsQueryClient().then((queryClient) =>
      queryClient.invalidateQueries({ queryKey: CASES_BY_CONVERSATION_IDS_QUERY_KEY })
    );
  }, []);

  const useNewCaseFlyout = cases?.hooks.useCasesAddToNewCaseFlyout ?? useNoopFlyoutOrModal;
  const useExistingCaseModal = cases?.hooks.useCasesAddToExistingCaseModal ?? useNoopFlyoutOrModal;

  const createCaseFlyout = useNewCaseFlyout({
    onSuccess: invalidateLinkedCases,
  });
  const addToExistingCaseModal = useExistingCaseModal({
    onSuccess: invalidateLinkedCases,
    onNoAttachmentsAdded: invalidateLinkedCases,
  });

  const permissions = cases ? cases.helpers.canUseCases(effectiveOwners) : undefined;
  const canCreateCase = Boolean(permissions && (permissions.all || permissions.create));
  const canAddToExistingCase = Boolean(
    permissions && (permissions.all || (permissions.createComment && permissions.read))
  );
  const canAddToCase = canCreateCase || canAddToExistingCase;

  const openAddToCase = useCallback(
    async ({ conversationId, mode, fallbackTitle }: AddInvestigationToCaseRequest) => {
      if (!cases || isLoading) {
        return;
      }

      setIsLoading(true);
      try {
        const readableOwners = getReadableCaseOwners(cases, effectiveOwners);
        const existingCasesPromise: Promise<LinkedCaseSummary[]> =
          readableOwners.length > 0
            ? fetchCasesByConversationIds({
                cases,
                conversationIds: [conversationId],
                owners: readableOwners,
              })
                .then((map) => map.get(conversationId) ?? [])
                .catch(() => [])
            : Promise.resolve([]);

        const [translated, existingCases] = await Promise.all([
          cases.api.translateChatAttachments(conversationId),
          existingCasesPromise,
        ]);

        const title = translated.conversation.title || fallbackTitle;
        const description = translated.conversation.summary;
        const assignees = translated.conversation.assignees
          .slice(0, MAX_ASSIGNEES_PER_CASE)
          .map((uid) => ({ uid }));
        const attachments = translated.attachments as CaseAttachmentsWithoutOwner;

        if (translated.truncatedAlertsCount > 0) {
          notifications.toasts.addWarning({
            title: i18n.translate('xpack.agenticInvestigations.addToCase.truncatedAlertsTitle', {
              defaultMessage: 'Some alerts were omitted',
            }),
            text: i18n.translate('xpack.agenticInvestigations.addToCase.truncatedAlertsBody', {
              defaultMessage:
                '{count} {count, plural, one {alert was} other {alerts were}} omitted because of the maximum alerts per case limit.',
              values: { count: translated.truncatedAlertsCount },
            }),
          });
        }

        const initialValue = {
          ...(title !== undefined && { title }),
          ...(description !== undefined && { description }),
          ...(assignees.length > 0 && { assignees }),
        };

        const headerContent =
          existingCases.length > 0
            ? React.createElement(AlreadyInCaseCallout, {
                linkedCases: existingCases,
                application,
                onNavigate: createCaseFlyout.close,
              })
            : undefined;

        if (mode === 'createCase' || !canAddToExistingCase) {
          createCaseFlyout.open({
            attachments,
            initialValue,
            headerContent,
          });
          return;
        }

        addToExistingCaseModal.open({
          getAttachments: () => attachments,
          assignees: assignees.length > 0 ? assignees : undefined,
          createCaseFlyout: {
            initialValue,
            headerContent,
          },
        });
      } catch (err) {
        notifications.toasts.addDanger({
          title: i18n.translate('xpack.agenticInvestigations.addToCase.translateErrorTitle', {
            defaultMessage: 'Unable to prepare case attachments',
          }),
          text:
            err instanceof Error
              ? err.message
              : i18n.translate('xpack.agenticInvestigations.addToCase.translateErrorBody', {
                  defaultMessage:
                    'An unexpected error occurred while translating conversation attachments.',
                }),
        });
      } finally {
        setIsLoading(false);
      }
    },
    [
      application,
      cases,
      effectiveOwners,
      isLoading,
      notifications.toasts,
      canAddToExistingCase,
      createCaseFlyout,
      addToExistingCaseModal,
    ]
  );

  return {
    canCreateCase,
    canAddToExistingCase,
    canAddToCase,
    isLoading,
    openAddToCase,
  };
};
