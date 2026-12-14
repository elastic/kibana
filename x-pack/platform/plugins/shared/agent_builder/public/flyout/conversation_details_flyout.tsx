/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Component, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import { FlyoutTemplate } from '@kbn/flyout-template';
import type { FlyoutBodyCalloutLevel, FlyoutTemplateProps } from '@kbn/flyout-template';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import type { Conversation } from '@kbn/agent-builder-common';
import type {
  ConversationTemplateDetailsFlyoutDescriptor,
  ConversationTemplateDetailsFlyoutModule,
  ConversationTemplateDetailsFlyoutRenderProps,
  ConversationTemplateTabDefinition,
} from '@kbn/agent-builder-browser';
import {
  BUILTIN_TAB_IDS,
  TEMPLATED_CONVERSATION_TAB_IDS,
  CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY,
} from '@kbn/agent-builder-browser';
import type { ConversationsService } from '../services/conversations/conversations_service';
import type { ConversationTemplatesService } from '../services/conversation_templates';
import { useConversation } from '../application/hooks/use_conversation';
import { useAgentBuilderServices } from '../application/hooks/use_agent_builder_service';
import { useConversationFlyoutWidthProps } from './conversation_details_flyout_width';

export const FLYOUT_TITLE = i18n.translate('xpack.agentBuilder.conversationDetailsFlyout.title', {
  defaultMessage: 'Summary',
});

const ERROR_BODY = i18n.translate('xpack.agentBuilder.conversationDetailsFlyout.errorBody', {
  defaultMessage: 'Something went wrong while loading this conversation.',
});

const NO_SUMMARY_BODY = i18n.translate(
  'xpack.agentBuilder.conversationDetailsFlyout.noSummaryBody',
  {
    defaultMessage: 'There is no summary for this conversation.',
  }
);

const TAB_BAR_LABEL = i18n.translate('xpack.agentBuilder.conversationDetailsFlyout.tabBarLabel', {
  defaultMessage: 'Summary tabs',
});

/**
 * Zone test subjects, set explicitly so they are the same in both hosts. Derived ones would carry
 * the host's root subject (`-live` or `-snapshot`).
 */
const TEST_SUBJ = {
  header: 'agentBuilderConversationDetailsFlyoutHeader',
  body: 'agentBuilderConversationDetailsFlyoutBody',
  footer: 'agentBuilderConversationDetailsFlyoutFooter',
  tabBar: 'agentBuilderConversationDetailsFlyoutTabs',
  tab: (tabId: string) => `agentBuilderConversationDetailsFlyoutTab-${tabId}`,
};

const POLL_INTERVAL_MS = 5_000;

const isNotFoundError = (error: IHttpFetchError | null): boolean => error?.response?.status === 404;

type ResolvedTab = ConversationTemplateTabDefinition & { id: string };

const buildTabs = (
  conversation: Conversation,
  conversationTemplatesService: ConversationTemplatesService,
  templatedConversationsEnabled = false
): ResolvedTab[] => {
  const definition = conversation.template_id
    ? conversationTemplatesService.getTemplateUIDefinition(conversation.template_id)
    : undefined;

  const builtinTabIds: readonly string[] = BUILTIN_TAB_IDS;
  const templateTabIds = (definition?.tabs ?? []).filter((id) => !builtinTabIds.includes(id));
  const caseTabIds =
    templatedConversationsEnabled && conversation.template_id
      ? TEMPLATED_CONVERSATION_TAB_IDS.filter((id) => !templateTabIds.includes(id))
      : [];
  const tabIds = [...templateTabIds, ...caseTabIds, ...builtinTabIds];

  return tabIds.flatMap((id) => {
    const tab = conversationTemplatesService.getTab(id);
    return tab ? [{ id, ...tab }] : [];
  });
};

const useTemplatedConversationsEnabled = (
  conversationsService?: Pick<ConversationsService, 'getTemplatedConversations'>
): boolean => {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (typeof conversationsService?.getTemplatedConversations !== 'function') {
      return;
    }
    let cancelled = false;
    conversationsService
      .getTemplatedConversations()
      .then((status) => {
        if (!cancelled) {
          setEnabled(status.enabled);
        }
      })
      .catch(() => {
        // Tabs stay hidden when the status request fails.
      });
    return () => {
      cancelled = true;
    };
  }, [conversationsService]);
  return enabled;
};

