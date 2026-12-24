/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, Subscription, debounceTime, merge } from 'rxjs';
import type { ApplicationStart, SecondaryApplicationStart } from '@kbn/core-application-browser';
import type {
  EmbeddableConversationProps,
  OpenConversationSidebarOptions,
} from '@kbn/agent-builder-browser';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { Storage } from '@kbn/kibana-utils-browser';
import { AGENTBUILDER_APP_ID } from '../../common/features';
import { storageKeys } from '../application/storage_keys';
import { appPaths } from '../application/utils/app_paths';
import { searchParamNames } from '../application/search_param_names';

type Attachments = ConversationAttachment[] | undefined;
const scopeKey = ({ sessionTag, agentId }: EmbeddableConversationProps) =>
  storageKeys.getLastConversationKey(sessionTag, agentId);

export class PanelChat {
  private readonly storage = new Storage(window.localStorage);
  private readonly subscriptions = new Subscription();
  private readonly active = new BehaviorSubject<EmbeddableConversationProps | undefined>(undefined);
  readonly config$ = this.active.asObservable();
  public get config() {
    return this.active.value;
  }

  private page?: EmbeddableConversationProps;
  private storageKey?: string;
  private restoring = false;
  private opening = false;
  private onClose?: () => void;
  private route?: { id?: string; agentId?: string };
  private viewingChat = false;
  private readonly chatRef = { close: () => this.close() };

  constructor(
    private readonly application: Pick<ApplicationStart, 'currentAppId$' | 'navigateToApp'>,
    private readonly secondary: SecondaryApplicationStart
  ) {
    let primaryApp: string | undefined;
    this.subscriptions.add(
      application.currentAppId$.subscribe((id) => {
        if (
          this.restoring &&
          primaryApp &&
          primaryApp !== AGENTBUILDER_APP_ID &&
          primaryApp !== id
        ) {
          this.restoring = false;
          this.storageKey = undefined;
        }
        primaryApp = id;
      })
    );

    this.subscriptions.add(
      secondary.currentAppId$.subscribe((id) => {
        // Core opens the panel itself on dock and reload. Keep its route through page re-registration.
        if (id === AGENTBUILDER_APP_ID && !this.opening) {
          this.restoring = true;
          this.storageKey = this.page && scopeKey(this.page);
          this.route = undefined;
          this.active.next({ attachments: this.config?.attachments, ...this.page });
        }
      })
    );

    // Promotion empties the panel before Core navigates to Full view in the same turn.
    this.subscriptions.add(
      merge(secondary.currentAppId$, secondary.canDock$)
        .pipe(debounceTime(0))
        .subscribe(() => {
          if (this.config && !this.isOpen() && !secondary.canDock()) {
            this.finish();
          }
        })
    );
  }

  isOpen = () => this.secondary.getCurrentAppId() === AGENTBUILDER_APP_ID;

  open(options: OpenConversationSidebarOptions = {}) {
    const { conversationId, onClose, ...overrides } = options;
    const config = Object.keys(overrides).length > 0 || onClose ? overrides : (this.page ?? {});
    if (!this.isOpen() || onClose) this.onClose = onClose;
    this.restoring = false;
    // A known conversation uses its own agent and default settings, but belongs to the page's scope.
    this.select(conversationId ? {} : config, conversationId);
    return { chatRef: this.chatRef };
  }

  setPage(config: EmbeddableConversationProps) {
    this.page = config;
    // A previously bound route with no mounted conversation means the user left chat for another view.
    if (!this.isOpen() || (this.route && !this.viewingChat)) return;

    const key = scopeKey(config);
    const keepRoute = this.restoring && (!this.storageKey || this.storageKey === key);
    if (keepRoute) {
      this.storageKey = key;
    }
    const changeConversation =
      key !== this.storageKey || config.newConversation || this.config?.newConversation;
    if (!keepRoute && changeConversation) {
      this.restoring = false;
      this.select(config);
    } else {
      this.active.next(this.route?.id ? { ...config, initialMessage: undefined } : config);
    }
    return { chatRef: this.chatRef };
  }

  clearPage() {
    this.page = undefined;
    if (this.config) {
      this.active.next({
        ...this.config,
        browserApiTools: undefined,
        conversationStarters: undefined,
      });
    }
  }

  private select(config: EmbeddableConversationProps, requestedId?: string) {
    this.storageKey = scopeKey(requestedId ? (this.page ?? {}) : config);
    const saved = this.storage.get(this.storageKey);
    const id =
      requestedId ?? (config.newConversation || typeof saved !== 'string' ? undefined : saved);
    if (requestedId) this.storage.set(this.storageKey, requestedId);
    // The sidebar only clears the saved ID on a fresh mount. A live page reset just hides it.
    if (config.newConversation && !this.isOpen()) this.storage.remove(this.storageKey);

    const { agentId } = config;
    const active = id ? { ...config, initialMessage: undefined } : config;
    if (
      this.viewingChat &&
      this.route &&
      this.route.id === id &&
      (!agentId || this.route.agentId === agentId)
    ) {
      this.active.next(active);
      return;
    }

    // Let the existing redirects resolve a saved conversation's agent or the space's default agent.
    const path = id
      ? appPaths.legacy.conversation({ conversationId: id })
      : agentId
        ? appPaths.agent.conversations.new({ agentId })
        : appPaths.root;

    this.route = undefined;
    this.active.next(active);
    if (this.secondary.canDock()) {
      void this.application.navigateToApp(AGENTBUILDER_APP_ID, { path });
      return;
    }
    this.opening = true;
    try {
      this.secondary.open(AGENTBUILDER_APP_ID, {
        path: `${path}?${searchParamNames.sidebarCollapsed}=true`,
      });
    } finally {
      this.opening = false;
    }
  }

  bindRoute(id?: string, agentId?: string, locationAttachments?: Attachments) {
    const previous = this.route;
    this.route = { id, agentId };
    this.viewingChat = true;
    if (previous && (previous.id !== id || previous.agentId !== agentId)) {
      this.restoring = false;
      // Creating a chat changes its route before the stream removes the sent attachments.
      if (previous.id || locationAttachments) this.updateAttachments(locationAttachments);
      this.resetInitialMessage();
    }
    if (this.isOpen() && !this.restoring && this.storageKey) {
      if (id) {
        this.storage.set(this.storageKey, id);
        if (this.config?.newConversation) {
          this.active.next({ ...this.config, newConversation: undefined });
        }
      } else if (!this.config?.newConversation) {
        this.storage.remove(this.storageKey);
      }
    }
    return () => {
      this.viewingChat = false;
    };
  }

  resetInitialMessage = () => {
    if (this.config?.initialMessage) {
      this.active.next({
        ...this.config,
        initialMessage: undefined,
        autoSendInitialMessage: false,
      });
    }
  };

  updateAttachments = (update: Attachments | ((previous: Attachments) => Attachments)) => {
    if (!this.config) return;
    const attachments = typeof update === 'function' ? update(this.config.attachments) : update;
    this.active.next({ ...this.config, attachments });
  };

  close() {
    if (this.isOpen()) {
      this.secondary.close();
      this.finish();
    }
  }

  private finish() {
    const onClose = this.onClose;
    this.onClose = undefined;
    this.storageKey = undefined;
    this.route = undefined;
    this.viewingChat = false;
    this.restoring = false;
    this.active.next(undefined);
    onClose?.();
  }

  stop() {
    this.subscriptions.unsubscribe();
    this.active.complete();
  }
}
