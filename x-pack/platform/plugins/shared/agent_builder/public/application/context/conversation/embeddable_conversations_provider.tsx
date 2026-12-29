/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useEffect, useCallback, useLayoutEffect, useState, useRef } from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { EmbeddableConversationInternalProps } from '../../../embeddable/types';
import type { OpenSidebarInternalOptions } from '../../../sidebar/types';
import { ConversationContext } from './conversation_context';
import { upsertAttachmentsIntoList } from './upsert_attachments_into_list';
import { removeAttachmentFromList } from './remove_attachment_from_list';
import { removeMatchingAttachments } from './remove_matching_attachments';
import { removeAttachmentById } from './remove_attachment_by_id';
import { AgentBuilderServicesContext } from '../agent_builder_services_context';
import { StreamingProvider } from '../streaming/streaming_context';
import { ConversationStreamService } from '../../../services/events';
import { useConversationActions } from './use_conversation_actions';
import { ConversationChangeNotifier } from './conversation_change_notifier';
import { ChatOpenReporter } from './chat_open_reporter';
import { usePersistedConversationId } from '../../hooks/use_persisted_conversation_id';
import { ActiveSpaceProvider } from '../active_space_context';
import { useLastAgentId } from '../../hooks/use_last_agent_id';
import { useEffectiveSpaceDefaultAgent } from '../../hooks/use_space_default_agent';
import { RedirectLoading } from '../../components/redirects/redirect_loading';
import { refreshListsOnAgentChanges } from '../../utils/refresh_lists_on_agent_changes';

/**
 * Pin restricted users to the space default. Otherwise prefer the page agent,
 * falling back to the same agent as a new chat in the full app.
 */
export const EmbeddableAgentProvider: React.FC<
  React.PropsWithChildren<{ baseValue: NonNullable<React.ContextType<typeof ConversationContext>> }>
> = ({ baseValue, children }) => {
  const { pinnedAgentId, isReady } = useEffectiveSpaceDefaultAgent();
  const { agentId: lastAgentId } = useLastAgentId();
  const agentId = pinnedAgentId ?? baseValue.agentId ?? lastAgentId;
  const value = useMemo(() => ({ ...baseValue, agentId }), [baseValue, agentId]);
  return (
    <ConversationContext.Provider value={value}>
      <ConversationChangeNotifier />
      {isReady ? children : <RedirectLoading />}
    </ConversationContext.Provider>
  );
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
  const [currentProps, setCurrentProps] = useState<OpenSidebarInternalOptions>(contextProps);
  // Remember the initial newConversation request so the effect clears the saved chat ID only once.
  const [shouldClearOnMount, setShouldClearOnMount] = useState(!!contextProps.newConversation);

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

  const { conversationStorageScope, sessionTag, agentId } = currentProps;
  const { persistedConversationId, updatePersistedConversationId } = usePersistedConversationId(
    conversationStorageScope ?? { sessionTag, agentId }
  );

  const hasFiredChatOpenRef = useRef(false);
  const reportChatOpen = useCallback(
    (reportedAgentId: string, agentCount?: number) => {
      if (hasFiredChatOpenRef.current) return;
      hasFiredChatOpenRef.current = true;

      let kibanaApp: string | undefined;
      const sub = coreStart.application.currentAppId$.subscribe((appId) => {
        kibanaApp = appId;
      });
      sub.unsubscribe();

      coreStart.analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.InappChatOpen, {
        agent_id: reportedAgentId,
        kibana_app: kibanaApp ?? 'unknown',
        ...(agentCount === undefined ? {} : { agent_count: agentCount }),
      });
    },
    [coreStart.analytics, coreStart.application.currentAppId$]
  );

  const setConversationId = useCallback(
    (id?: string) => {
      if (id !== persistedConversationId) {
        updatePersistedConversationId(id);
      }
      setCurrentProps((props) => {
        const pageAgentId = props.conversationStorageScope?.agentId;
        if (!id && pageAgentId) {
          return { ...props, agentId: pageAgentId };
        }
        return id && props.newConversation ? { ...props, newConversation: undefined } : props;
      });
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

  useEffect(() => {
    if (shouldClearOnMount) {
      updatePersistedConversationId(undefined);
      setShouldClearOnMount(false);
    }
  }, [shouldClearOnMount, updatePersistedConversationId]);

  const requestedId = currentProps.conversationId;
  useLayoutEffect(() => {
    if (!requestedId) return;
    updatePersistedConversationId(requestedId);
    setCurrentProps((props) =>
      props.conversationId === requestedId ? { ...props, conversationId: undefined } : props
    );
  }, [requestedId, updatePersistedConversationId]);

  const onDeleteConversation = useCallback(() => {
    setConversationId(undefined);
  }, [setConversationId]);

  const conversationId =
    requestedId ?? (currentProps.newConversation ? undefined : persistedConversationId);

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
    setCurrentProps((prev) => ({
      ...prev,
      agentId: id,
      conversationStorageScope: undefined,
      newConversation: true,
    }));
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
              <ActiveSpaceProvider spaceId={coreStart.http.spaceId}>
                <EmbeddableAgentProvider baseValue={conversationContextValue}>
                  <ChatOpenReporter onResolved={reportChatOpen} />
                  {children}
                </EmbeddableAgentProvider>
              </ActiveSpaceProvider>
            </StreamingProvider>
          </AgentBuilderServicesContext.Provider>
        </QueryClientProvider>
      </I18nProvider>
    </KibanaContextProvider>
  );
};