const LoadingDeclaration = ({ onClose }: { onClose: () => void }) => (
  <FlyoutTemplate onClose={onClose}>
    <FlyoutTemplate.Header title={FLYOUT_TITLE} isLoading data-test-subj={TEST_SUBJ.header} />
    <FlyoutTemplate.Body data-test-subj={TEST_SUBJ.body} />
  </FlyoutTemplate>
);

const MessageDeclaration = ({
  onClose,
  level,
  title,
}: {
  onClose: () => void;
  level: FlyoutBodyCalloutLevel;
  title: string;
}) => (
  <FlyoutTemplate onClose={onClose}>
    <FlyoutTemplate.Header title={FLYOUT_TITLE} data-test-subj={TEST_SUBJ.header} />
    <FlyoutTemplate.Body data-test-subj={TEST_SUBJ.body}>
      <FlyoutTemplate.Body.Callout level={level} title={title} />
    </FlyoutTemplate.Body>
  </FlyoutTemplate>
);

const ErrorDeclaration = ({ onClose }: { onClose: () => void }) => (
  <MessageDeclaration onClose={onClose} level="danger" title={ERROR_BODY} />
);

const NoSummaryDeclaration = ({ onClose }: { onClose: () => void }) => (
  <MessageDeclaration onClose={onClose} level="info" title={NO_SUMMARY_BODY} />
);

interface DetailsTemplateProps extends ConversationTemplateDetailsFlyoutRenderProps {
  descriptor: ConversationTemplateDetailsFlyoutDescriptor | undefined;
  tabs: ResolvedTab[];
  selectedTabId: string | undefined;
  onTabChange: (tabId: string) => void;
  onClose: () => void;
}

/** The flyout's parts: the template's header and footer, and the conversation's tabs. */
const DetailsTemplate = ({
  descriptor,
  tabs,
  selectedTabId,
  onTabChange,
  onClose,
  ...renderProps
}: DetailsTemplateProps) => {
  const header = descriptor?.header ?? { title: FLYOUT_TITLE };
  const footer = descriptor?.footer;
  const SingleTabContent = tabs[0]?.content;

  let tabRootProps: Pick<
    FlyoutTemplateProps,
    'tabs' | 'tabBarProps' | 'selectedTabId' | 'onTabChange'
  > = {};
  let bodyContent: ReactNode = SingleTabContent && <SingleTabContent {...renderProps} />;
  if (tabs.length > 1) {
    tabRootProps = {
      tabs: tabs.map(({ id, label }) => ({ id, label, 'data-test-subj': TEST_SUBJ.tab(id) })),
      tabBarProps: { 'aria-label': TAB_BAR_LABEL, 'data-test-subj': TEST_SUBJ.tabBar },
      selectedTabId,
      onTabChange,
    };
    bodyContent = tabs.map(({ id, content: TabContent }) => (
      <FlyoutTemplate.Body.TabPanel key={id} tabId={id}>
        <TabContent {...renderProps} />
      </FlyoutTemplate.Body.TabPanel>
    ));
  }

  return (
    <FlyoutTemplate onClose={onClose} {...tabRootProps}>
      <FlyoutTemplate.Header
        title={header.title}
        description={header.description}
        isLoading={header.isLoading}
        loadingLabel={header.loadingLabel}
        data-test-subj={TEST_SUBJ.header}
      >
        {header.metaBlocks?.map((block, index) => (
          <FlyoutTemplate.Header.MetaBlock key={block.id ?? index} {...block} />
        ))}
        {header.badges?.map((badge, index) => (
          <FlyoutTemplate.Header.Badge key={badge.id ?? index} {...badge} />
        ))}
        {header.infoBlocks?.map((block, index) => (
          <FlyoutTemplate.Header.InfoBlock key={block.id ?? index} {...block} />
        ))}
      </FlyoutTemplate.Header>
      <FlyoutTemplate.Body data-test-subj={TEST_SUBJ.body}>{bodyContent}</FlyoutTemplate.Body>
      {(footer?.primary || footer?.secondary) && (
        <FlyoutTemplate.Footer data-test-subj={TEST_SUBJ.footer}>
          {footer.secondary && <FlyoutTemplate.Footer.SecondaryAction {...footer.secondary} />}
          {footer.primary && <FlyoutTemplate.Footer.PrimaryAction {...footer.primary} />}
        </FlyoutTemplate.Footer>
      )}
    </FlyoutTemplate>
  );
};

type DetailsLoader = () => Promise<ConversationTemplateDetailsFlyoutModule>;
type LoadedDetailsProps = Omit<DetailsTemplateProps, 'descriptor'>;

