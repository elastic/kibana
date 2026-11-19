/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, combineLatest, map, type Observable } from 'rxjs';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import type { BrowserApiToolDefinition } from '@kbn/agent-builder-browser/tools/browser_api_tool';
import type {
  EmbeddableConversationCallbacks,
  EmbeddableConversationProps,
} from '../embeddable/types';

/** The part of a caller's chat config that applies to the secondary app's conversation. */
export type SecondaryChatConfig = Pick<
  EmbeddableConversationProps,
  'attachments' | 'browserApiTools'
>;

export type SecondaryChatCallbacks = Pick<
  EmbeddableConversationCallbacks,
  'addAttachment' | 'removeAttachmentById'
>;

/**
 * Receives Agent Builder chat API calls while Agent Builder is the secondary app, in place of the
 * sidebar. The routed conversation reads {@link SecondaryChat.config$} and registers its callbacks.
 */
export class SecondaryChat {
  private readonly callerConfig = new BehaviorSubject<EmbeddableConversationProps>({});
  private readonly secondaryTools = new BehaviorSubject<Array<BrowserApiToolDefinition<any>>>([]);
  private callbacks?: SecondaryChatCallbacks;

  /** The primary app's context plus the tools the secondary app always offers. */
  public readonly config$: Observable<SecondaryChatConfig> = combineLatest([
    this.callerConfig,
    this.secondaryTools,
  ]).pipe(
    map(([{ attachments, browserApiTools = [] }, tools]) => ({
      attachments,
      browserApiTools: [...browserApiTools, ...tools],
    }))
  );

  public registerCallbacks = (callbacks: SecondaryChatCallbacks | undefined) => {
    this.callbacks = callbacks;
  };

  public setSecondaryTools(tools: Array<BrowserApiToolDefinition<any>>) {
    this.secondaryTools.next(tools);
  }

  public setConfig(config: EmbeddableConversationProps) {
    this.callerConfig.next(config);
  }

  public mergeConfig(config: EmbeddableConversationProps) {
    if (!Object.keys(config).length) return;
    this.callerConfig.next({ ...this.callerConfig.value, ...config });
  }

  public clearConfig() {
    this.setConfig({});
  }

  public addAttachment(attachment: AttachmentInput) {
    this.callbacks?.addAttachment(attachment);
  }

  public removeAttachment(attachmentId: string) {
    this.callbacks?.removeAttachmentById(attachmentId);
  }
}
