/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { OptimisticAttachments } from '../../utils/build_optimistic_attachments';

export type StreamType = 'send' | 'resume' | 'attach';

export interface ActiveStream {
  type: StreamType;
  /** The stream that registered this entry. Only that stream clears it again. */
  streamId: string;
  /** The server reported `execution_started`, so the run exists and can be stopped. */
  started?: boolean;
  /** Stop was pressed; the server is winding the run down. */
  cancelling?: boolean;
  /** The attachments the send carried. They stay in the composer until the answer ends. */
  attachments?: ConversationAttachment[];
}

/** Stamped on the mutation vars by the provider, carrying the entry's `streamId` to its owner. */
export interface StreamOwner {
  streamId: string;
}

/**
 * What a refused send carried. It waits here until the input of that conversation takes it back,
 * because the input that sent it can be gone by then (a new chat moves to its new conversation).
 */
export interface UnsentInput {
  /** The message text, with its file links, so the chips come back. */
  message: string;
  attachments: ConversationAttachment[];
}

export interface StreamRecord {
  pendingMessage?: string;
  pendingAttachments?: OptimisticAttachments;
  unsentInput?: UnsentInput;
}
