/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useEffect, useCallback, useState, useRef } from 'react';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { CoreStart } from '@kbn/core/public';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { agentBuilderDefaultAgentId, AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type {
  EmbeddableConversationInternalProps,
  EmbeddableConversationProps,
} from '../../../embeddable/types';
import { ConversationContext, useConversationContext } from './conversation_context';
import { upsertAttachmentsIntoList } from './upsert_attachments_into_list';
import { removeAttachmentFromList } from './remove_attachment_from_list';
import { removeMatchingAttachments } from './remove_matching_attachments';
import { removeAttachmentById } from './remove_attachment_by_id';
import { AgentBuilderServicesContext } from '../agent_builder_services_context';
import { StreamingProvider } from '../streaming/streaming_context';
import { ConversationStreamService } from '../../../services/events';
import { useConversationActions } from './use_conversation_actions';
import { ConversationChangeNotifier } from './conversation_change_notifier';
import { usePersistedConversationId } from '../../hooks/use_persisted_conversation_id';
import { useEffectiveSpaceDefaultAgent } from '../../hooks/use_space_default_agent';
import { useLastAgentId } from '../../hooks/use_last_agent_id';
import { useAgentId, useConversation } from '../../hooks/use_conversation';
import { useAgentBuilderAgents } from '../../hooks/agents/use_agents';
import { RestrictedConversationGuard } from './restricted_conversation_guard';
import { useActiveSpace } from '../../hooks/use_active_space';
import { ActiveSpaceProvider } from '../active_space_context';
import { RedirectLoading } from '../../components/redirects/redirect_loading';
import { refreshListsOnAgentChanges } from '../../utils/refresh_lists_on_agent_changes';

/**
 * Picks the agent for a new chat: restricted (non-`manageAgents`) users get their space's default
 * agent, others the agent of the page, else the same agent as a new chat in the full app.
 * Without a known space, the last used agent (stored per space) is skipped.
 */
export const EmbeddableAgentProvider: React.FC<
  React.PropsWithChildren<{
    baseValue: NonNullable<React.ContextType<typeof ConversationContext>>;
    isSpaceKnown: boolean;
  }>
> = ({ baseValue, isSpaceKnown, children }) => {
  const { effectiveDefaultAgentId, isRestricted, isReady } = useEffectiveSpaceDefaultAgent();
  const { agentId: lastAgentId } = useLastAgentId();
  const value = useMemo(() => {
    if (isRestricted && effectiveDefaultAgentId) {
      return { ...baseValue, agentId: effectiveDefaultAgentId };
    }
    const fallbackAgentId = isSpaceKnown
      ? lastAgentId
      : (effectiveDefaultAgentId ?? agentBuilderDefaultAgentId);
    return { ...baseValue, agentId: baseValue.agentId ?? fallbackAgentId };
  }, [baseValue, isRestricted, effectiveDefaultAgentId, isSpaceKnown, lastAgentId]);
  return (
    <ConversationContext.Provider value={value}>
      {isReady ? (
        <RestrictedConversationGuard>
          <ConversationChangeNotifier />
          {children}
        </RestrictedConversationGuard>
      ) : (
        <RedirectLoading />
      )}
    </ConversationContext.Provider>
  );
};

/**
 * Reports the chat opening once, with the agent of the open chat. A restored chat is waited for.
 */
const InappChatOpenReporter: React.FC<{
  coreStart: CoreStart;
  hasReportedRef: React.MutableRefObject<boolean>;
}> = ({ coreStart, hasReportedRef }) => {
  const { conversationId } = useConversationContext();
  const { agents, error: agentsError } = useAgentBuilderAgents();
  const { isFetched, isError } = useConversation();
  const agentId = useAgentId() ?? agentBuilderDefaultAgentId;
  const isWaitingForConversation = Boolean(conversationId) && !isFetched && !isError;
  useEffect(() => {
    if (hasReportedRef.current || isWaitingForConversation) return;
    hasReportedRef.current = true;

    let kibanaApp: string | undefined;
    const sub = coreStart.application.currentAppId$.subscribe((appId) => {
      kibanaApp = appId;
    });
    sub.unsubscribe();

    coreStart.analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.InappChatOpen, {
      agent_id: agentId,
      kibana_app: kibanaApp ?? 'unknown',
      ...(agentsError ? {} : { agent_count: agents.length }),
    });
  }, [
    coreStart.analytics,
    coreStart.application.currentAppId$,
    agentId,
    agents,
    agentsError,
    hasReportedRef,
    isWaitingForConversation,
  ]);
  return null;
};