const loadedDetailsByLoader = new WeakMap<DetailsLoader, ComponentType<LoadedDetailsProps>>();
// React keeps a rejected lazy component rejected, so a failed load needs a fresh one. The rejection
// is recorded when the load fails, because the flyout that started it may have closed by then. The
// lazy component renders under its own Suspense: a retry after the rejection then re-renders only
// that subtree, and `getLoadedDetails` is not asked for another component while the error shows. A
// render error leaves the loaded module cached, so the other open flyouts stay mounted.
const rejectedLoadedDetails = new WeakSet<ComponentType<LoadedDetailsProps>>();

/**
 * One lazy component per template loader, so the module loads the first time a flyout for the
 * template opens and every later open renders it straight away.
 */
const getLoadedDetails = (load: DetailsLoader): ComponentType<LoadedDetailsProps> => {
  const cached = loadedDetailsByLoader.get(load);
  if (cached && !rejectedLoadedDetails.has(cached)) {
    return cached;
  }
  const LoadedDetails: ComponentType<LoadedDetailsProps> = React.lazy(async () => {
    let loaded: ConversationTemplateDetailsFlyoutModule;
    try {
      loaded = await load();
    } catch (error) {
      rejectedLoadedDetails.add(LoadedDetails);
      throw error;
    }
    const { useDetailsFlyout, Provider } = loaded;
    const Details = ({
      conversation,
      isOpenedFromChat,
      refetchConversation,
      ...rest
    }: LoadedDetailsProps) => {
      const descriptor = useDetailsFlyout({ conversation, isOpenedFromChat, refetchConversation });
      return (
        <DetailsTemplate
          descriptor={descriptor}
          conversation={conversation}
          isOpenedFromChat={isOpenedFromChat}
          refetchConversation={refetchConversation}
          {...rest}
        />
      );
    };
    const WithProvider = (props: LoadedDetailsProps) =>
      Provider ? (
        <Provider>
          <Details {...props} />
        </Provider>
      ) : (
        <Details {...props} />
      );
    return { default: WithProvider };
  });
  loadedDetailsByLoader.set(load, LoadedDetails);
  return LoadedDetails;
};

/** Shows the error state when a template's module fails to load or its flyout fails to render. */
class DetailsErrorBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { hasError: boolean }
> {
  public state = { hasError: false };

  public static getDerivedStateFromError() {
    return { hasError: true };
  }

  public render() {
    if (this.state.hasError) {
      return <ErrorDeclaration onClose={this.props.onClose} />;
    }
    return this.props.children;
  }
}

export interface ConversationDetailsFlyoutContentProps {
  isOpenedFromChat: boolean;
  conversation: Conversation;
  conversationTemplatesService: ConversationTemplatesService;
  /** When true, a templated conversation also shows the shared attachments and timeline tabs. */
  templatedConversationsEnabled?: boolean;
  refetchConversation?: () => Promise<void>;
  onClose: () => void;
}

/** Presentational only — renders whatever conversation it is given; not responsible for data fetching. */
export const ConversationDetailsFlyoutContent = ({
  isOpenedFromChat,
  conversation,
  conversationTemplatesService,
  templatedConversationsEnabled,
  refetchConversation,
  onClose,
}: ConversationDetailsFlyoutContentProps) => {
  const [selectedTabId, setSelectedTabId] = useState<string | undefined>(undefined);

  useEffect(() => {
    setSelectedTabId(undefined);
  }, [conversation.id]);

  const tabs = useMemo(
    () => buildTabs(conversation, conversationTemplatesService, templatedConversationsEnabled),
    [conversation, conversationTemplatesService, templatedConversationsEnabled]
  );
  const effectiveSelectedTabId = selectedTabId ?? tabs[0]?.id;
  const definition = conversation.template_id
    ? conversationTemplatesService.getTemplateUIDefinition(conversation.template_id)
    : undefined;
  const detailsFlyout = definition?.detailsFlyout;
  const renderProps = { conversation, isOpenedFromChat, refetchConversation };

  if (detailsFlyout?.load) {
    const LoadedDetails = getLoadedDetails(detailsFlyout.load);
    return (
      <DetailsErrorBoundary key={conversation.id} onClose={onClose}>
        <Suspense fallback={<LoadingDeclaration onClose={onClose} />}>
          <LoadedDetails
            {...renderProps}
            tabs={tabs}
            selectedTabId={effectiveSelectedTabId}
            onTabChange={setSelectedTabId}
            onClose={onClose}
          />
        </Suspense>
      </DetailsErrorBoundary>
    );
  }

  if (tabs.length === 0) {
    return <NoSummaryDeclaration onClose={onClose} />;
  }

  return (
    <DetailsTemplate
      descriptor={undefined}
      {...renderProps}
      tabs={tabs}
      selectedTabId={effectiveSelectedTabId}
      onTabChange={setSelectedTabId}
      onClose={onClose}
    />
  );
};

