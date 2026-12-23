/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UpdateOriginResponse, VersionedAttachment } from '@kbn/agent-builder-common';
import type { CreateSLOResponse } from '@kbn/slo-schema';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  SLO_DEFINITION_ATTACHMENT_TYPE,
  type SloDefinitionAttachmentData,
} from '../../../../common/agent_builder/slo_definition_attachment';
import { apiTest, DEFAULT_SLO, mergeSloApiHeaders } from '../fixtures';

interface CreateAttachmentResponse {
  attachment: VersionedAttachment<string, SloDefinitionAttachmentData>;
}

const CONVERSATIONS_PATH = 'api/agent_builder/conversations';

apiTest.describe(
  'SLO definition attachment',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let headers: Record<string, string>;
    let conversationId: string;
    let attachmentsPath: string;
    let sloId: string | undefined;

    apiTest.beforeAll(async ({ requestAuth, apiClient }) => {
      const { apiKeyHeader } = await requestAuth.getApiKey('admin');
      headers = {
        ...mergeSloApiHeaders(apiKeyHeader),
        Accept: 'application/json',
        'elastic-api-version': '2023-10-31',
      };

      const response = await apiClient.post<{ id: string }>(CONVERSATIONS_PATH, {
        headers,
        body: { title: 'SLO definition attachment' },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      conversationId = response.body.id;
      attachmentsPath = `${CONVERSATIONS_PATH}/${conversationId}/attachments`;
    });

    apiTest.afterAll(async ({ apiClient, apiServices }) => {
      await apiClient.delete(`${CONVERSATIONS_PATH}/${conversationId}`, { headers });
      if (sloId !== undefined) {
        await apiServices.slo.delete(sloId);
      }
    });

    apiTest('accepts a definition and keeps its wire format', async ({ apiClient }) => {
      const response = await apiClient.post<CreateAttachmentResponse>(attachmentsPath, {
        headers,
        body: { type: SLO_DEFINITION_ATTACHMENT_TYPE, data: { definition: DEFAULT_SLO } },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const [{ data }] = response.body.attachment.versions;
      expect(data.sloId).toBeUndefined();
      expect(data.definition.name).toBe(DEFAULT_SLO.name);
      expect(data.definition.timeWindow).toStrictEqual({ duration: '7d', type: 'rolling' });
      expect(data.definition.objective).toStrictEqual({ target: 0.99 });
    });

    apiTest('accepts a change to an existing SLO', async ({ apiClient }) => {
      const response = await apiClient.post<CreateAttachmentResponse>(attachmentsPath, {
        headers,
        body: {
          type: SLO_DEFINITION_ATTACHMENT_TYPE,
          data: { sloId: 'existing-slo-id', definition: DEFAULT_SLO },
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.attachment.versions[0].data.sloId).toBe('existing-slo-id');
    });

    apiTest('rejects an invalid definition with the reason', async ({ apiClient }) => {
      const response = await apiClient.post<{ message: string }>(attachmentsPath, {
        headers,
        body: {
          type: SLO_DEFINITION_ATTACHMENT_TYPE,
          data: {
            definition: { ...DEFAULT_SLO, timeWindow: { duration: 'a week', type: 'rolling' } },
          },
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toContain('definition.timeWindow');
    });

    apiTest('links the attachment to the SLO created from it', async ({ apiClient }) => {
      const attachmentResponse = await apiClient.post<CreateAttachmentResponse>(attachmentsPath, {
        headers,
        body: { type: SLO_DEFINITION_ATTACHMENT_TYPE, data: { definition: DEFAULT_SLO } },
        responseType: 'json',
      });
      expect(attachmentResponse).toHaveStatusCode(200);
      const { attachment } = attachmentResponse.body;

      const sloResponse = await apiClient.post<CreateSLOResponse>('api/observability/slos', {
        headers,
        body: attachment.versions[0].data.definition,
        responseType: 'json',
      });
      expect(sloResponse).toHaveStatusCode(200);
      sloId = sloResponse.body.id;

      const originResponse = await apiClient.put<UpdateOriginResponse>(
        `${attachmentsPath}/${attachment.id}/origin`,
        { headers, body: { origin: sloId }, responseType: 'json' }
      );

      expect(originResponse).toHaveStatusCode(200);
      expect(originResponse.body.attachment.origin).toBe(sloId);
    });
  }
);
