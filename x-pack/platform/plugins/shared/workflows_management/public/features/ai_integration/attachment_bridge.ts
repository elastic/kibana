/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable, Subscription } from 'rxjs';
import type { ActiveConversation, BrowserChatEvent } from '@kbn/agent-builder-browser';
import { isToolUiEvent } from '@kbn/agent-builder-common';
import type { monaco } from '@kbn/monaco';
import { WORKFLOW_YAML_CHANGED_EVENT } from '@kbn/workflows/common/constants';
import type { ProposalTracker } from './proposal_tracker';
import type { ProposalManager } from './proposed_changes';

export interface WorkflowYamlChangedPayload {
  proposalId: string;
  beforeYaml: string;
  afterYaml: string;
  workflowId?: string;
  /** Stable per-editor id; the bridge drops payloads whose id doesn't match. */
  attachmentId?: string;
  name?: string;
  attachmentVersion?: number;
  toolId?: string;
}

export const baseProposalId = (hunkId: string): string => {
  const sep = hunkId.indexOf('::');
  return sep === -1 ? hunkId : hunkId.substring(0, sep);
};

/**
 * Bridge that subscribes to agent builder chat events and dispatches
 * workflow YAML changes to the Monaco ProposalManager.
 *
 * Listens for `workflow:yaml_changed` ToolUiEvents emitted by server-side
 * edit tools. When multiple events arrive in sequence, existing proposals
 * are reverted first (restoring the model to its pre-proposal state) so
 * that the new diff is computed against the user's original content and
 * applied with correct line coordinates.
 *
 * While the editor is read-only, the bridge holds the latest proposal instead
 * of showing it, because the user cannot save it. `applyDeferred` shows it
 * once the editor is editable again.
 */
export class AttachmentBridge {
  private static readonly PROCESSED_PROPOSALS_CAP = 500;

  private subscription: Subscription | null = null;
  private proposalManager: ProposalManager | null = null;
  private tracker: ProposalTracker | null = null;
  private editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | null> | null =
    null;
  private processedProposals = new Set<string>();
  private onError: (err: unknown) => void = () => {};
  private onProposalReceived:
    | ((params: { proposalId: string; toolId: string; workflowId?: string }) => void)
    | undefined;
  private isReadOnly: () => boolean = () => false;
  private onProposalDeferred: (() => void) | undefined;
  private beforeApply: (() => void) | undefined;
  private deferredPayload: WorkflowYamlChangedPayload | null = null;
  private attachmentId: string | undefined;
  private workflowId: string | undefined;
  private conversationId: string | undefined;
  private activeConversationSubscription: Subscription | null = null;
  private getChatEvents$: ((conversationId: string) => Observable<BrowserChatEvent>) | undefined;

  start(
    proposalManager: ProposalManager,
    editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | null>,
    tracker: ProposalTracker,
    options: {
      /**
       * Active conversation binding. The chat UI publishes it for any
       * conversation it renders, and mints the id before the first request, so
       * it is known before any event arrives.
       */
      activeConversation$: Observable<ActiveConversation | null>;
      /** Per-conversation stream, so events from other conversations can't leak in. */
      getChatEvents$: (conversationId: string) => Observable<BrowserChatEvent>;
      onError?: (err: unknown) => void;
      attachmentId?: string;
      /** Saved workflow id, or undefined on the `/workflows/create` route. */
      workflowId?: string;
      onProposalReceived?: (params: {
        proposalId: string;
        toolId: string;
        workflowId?: string;
      }) => void;
      /** Read on every proposal; while true, the proposal waits for `applyDeferred`. */
      isReadOnly?: () => boolean;
      /** Called when the bridge holds a proposal because the editor is read-only. */
      onProposalDeferred?: () => void;
      /**
       * Called right before a proposal is shown in the editor, so the model holds the latest
       * document: a proposal is diffed against it and replaces it.
       */
      beforeApply?: () => void;
    }
  ): void {
    this.proposalManager = proposalManager;
    this.editorRef = editorRef;
    this.tracker = tracker;
    this.onError = options.onError ?? (() => {});
    this.onProposalReceived = options.onProposalReceived;
    this.isReadOnly = options.isReadOnly ?? (() => false);
    this.onProposalDeferred = options.onProposalDeferred;
    this.beforeApply = options.beforeApply;
    this.attachmentId = options.attachmentId;
    this.workflowId = options.workflowId;
    this.getChatEvents$ = options.getChatEvents$;

    this.activeConversationSubscription = options.activeConversation$.subscribe(
      (activeConversation) => {
        // A conversation the UI has not minted an id for yet keeps the current scope.
        if (activeConversation?.id) {
          this.onConversationIdKnown(activeConversation.id);
        }
      }
    );
  }