interface EmbeddableConversationsProviderProps extends EmbeddableConversationInternalProps {
  children: React.ReactNode;
}

export const EmbeddableConversationsProvider: React.FC<EmbeddableConversationsProviderProps> = ({
  children,
  coreStart,
  services,
  ...contextProps
}) => {
  // Track current props, starting with initial props
  const [currentProps, setCurrentProps] = useState<EmbeddableConversationProps>(contextProps);

  // Register callbacks to allow parent to update props and clear browserApiTools
  const onRegisterCallbacks = contextProps.onRegisterCallbacks;
  useEffect(() => {
    if (onRegisterCallbacks) {
      onRegisterCallbacks({
        updateProps: (newProps) => setCurrentProps(newProps),
        resetChatConfig: () =>
          setCurrentProps((prevProps) => ({
            ...prevProps,
            browserApiTools: undefined,
            conversationStarters: undefined,
          })),
        addAttachment: (attachment) =>
          setCurrentProps((prevProps) => ({
            ...prevProps,
            attachments: upsertAttachmentsIntoList(prevProps.attachments, [attachment]),
          })),
        removeAttachmentById: (attachmentId) =>
          setCurrentProps((prevProps) => ({
            ...prevProps,
            attachments: prevProps.attachments
              ? removeAttachmentById(prevProps.attachments, attachmentId)
              : prevProps.attachments,
          })),
      });
    }
  }, [onRegisterCallbacks]);

  // Create a QueryClient per instance to ensure cache isolation between multiple embeddable conversations
  const queryClient = useMemo(() => new QueryClient(), []);
  // Kept here so a remount of the chat (behind the restricted guard) does not report again.
  const hasReportedChatOpenRef = useRef(false);
  // Waited for, so the last used agent is read from the key of the active space.
  const { spaces } = services.startDependencies;
  const activeSpace = useActiveSpace(spaces);
  // Without the Spaces plugin there is only the default space.
  const isSpaceKnown = !spaces || activeSpace.space !== undefined;
  const conversationStreamService = useMemo(() => new ConversationStreamService(), []);
  useEffect(() => {
    return () => {
      conversationStreamService.dispose();
    };
  }, [conversationStreamService]);
  useEffect(() => {
    const listRefresh = refreshListsOnAgentChanges({
      eventsService: services.eventsService,
      queryClient,
    });
    return () => listRefresh.unsubscribe();
  }, [services.eventsService, queryClient]);

  const kibanaServices = useMemo(
    () => ({
      ...coreStart,
      plugins: {
        ...services.startDependencies,
      },
    }),
    [coreStart, services.startDependencies]
  );

  const { persistedConversationId, updatePersistedConversationId } = usePersistedConversationId({
    sessionTag: currentProps.sessionTag,
    agentId: currentProps.agentId,
  });

  const hasInitializedConversationIdRef = useRef(false);

  const setConversationId = useCallback(
    (id?: string) => {
      if (id !== persistedConversationId) {
        updatePersistedConversationId(id);
      }
      // Functional updater prevents stale closure capture of currentProps.
      setCurrentProps((prevProps) => ({
        ...prevProps,
        // reset new conversation flag when a valid id is assigned
        ...(prevProps.newConversation && id ? { newConversation: undefined } : {}),
      }));
    },
    [persistedConversationId, updatePersistedConversationId]
  );

  const resetInitialMessage = useCallback(() => {
    setCurrentProps((prevProps) => ({
      ...prevProps,
      initialMessage: undefined,
      autoSendInitialMessage: false,
    }));
  }, []);

  const validateAndSetConversationId = useCallback(
    async (id: string) => {
      try {
        const conversation = await services.conversationsService.get({ conversationId: id });
        setConversationId(conversation.id ?? undefined);
      } catch {
        setConversationId(undefined);
      }
    },
    [services.conversationsService, setConversationId]
  );

  // One-time initialization per provider instance:
  // - If newConversation flag is set, clears the conversation ID to start fresh.
  // - Otherwise, if there's a persisted conversation ID, validates and restores it.
  // - Otherwise, clears the conversation ID.
  // Guarded by hasInitializedConversationIdRef to prevent re-running on subsequent renders.
  useEffect(() => {
    if (hasInitializedConversationIdRef.current) return;

    if (contextProps.newConversation) {
      setConversationId(undefined);
    } else if (persistedConversationId) {
      validateAndSetConversationId(persistedConversationId);
    } else {
      setConversationId(undefined);
    }
    hasInitializedConversationIdRef.current = true;
  }, [
    contextProps.newConversation,
    persistedConversationId,
    setConversationId,
    validateAndSetConversationId,
  ]);

  const onDeleteConversation = useCallback(() => {
    setConversationId(undefined);
  }, [setConversationId]);

  // Derived conversation ID
  const conversationId = useMemo(() => {
    if (currentProps.newConversation) {
      return undefined;
    }
    // After initialization, always use persisted ID
    return persistedConversationId;
  }, [currentProps, persistedConversationId]);

  useEffect(() => {
    if (conversationId && currentProps.initialMessage) {
      resetInitialMessage();
    }
  }, [conversationId, currentProps.initialMessage, resetInitialMessage]);

  const conversationActions = useConversationActions({
    conversationId,
    queryClient,
    conversationsService: services.conversationsService,
    onDeleteConversation,
  });

  // Resets the {attachments} array after attachment(s) have been sent as part of a Conversation Round.
  const resetAttachments = useCallback(() => {
    setCurrentProps((prevProps) => ({ ...prevProps, attachments: undefined }));
  }, []);

  const upsertAttachments = useCallback((attachments: ConversationAttachment[]) => {
    if (attachments.length === 0) {
      return;
    }
    setCurrentProps((prevProps) => ({
      ...prevProps,
      attachments: upsertAttachmentsIntoList(prevProps.attachments, attachments),
    }));
  }, []);

  const removeAttachment = useCallback((attachmentIndex: number) => {
    setCurrentProps((prevProps) => {
      if (!prevProps.attachments) return prevProps;
      return {
        ...prevProps,
        attachments: removeAttachmentFromList(prevProps.attachments, attachmentIndex),
      };
    });
  }, []);

  const removeAttachments = useCallback((toRemove: readonly ConversationAttachment[]) => {
    setCurrentProps((prevProps) => {
      if (!prevProps.attachments) return prevProps;
      return {
        ...prevProps,
        attachments: removeMatchingAttachments(prevProps.attachments, toRemove),
      };
    });
  }, []);

  const setAgentId = useCallback((id: string) => {
    setCurrentProps((prev) => ({ ...prev, agentId: id, newConversation: true }));
  }, []);

  const conversationContextValue = useMemo(
    () => ({
      conversationId,
      isEmbeddedContext: true,
      sessionTag: currentProps.sessionTag,
      agentId: currentProps.agentId,
      initialMessage: currentProps.initialMessage,
      autoSendInitialMessage: currentProps.autoSendInitialMessage ?? false,
      greetingMessage: currentProps.greetingMessage,
      conversationStarters: currentProps.conversationStarters,
      onSubmit: currentProps.onSubmit,
      resetInitialMessage,
      browserApiTools: currentProps.browserApiTools,
      setConversationId,
      setAgentId,
      attachments: currentProps.attachments,
      upsertAttachments,
      resetAttachments,
      removeAttachment,
      removeAttachments,
      conversationActions,
    }),
    [
      conversationId,
      currentProps.sessionTag,
      currentProps.agentId,
      currentProps.initialMessage,
      currentProps.autoSendInitialMessage,
      currentProps.greetingMessage,
      currentProps.conversationStarters,
      currentProps.onSubmit,
      currentProps.browserApiTools,
      currentProps.attachments,
      upsertAttachments,
      resetInitialMessage,
      setConversationId,
      setAgentId,
      resetAttachments,
      removeAttachment,
      removeAttachments,
      conversationActions,
    ]
  );

  return (
    <KibanaContextProvider services={kibanaServices}>
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <AgentBuilderServicesContext.Provider value={services}>
            <StreamingProvider conversationStreamService={conversationStreamService}>
              {activeSpace.isLoading ? (
                <RedirectLoading />
              ) : (
                <ActiveSpaceProvider spaceId={activeSpace.space?.id ?? DEFAULT_SPACE_ID}>
                  <EmbeddableAgentProvider
                    baseValue={conversationContextValue}
                    isSpaceKnown={isSpaceKnown}
                  >
                    <InappChatOpenReporter
                      coreStart={coreStart}
                      hasReportedRef={hasReportedChatOpenRef}
                    />
                    {children}
                  </EmbeddableAgentProvider>
                </ActiveSpaceProvider>
              )}
            </StreamingProvider>
          </AgentBuilderServicesContext.Provider>
        </QueryClientProvider>
      </I18nProvider>
    </KibanaContextProvider>
  );
};