export interface ConversationDetailsFlyoutSnapshotProps {
  conversationId: string;
  conversationsService: ConversationsService;
  conversationTemplatesService: ConversationTemplatesService;
  onNotFound?: () => void;
  onClose: () => void;
  onConversationUpdated?: () => void;
}

/**
 * Snapshot variant backed by an isolated, per-open query cache. Opened outside chat, where nothing
 * else invalidates the conversation, so it polls while open and hands registered content a way to
 * refetch on demand.
 */
export const ConversationDetailsFlyoutSnapshot = ({
  conversationId,
  conversationsService,
  conversationTemplatesService,
  onNotFound,
  onClose,
  onConversationUpdated,
}: ConversationDetailsFlyoutSnapshotProps) => {
  const {
    data: conversation,
    error,
    isLoading,
    refetch,
  } = useQuery<Conversation, IHttpFetchError>({
    queryKey: ['conversation-details-flyout-snapshot', conversationId],
    queryFn: () => conversationsService.get({ conversationId }),
    retry: (failureCount, httpError) => !isNotFoundError(httpError) && failureCount < 3,
    refetchInterval: (data, query) =>
      isNotFoundError(query.state.error) ? false : POLL_INTERVAL_MS,
  });

  const isNotFound = isNotFoundError(error);
  useEffect(() => {
    if (isNotFound) {
      onNotFound?.();
    }
  }, [isNotFound, onNotFound]);

  const refetchConversation = useCallback(async () => {
    await refetch();
    onConversationUpdated?.();
  }, [refetch, onConversationUpdated]);
  const templatedConversationsEnabled = useTemplatedConversationsEnabled(conversationsService);

  if (isLoading) {
    return <LoadingDeclaration onClose={onClose} />;
  }

  if (!conversation) {
    return <ErrorDeclaration onClose={onClose} />;
  }

  return (
    <ConversationDetailsFlyoutContent
      isOpenedFromChat={false}
      conversation={conversation}
      conversationTemplatesService={conversationTemplatesService}
      templatedConversationsEnabled={templatedConversationsEnabled}
      refetchConversation={refetchConversation}
      onClose={onClose}
    />
  );
};

export interface ConversationDetailsFlyoutProps {
  onClose: () => void;
}

/** Live variant backed by the active conversation cache. */
export const ConversationDetailsFlyout = ({ onClose }: ConversationDetailsFlyoutProps) => {
  const { conversation, isLoading } = useConversation();
  const { conversationTemplatesService, conversationsService } = useAgentBuilderServices();
  const templatedConversationsEnabled = useTemplatedConversationsEnabled(conversationsService);
  const widthProps = useConversationFlyoutWidthProps();

  const trailingActions = useMemo(() => {
    if (!conversation?.template_id) {
      return undefined;
    }
    const definition = conversationTemplatesService.getTemplateUIDefinition(
      conversation.template_id
    );
    return definition?.detailsFlyout?.trailingActions?.({ conversation });
  }, [conversation, conversationTemplatesService]);

  let content: ReactNode;
  if (conversation) {
    content = (
      <ConversationDetailsFlyoutContent
        isOpenedFromChat
        conversation={conversation}
        conversationTemplatesService={conversationTemplatesService}
        templatedConversationsEnabled={templatedConversationsEnabled}
        onClose={onClose}
      />
    );
  } else if (isLoading) {
    content = <LoadingDeclaration onClose={onClose} />;
  } else {
    content = <ErrorDeclaration onClose={onClose} />;
  }

  return (
    <FlyoutTemplate.Frame
      onClose={onClose}
      session="start"
      historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
      flyoutMenuProps={{ title: FLYOUT_TITLE, trailingActions }}
      {...widthProps}
      type="push"
      role="region"
      data-test-subj="agentBuilderConversationDetailsFlyout-live"
    >
      {content}
    </FlyoutTemplate.Frame>
  );
};
