/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type HttpSetup, buildPath } from '@kbn/core-http-browser';
import type {
  ConversationTemplateInputType,
  FeedbackChipId,
  MetadataFieldValue,
} from '@kbn/agent-builder-common';
import { TEMPLATED_CONVERSATIONS_API_PATH } from '@kbn/agent-builder-common';
import type {
  CreateConversationResponse,
  CreateThreadRequest,
  CreateThreadResponse,
  AddConversationEventsRequestBody,
  AddConversationEventsResponse,
  GetConversationResponse,
  ListConversationsResponse,
  ListThreadsResponse,
  SearchConversationsResponse,
  DeleteConversationResponse,
  MarkPinnedConversationResponse,
  MarkReadConversationResponse,
  RenameConversationResponse,
  SteerConversationRequestBody,
  SteerConversationResponse,
  UpdateConversationAccessControlRequestBody,
  UpdateConversationAccessControlResponse,
} from '../../../common/http_api/conversations';
import type { PatchConversationMetadataResponse } from '../../../common/http_api/patch_metadata';
import type { ReadWorkspaceFileResponse } from '../../../common/http_api/workspace_files';
import type {
  ConversationListOptions,
  ConversationSearchRequestOptions,
  ConversationGetOptions,
  ConversationDeleteOptions,
} from '../../../common/conversations';
import { publicApiPath, internalApiPath } from '../../../common/constants';

export interface TemplatedConversationField {
  name: string;
  input_type: ConversationTemplateInputType;
  description?: string;
  options?: string[];
}

export interface TemplatedConversationSummary {
  id: string;
  name: string;
  description?: string;
  fields: TemplatedConversationField[];
}

export interface TemplatedConversationsStatus {
  enabled: boolean;
  templates: TemplatedConversationSummary[];
}

export class ConversationsService {
  private readonly http: HttpSetup;

  constructor({ http }: { http: HttpSetup }) {
    this.http = http;
  }

  async list({
    agentId,
    page,
    perPage,
    sortOrder,
    pinned,
  }: ConversationListOptions): Promise<ListConversationsResponse> {
    return await this.http.get<ListConversationsResponse>(
      buildPath(`${publicApiPath}/conversations`),
      {
        query: {
          agent_id: agentId,
          page,
          per_page: perPage,
          sort_order: sortOrder,
          pinned,
        },
      }
    );
  }

  async search({
    query,
    filter,
    agentId,
    page,
    perPage,
  }: ConversationSearchRequestOptions): Promise<SearchConversationsResponse> {
    return await this.http.get<SearchConversationsResponse>(
      buildPath(`${internalApiPath}/conversations/_search`),
      {
        query: {
          ...(query ? { query } : {}),
          ...(filter ? { filter } : {}),
          ...(agentId ? { agent_id: agentId } : {}),
          page,
          per_page: perPage,
        },
      }
    );
  }

  async patchMetadata({
    conversationId,
    metadata,
  }: {
    conversationId: string;
    metadata: Record<string, MetadataFieldValue>;
  }): Promise<PatchConversationMetadataResponse> {
    return await this.http.patch<PatchConversationMetadataResponse>(
      buildPath(`${internalApiPath}/conversations/{conversationId}/metadata`, { conversationId }),
      { body: JSON.stringify({ metadata }) }
    );
  }

  /** Registered templates. `enabled` is false when templated-conversation management is off. */
  async getTemplatedConversations(): Promise<TemplatedConversationsStatus> {
    return await this.http.get<TemplatedConversationsStatus>(TEMPLATED_CONVERSATIONS_API_PATH);
  }

  /** Creates an empty conversation so it exists before the first message is sent. */
  async create({
    agentId,
    templateId,
    title,
  }: {
    agentId?: string;
    templateId?: string;
    title?: string;
  }) {
    return await this.http.post<CreateConversationResponse>(
      buildPath(`${publicApiPath}/conversations`),
      {
        body: JSON.stringify({
          agent_id: agentId,
          template_id: templateId,
          title,
        }),
      }
    );
  }

  async createThread({
    parentConversationId,
    cutEventId,
  }: {
    parentConversationId: string;
    cutEventId?: string;
  }): Promise<CreateThreadResponse> {
    const body: CreateThreadRequest = { cut_event_id: cutEventId };
    return await this.http.post<CreateThreadResponse>(
      buildPath(`${internalApiPath}/conversations/{parentConversationId}/threads`, {
        parentConversationId,
      }),
      { body: JSON.stringify(body) }
    );
  }