  private onConversationIdKnown(conversationId: string): void {
    if (this.conversationId === conversationId) return;
    this.conversationId = conversationId;
    if (!this.getChatEvents$) return;

    this.subscription?.unsubscribe();
    this.subscription = this.getChatEvents$(conversationId).subscribe((event) => {
      if (isToolUiEvent(event, WORKFLOW_YAML_CHANGED_EVENT)) {
        try {
          this.handleYamlChanged(event.data.data as WorkflowYamlChangedPayload);
        } catch (err) {
          this.onError(err);
        }
      }
    });
  }

  /** Repoint the guard once the conversation reveals which attachment to track. */
  setAttachmentId(attachmentId: string): void {
    this.attachmentId = attachmentId;
  }

  /**
   * Inject a simulated YAML change for testing purposes. Creates a
   * workflow:yaml_changed payload from the current model content and
   * processes it through the same pipeline as real LLM tool responses.
   */
  injectYamlChange(afterYaml: string): void {
    const editor = this.editorRef?.current;
    const model = editor?.getModel();
    if (!model) return;

    this.handleYamlChanged({
      proposalId: `simulated-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      beforeYaml: model.getValue(),
      afterYaml,
      attachmentId: this.attachmentId,
    });
  }

  /** True while the bridge holds a proposal for a read-only editor. */
  hasDeferred(): boolean {
    return this.deferredPayload !== null;
  }

  /** Shows the proposal held while the editor was read-only. */
  applyDeferred(): void {
    const payload = this.deferredPayload;
    if (!payload || this.isReadOnly()) return;
    this.deferredPayload = null;
    this.applyPayload(payload);
  }

  stop(): void {
    this.subscription?.unsubscribe();
    this.subscription = null;
    this.activeConversationSubscription?.unsubscribe();
    this.activeConversationSubscription = null;
    this.proposalManager = null;
    this.tracker = null;
    this.editorRef = null;
    this.processedProposals.clear();
    this.deferredPayload = null;
    this.isReadOnly = () => false;
    this.onProposalDeferred = undefined;
    this.beforeApply = undefined;
    this.attachmentId = undefined;
    this.workflowId = undefined;
    this.conversationId = undefined;
    this.getChatEvents$ = undefined;
  }

  private handleYamlChanged(payload: WorkflowYamlChangedPayload): void {
    if (!this.proposalManager || !this.tracker) return;

    const { proposalId, workflowId } = payload;

    // Secondary guard on top of the per-conversation scope: even within one
    // conversation, a payload for a different saved workflow must be dropped.
    // Every workflow editor shares one attachment id, so the workflow id is
    // what tells them apart.
    if (this.workflowId && workflowId && workflowId !== this.workflowId) return;
    if (this.workflowId) {
      const payloadAttachmentId = payload.attachmentId ?? workflowId;
      if (payloadAttachmentId && payloadAttachmentId !== this.attachmentId) return;
    } else if (workflowId && workflowId !== this.attachmentId) {
      return;
    }

    if (this.processedProposals.has(proposalId)) return;
    if (this.processedProposals.size >= AttachmentBridge.PROCESSED_PROPOSALS_CAP) {
      this.processedProposals.clear();
    }
    this.processedProposals.add(proposalId);

    if (this.isReadOnly()) {
      // Each proposal holds the full YAML, so the latest one replaces any earlier one.
      this.deferredPayload = payload;
      this.onProposalDeferred?.();
      return;
    }

    this.applyPayload(payload);
  }

  private applyPayload(payload: WorkflowYamlChangedPayload): void {
    const manager = this.proposalManager;
    if (!manager || !this.tracker) return;

    const { proposalId, beforeYaml, afterYaml, attachmentVersion, workflowId, toolId } = payload;
    const resolvedToolId = toolId ?? 'unknown';

    this.tracker.setRecord({
      proposalId,
      status: 'pending',
      beforeYaml,
      afterYaml,
      toolId: resolvedToolId,
      attachmentVersion: attachmentVersion ?? 0,
    });

    this.beforeApply?.();
    manager.applyAfterYaml(afterYaml);

    this.onProposalReceived?.({
      proposalId,
      toolId: resolvedToolId,
      workflowId,
    });
  }
}
