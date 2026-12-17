/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import {
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiTablePagination,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { MAX_TITLE_LENGTH } from '../../../../common/constants';
import { CHAT_ATTACHMENT_TYPE } from '../../../../common/constants/attachments';
import {
  MAX_CHAT_AGENT_ID_LENGTH,
  MAX_CHAT_TEMPLATE_ID_LENGTH,
} from '../../../../common/types/domain/attachment/chat/v2';
import type { CaseUI } from '../../../../common/ui/types';
import { useKibana, useToasts } from '../../../common/lib/kibana';
import { useCreateAttachments } from '../../../containers/use_create_attachments';
import { useBulkGetUserProfiles } from '../../../containers/user_profiles/use_bulk_get_user_profiles';
import { useCasesContext } from '../../cases_context/use_cases_context';
import { useRefreshCaseViewPage } from '../../case_view/use_on_refresh_case_view_page';
import { ChatRow } from './chat_row';
import { extractChatAssigneeUids, getAttachedChatIds, getChatHref } from './helpers';
import { useFindChats, type FoundChatConversation } from './use_find_chats';
import * as i18n from './translations';

const EMPTY_USER_PROFILES = new Map<string, UserProfileWithAvatar>();

const DEFAULT_PAGE_SIZE = 10;
const MODAL_HEIGHT = 480;
const MODAL_WIDTH = 800;
const PER_PAGE_OPTIONS = [10, 25, 50];
const MODAL_CSS = { inlineSize: MODAL_WIDTH } as const;
const RESULTS_REGION_CSS = {
  blockSize: MODAL_HEIGHT,
  overflowY: 'auto',
  display: 'flex',
  flexDirection: 'column',
} as const;
const RESULTS_SPINNER_CSS = { blockSize: '100%' } as const;
const EMPTY_PROMPT_CSS = { margin: 'auto' } as const;

const truncateOptional = (value: string | undefined, maxLength: number): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength);
};

export interface AttachChatModalProps {
  caseData: CaseUI;
  onClose: () => void;
}