  /** Lists summaries of all threads started from a parent conversation. */
  async listThreads({
    parentConversationId,
  }: {
    parentConversationId: string;
  }): Promise<ListThreadsResponse> {
    return await this.http.get<ListThreadsResponse>(
      buildPath(`${internalApiPath}/conversations/{parentConversationId}/threads`, {
        parentConversationId,
      })
    );
  }

  async get({ conversationId }: ConversationGetOptions) {
    return await this.http.get<GetConversationResponse>(
      buildPath(`${publicApiPath}/conversations/{conversationId}`, { conversationId })
    );
  }

  async delete({ conversationId }: ConversationDeleteOptions) {
    return await this.http.delete<DeleteConversationResponse>(
      buildPath(`${publicApiPath}/conversations/{conversationId}`, { conversationId })
    );
  }

  async rename({ conversationId, title }: { conversationId: string; title: string }) {
    return await this.http.post<RenameConversationResponse>(
      buildPath(`${internalApiPath}/conversations/{conversationId}/_rename`, { conversationId }),
      {
        body: JSON.stringify({ title }),
      }
    );
  }

  async steer({
    conversationId,
    message,
    eventId,
  }: {
    conversationId: string;
    message: string;
    eventId: string;
  }) {
    const body: SteerConversationRequestBody = { message, event_id: eventId };
    return await this.http.post<SteerConversationResponse>(
      buildPath(`${internalApiPath}/conversations/{conversationId}/_steer`, { conversationId }),
      { body: JSON.stringify(body) }
    );
  }

  async updateReadStatus({
    conversationId,
    read,
  }: {
    conversationId: string;
    read: boolean;
  }): Promise<MarkReadConversationResponse> {
    return await this.http.post<MarkReadConversationResponse>(
      buildPath(`${internalApiPath}/conversations/{conversationId}/_mark_read`, { conversationId }),
      { body: JSON.stringify({ read }) }
    );
  }

  async submitRoundFeedback({
    conversationId,
    executionId,
    vote,
    chips,
    comment,
  }: {
    conversationId: string;
    executionId: string;
    vote: 'up' | 'down' | null;
    chips?: FeedbackChipId[];
    comment?: string;
  }): Promise<void> {
    await this.http.post(
      buildPath(
        `${internalApiPath}/conversations/{conversationId}/executions/{executionId}/_feedback`,
        { conversationId, executionId }
      ),
      { body: JSON.stringify({ vote, chips, comment }) }
    );
  }

  async updatePinnedStatus({
    conversationId,
    pinned,
  }: {
    conversationId: string;
    pinned: boolean;
  }): Promise<MarkPinnedConversationResponse> {
    return await this.http.post<MarkPinnedConversationResponse>(
      buildPath(`${internalApiPath}/conversations/{conversationId}/_set_pinned`, {
        conversationId,
      }),
      { body: JSON.stringify({ pinned }) }
    );
  }

  async updateAccessControl({
    conversationId,
    accessControl,
  }: {
    conversationId: string;
    accessControl: UpdateConversationAccessControlRequestBody;
  }): Promise<UpdateConversationAccessControlResponse> {
    return await this.http.put<UpdateConversationAccessControlResponse>(
      `${publicApiPath}/conversations/${conversationId}/access_control`,
      {
        body: JSON.stringify(accessControl),
      }
    );
  }

  async addEvents({
    conversationId,
    events,
  }: AddConversationEventsRequestBody & {
    conversationId: string;
  }): Promise<AddConversationEventsResponse> {
    return await this.http.post<AddConversationEventsResponse>(
      buildPath(`${publicApiPath}/conversations/{conversationId}/_add_events`, { conversationId }),
      { body: JSON.stringify({ events }) }
    );
  }

  async readWorkspaceFile({
    conversationId,
    path,
  }: {
    conversationId: string;
    path: string;
  }): Promise<ReadWorkspaceFileResponse> {
    return await this.http.get<ReadWorkspaceFileResponse>(
      buildPath(`${internalApiPath}/conversations/{conversationId}/files`, { conversationId }),
      { query: { path } }
    );
  }
}
