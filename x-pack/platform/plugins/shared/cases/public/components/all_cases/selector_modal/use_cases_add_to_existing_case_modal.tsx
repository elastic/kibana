/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useAttachEventsEBT } from '../../../analytics/use_attach_events_ebt';
import { useApplication } from '../../../common/lib/kibana/use_application';
import {
  COMMENT_ATTACHMENT_TYPE,
  MAX_ASSIGNEES_PER_CASE,
  MAX_COMMENT_LENGTH,
} from '../../../../common/constants';
import {
  CaseStatuses,
  type CaseAssignees,
  type CaseUserProfiles,
} from '../../../../common/types/domain';
import type { AllCasesSelectorModalProps } from '.';
import { useCasesToast } from '../../../common/use_cases_toast';
import type { AttachmentUIV2, CaseUI } from '../../../containers/types';
import { getCase, patchCase } from '../../../containers/api';
import { casesQueriesKeys } from '../../../containers/constants';
import { isRetryableCaseConflictError } from '../../../containers/conflict_rebase';
import { casesQueryClient } from '../../cases_context/query_client';
import { CasesContextStoreActionsList } from '../../cases_context/state/cases_context_reducer';
import { useCasesContext } from '../../cases_context/use_cases_context';
import { useCasesAddToNewCaseFlyout } from '../../create/flyout/use_cases_add_to_new_case_flyout';
import type { CreateCaseFlyoutProps } from '../../create/flyout/create_case_flyout';
import type { CaseAttachmentsWithoutOwner } from '../../../types';
import { useCreateAttachments } from '../../../containers/use_create_attachments';
import { useAddAttachmentToExistingCaseTransaction } from '../../../common/apm/use_cases_transactions';
import { ALREADY_ATTACHED_TO_CASE, NO_ATTACHMENTS_ADDED } from '../translations';

/**
 * Merges incoming assignees into an existing case's assignees list, deduplicating by `uid`,
 * stripping read-model identity fields (PATCH `/api/cases` strictly accepts `{ uid }` only),
 * and capping at `MAX_ASSIGNEES_PER_CASE`. Returns `null` if no new assignees were added.
 */
export const mergeCaseAssignees = (
  existing: CaseAssignees,
  incoming: CaseUserProfiles
): CaseUserProfiles | null => {
  const seen = new Set<string>();
  const merged: CaseUserProfiles = [];

  for (const { uid } of existing) {
    if (uid && !seen.has(uid)) {
      seen.add(uid);
      merged.push({ uid });
    }
  }

  const existingCount = merged.length;
  for (const { uid } of incoming) {
    if (merged.length >= MAX_ASSIGNEES_PER_CASE) {
      break;
    }
    if (uid && !seen.has(uid)) {
      seen.add(uid);
      merged.push({ uid });
    }
  }

  return merged.length > existingCount ? merged : null;
};

export type AddToExistingCaseModalProps = Omit<AllCasesSelectorModalProps, 'onRowClick'> & {
  createCaseFlyout?: Pick<CreateCaseFlyoutProps, 'headerContent' | 'initialValue'>;
  successToaster?: {
    title?: string;
    content?: string;
  };
  noAttachmentsToaster?: {
    title?: string;
    content?: string;
  };
  /**
   * `createdAttachments` are the attachments the server created on an existing case, without
   * those it dropped as already attached. They are not passed when a new case is created.
   */
  onSuccess?: (theCase: CaseUI, isNewCase: boolean, createdAttachments?: AttachmentUIV2[]) => void;
  /**
   * Called instead of `onSuccess` when attaching to an existing case added nothing, either
   * because there was nothing to attach or because everything was already on the case.
   */
  onNoAttachmentsAdded?: (theCase: CaseUI) => void;
};

export type GetAttachments = ({ theCase }: { theCase?: CaseUI }) => CaseAttachmentsWithoutOwner;

const buildCreateCaseFlyoutInitialValue = (
  defaultInitialValue: CreateCaseFlyoutProps['initialValue'],
  optionInitialValue: CreateCaseFlyoutProps['initialValue'],
  assignees?: CaseUserProfiles
): CreateCaseFlyoutProps['initialValue'] => {
  const merged = {
    ...defaultInitialValue,
    ...optionInitialValue,
    ...(assignees && !optionInitialValue?.assignees && !defaultInitialValue?.assignees
      ? { assignees }
      : {}),
  };
  return Object.keys(merged).length > 0 ? merged : undefined;
};