export const AttachChatModal: React.FC<AttachChatModalProps> = ({ caseData, onClose }) => {
  const {
    services: { application },
  } = useKibana();
  const { unifiedAttachmentTypeRegistry } = useCasesContext();
  const registeredAttachmentTypes = useMemo(
    () => unifiedAttachmentTypeRegistry.list(),
    [unifiedAttachmentTypeRegistry]
  );
  const toasts = useToasts();
  const refreshCaseViewPage = useRefreshCaseViewPage();
  const { mutateAsync: createAttachments, isLoading: isAttaching } = useCreateAttachments();
  const modalTitleId = useGeneratedHtmlId();

  const [attachedChatIds, setAttachedChatIds] = useState<Set<string>>(() =>
    getAttachedChatIds(caseData.comments)
  );
  const [attachingChatId, setAttachingChatId] = useState<string | null>(null);
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [page, setPage] = useState<number>(0);
  const [perPage, setPerPage] = useState<number>(DEFAULT_PAGE_SIZE);

  useDebounce(() => setDebouncedQuery(query), 250, [query]);

  const { items, pageCount, isLoading } = useFindChats({
    query: debouncedQuery,
    page,
    perPage,
  });

  const assigneeUids = useMemo(() => {
    const uids = new Set<string>();
    for (const chat of items) {
      for (const uid of extractChatAssigneeUids(chat.metadata)) {
        uids.add(uid);
      }
    }
    return [...uids];
  }, [items]);

  const { data: userProfiles = EMPTY_USER_PROFILES } = useBulkGetUserProfiles({
    uids: assigneeUids,
  });

  const handleQueryChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
    setPage(0);
  }, []);

  const handlePageChange = useCallback((nextPage: number) => setPage(nextPage), []);

  const handlePerPageChange = useCallback((nextPerPage: number) => {
    setPerPage(nextPerPage);
    setPage(0);
  }, []);

  const handleAttach = useCallback(
    async (chat: FoundChatConversation) => {
      const trimmedTitle = truncateOptional(chat.title, MAX_TITLE_LENGTH);
      const agentId = truncateOptional(chat.agent_id, MAX_CHAT_AGENT_ID_LENGTH);
      const templateId = truncateOptional(chat.template_id, MAX_CHAT_TEMPLATE_ID_LENGTH);
      const title = trimmedTitle ?? i18n.UNTITLED_CHAT;
      setAttachingChatId(chat.id);
      try {
        await createAttachments({
          caseId: caseData.id,
          caseOwner: caseData.owner,
          attachments: [
            {
              type: CHAT_ATTACHMENT_TYPE,
              attachmentId: chat.id,
              metadata: {
                ...(trimmedTitle ? { title: trimmedTitle } : {}),
                ...(agentId ? { agentId } : {}),
                ...(templateId ? { templateId } : {}),
              },
            },
          ],
        });
      } catch {
        // `useCreateAttachments` already surfaces an error toast via `onError`.
        setAttachingChatId(null);
        return;
      }

      setAttachingChatId(null);
      setAttachedChatIds((prev) => {
        if (prev.has(chat.id)) {
          return prev;
        }
        const next = new Set(prev);
        next.add(chat.id);
        return next;
      });
      toasts.addSuccess({ title: i18n.ATTACH_SUCCESS_TITLE(title) });
      refreshCaseViewPage();
      onClose();
    },
    [caseData.id, caseData.owner, createAttachments, onClose, refreshCaseViewPage, toasts]
  );

  return (
    <EuiModal
      onClose={onClose}
      css={MODAL_CSS}
      aria-labelledby={modalTitleId}
      data-test-subj="cases-attach-chat-modal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={modalTitleId}>{i18n.ATTACH_MODAL_TITLE}</EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiFieldSearch
          fullWidth
          placeholder={i18n.ATTACH_SEARCH_PLACEHOLDER}
          value={query}
          onChange={handleQueryChange}
          isClearable
          data-test-subj="cases-attach-chat-search"
        />
        <EuiSpacer size="m" />
        <div css={RESULTS_REGION_CSS} data-test-subj="cases-attach-chat-results-region">
          {isLoading ? (
            <EuiFlexGroup
              justifyContent="center"
              alignItems="center"
              css={RESULTS_SPINNER_CSS}
              data-test-subj="cases-attach-chat-loading"
            >
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="l" />
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : items.length === 0 ? (
            <EuiEmptyPrompt
              iconType="magnify"
              titleSize="xs"
              body={<p>{i18n.ATTACH_NO_CHATS_FOUND}</p>}
              css={EMPTY_PROMPT_CSS}
              data-test-subj="cases-attach-chat-empty"
            />
          ) : (
            <EuiFlexGroup
              direction="column"
              gutterSize="s"
              aria-label={i18n.ATTACH_CHAT_LIST_LABEL}
              data-test-subj="cases-attach-chat-list"
            >
              {items.map((chat) => {
                const title = chat.title?.trim() || i18n.UNTITLED_CHAT;
                const href = getChatHref({
                  application,
                  conversationId: chat.id,
                  agentId: chat.agent_id,
                });
                return (
                  <EuiFlexItem key={chat.id} grow={false}>
                    <ChatRow
                      chat={chat}
                      title={title}
                      href={href}
                      caseOwner={caseData.owner}
                      registeredAttachmentTypes={registeredAttachmentTypes}
                      userProfiles={userProfiles}
                      isAttached={attachedChatIds.has(chat.id)}
                      isAttachInFlight={attachingChatId === chat.id}
                      isAttachingAny={isAttaching}
                      onAttach={handleAttach}
                    />
                  </EuiFlexItem>
                );
              })}
            </EuiFlexGroup>
          )}
        </div>
        <EuiSpacer size="m" />
        <EuiTablePagination
          activePage={page}
          pageCount={pageCount}
          itemsPerPage={perPage}
          itemsPerPageOptions={PER_PAGE_OPTIONS}
          onChangePage={handlePageChange}
          onChangeItemsPerPage={handlePerPageChange}
          data-test-subj="cases-attach-chat-pagination"
        />
      </EuiModalBody>
    </EuiModal>
  );
};

AttachChatModal.displayName = 'AttachChatModal';