export const useCasesAddToExistingCaseModal = ({
  createCaseFlyout,
  successToaster,
  noAttachmentsToaster,
  onSuccess,
  onNoAttachmentsAdded,
  onClose,
  onCreateCaseClicked,
}: AddToExistingCaseModalProps = {}) => {
  const handleSuccess = useCallback(
    (theCase?: CaseUI) => {
      if (onSuccess && theCase) {
        return onSuccess(theCase, true);
      }
    },
    [onSuccess]
  );
  const { open: openCreateNewCaseFlyout } = useCasesAddToNewCaseFlyout({
    initialValue: createCaseFlyout?.initialValue,
    onClose,
    onSuccess: handleSuccess,
    toastTitle: successToaster?.title,
    toastContent: successToaster?.content,
  });

  const { dispatch } = useCasesContext();
  const { appId } = useApplication();
  const casesToasts = useCasesToast();
  const { mutateAsync: createAttachments } = useCreateAttachments();
  const { startTransaction } = useAddAttachmentToExistingCaseTransaction();

  const closeModal = useCallback(() => {
    dispatch({
      type: CasesContextStoreActionsList.CLOSE_ADD_TO_CASE_MODAL,
    });
    // in case the flyout was also open when selecting
    // create a new case
    dispatch({
      type: CasesContextStoreActionsList.CLOSE_CREATE_CASE_FLYOUT,
    });
  }, [dispatch]);

  const trackAttachEvents = useAttachEventsEBT();

  const mergeAssigneesIntoCase = useCallback(
    async (caseId: string, assignees?: CaseUserProfiles): Promise<boolean> => {
      if (!assignees || assignees.length === 0) {
        return false;
      }

      const tryPatch = async (): Promise<boolean> => {
        const freshCase = await getCase({ caseId });
        const merged = mergeCaseAssignees(freshCase.assignees ?? [], assignees);
        if (!merged) {
          return false;
        }
        await patchCase({
          caseId: freshCase.id,
          version: freshCase.version,
          updatedCase: { assignees: merged },
        });
        return true;
      };

      try {
        let patched: boolean;
        try {
          patched = await tryPatch();
        } catch (error) {
          if (!isRetryableCaseConflictError(error)) {
            throw error;
          }
          patched = await tryPatch();
        }
        if (patched) {
          void casesQueryClient.invalidateQueries({ queryKey: casesQueriesKeys.case(caseId) });
          void casesQueryClient.invalidateQueries({ queryKey: casesQueriesKeys.casesList() });
        }
        return patched;
      } catch {
        return false;
      }
    },
    []
  );

  const addCommentToCase = useCallback(
    async (caseId: string, caseOwner: string, comment?: string): Promise<boolean> => {
      const trimmed = comment?.trim();
      if (!trimmed) {
        return false;
      }

      const content =
        trimmed.length <= MAX_COMMENT_LENGTH ? trimmed : trimmed.slice(0, MAX_COMMENT_LENGTH);

      try {
        await createAttachments({
          caseId,
          caseOwner,
          attachments: [{ type: COMMENT_ATTACHMENT_TYPE, data: { content } }],
        });
        void casesQueryClient.invalidateQueries({ queryKey: casesQueriesKeys.case(caseId) });
        return true;
      } catch {
        return false;
      }
    },
    [createAttachments]
  );

  const notifyNoAttachmentsAdded = useCallback(
    (theCase: CaseUI, defaultContent?: string) => {
      casesToasts.showInfoToast(
        noAttachmentsToaster?.title ?? NO_ATTACHMENTS_ADDED,
        noAttachmentsToaster?.content ?? defaultContent
      );
      onNoAttachmentsAdded?.(theCase);
    },
    [casesToasts, noAttachmentsToaster?.content, noAttachmentsToaster?.title, onNoAttachmentsAdded]
  );

  const openCreateCaseFlyoutForRow = useCallback(
    (
      getAttachments: ({ theCase }: { theCase?: CaseUI }) => CaseAttachmentsWithoutOwner,
      options?: {
        assignees?: CaseUserProfiles;
        createCaseFlyout?: Pick<CreateCaseFlyoutProps, 'headerContent' | 'initialValue'>;
      }
    ) => {
      closeModal();
      openCreateNewCaseFlyout({
        getAttachments: (owner: string) => getAttachments({ theCase: { owner } as CaseUI }) ?? [],
        headerContent: options?.createCaseFlyout?.headerContent ?? createCaseFlyout?.headerContent,
        initialValue: buildCreateCaseFlyoutInitialValue(
          createCaseFlyout?.initialValue,
          options?.createCaseFlyout?.initialValue,
          options?.assignees
        ),
      });
    },
    [
      closeModal,
      createCaseFlyout?.headerContent,
      createCaseFlyout?.initialValue,
      openCreateNewCaseFlyout,
    ]
  );

  const handleOnRowClick = useCallback(
    async (
      theCase: CaseUI | undefined,
      getAttachments: ({ theCase }: { theCase?: CaseUI }) => CaseAttachmentsWithoutOwner,
      options?: {
        assignees?: CaseUserProfiles;
        comment?: string;
        createCaseFlyout?: Pick<CreateCaseFlyoutProps, 'headerContent' | 'initialValue'>;
      }
    ) => {
      // when the case is undefined in the modal
      // the user clicked "create new case". The case (and its owner) doesn't exist yet,
      // so resolve owner-dependent attachments lazily once the flyout creates it instead
      // of eagerly resolving here, which would lock in an empty array for callers whose
      // getAttachments depends on theCase.owner.
      if (theCase === undefined) {
        openCreateCaseFlyoutForRow(getAttachments, options);
        return;
      }

      const attachments = getAttachments?.({ theCase }) ?? [];

      try {
        // add attachments to the case
        if (attachments.length === 0) {
          await mergeAssigneesIntoCase(theCase.id, options?.assignees);
          notifyNoAttachmentsAdded(theCase);

          return;
        }

        startTransaction({ appId, attachments });

        const createdAttachments = await createAttachments({
          caseId: theCase.id,
          caseOwner: theCase.owner,
          attachments,
        });

        await mergeAssigneesIntoCase(theCase.id, options?.assignees);

        // The server only drops attachments that are already on the case, so creating none of a
        // non-empty payload means all of it was already attached.
        if (createdAttachments.length === 0) {
          notifyNoAttachmentsAdded(theCase, ALREADY_ATTACHED_TO_CASE);

          return;
        }

        await addCommentToCase(theCase.id, theCase.owner, options?.comment);

        trackAttachEvents(window.location.pathname, attachments);

        onSuccess?.(theCase, false, createdAttachments);

        casesToasts.showSuccessAttach({
          theCase,
          attachments,
          title: successToaster?.title,
          content: successToaster?.content,
        });
      } catch (error) {
        // error toast is handled
        // inside the createAttachments method
      }
    },
    [
      openCreateCaseFlyoutForRow,
      mergeAssigneesIntoCase,
      notifyNoAttachmentsAdded,
      addCommentToCase,
      startTransaction,
      appId,
      createAttachments,
      trackAttachEvents,
      onSuccess,
      casesToasts,
      successToaster?.title,
      successToaster?.content,
    ]
  );

  const openModal = useCallback(
    ({
      getAttachments,
      assignees,
      comment,
      createCaseFlyout: openCreateCaseFlyout,
    }: {
      getAttachments: GetAttachments;
      assignees?: CaseUserProfiles;
      comment?: string;
      createCaseFlyout?: Pick<CreateCaseFlyoutProps, 'headerContent' | 'initialValue'>;
    }) => {
      dispatch({
        type: CasesContextStoreActionsList.OPEN_ADD_TO_CASE_MODAL,
        payload: {
          hiddenStatuses: [CaseStatuses.closed],
          onCreateCaseClicked,
          getAttachments,
          onRowClick: (theCase?: CaseUI) => {
            handleOnRowClick(theCase, getAttachments, {
              assignees,
              comment,
              createCaseFlyout: openCreateCaseFlyout,
            });
          },
          onClose: (theCase?: CaseUI, isCreateCase?: boolean) => {
            closeModal();

            if (onClose) {
              return onClose(theCase, isCreateCase);
            }
          },
        },
      });
    },
    [closeModal, dispatch, handleOnRowClick, onClose, onCreateCaseClicked]
  );

  return useMemo(() => {
    return {
      open: openModal,
      close: closeModal,
    };
  }, [openModal, closeModal]);
};
export type UseCasesAddToExistingCaseModal = typeof useCasesAddToExistingCaseModal;
