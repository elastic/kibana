/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ConversationOriginType, createInternalError } from '@kbn/agent-builder-common';
import type { CallbackConversationResolver } from '@kbn/agent-builder-server';
import { parseSlackThreadKey } from '../../common';
import type { StartInvestigationRequest } from '../../common';
import { INVESTIGATION_STARTED_TRIGGER_ID } from '../../common/workflows/triggers';
import type {
  OpenedInvestigation,
  OpenInvestigationOptions,
} from '../client/investigations_client';
import { InvestigationQuotaDeniedError, InvestigationUnavailableError } from '../client/errors';
import type { NightshiftTelemetryClient } from '../telemetry';
import type { GetTriggerEmitter } from '../types';
import { createQuotaRefusal } from './slack_turn_admission';

const INVESTIGATE_KEYWORD = /^\s*(?:@\S+[^\S\r\n]+)*investigate(?=$|[\s:,])[\s:,]*/i;

interface InvestigateKeywordClient {
  isAvailable: () => Promise<boolean>;
  open: (
    request: StartInvestigationRequest,
    options: OpenInvestigationOptions
  ) => Promise<OpenedInvestigation>;
}

/** Opens an Investigation for an `investigate` Slack mention, else stays an Ask; a thread already holding one is resolved by the agentic_investigations thread resolver first, so a keyword there continues it (closed included) as a plain turn. */
export const createInvestigateKeywordResolver =
  ({
    getClient,
    getTriggerEmitter,
    telemetry,
    getSettingsUrl,
    logger,
  }: {
    getClient: (request: KibanaRequest) => InvestigateKeywordClient;
    getTriggerEmitter: GetTriggerEmitter;
    telemetry?: Pick<NightshiftTelemetryClient, 'reportInvestigationStarted'>;
    getSettingsUrl: (spaceId: string) => string | undefined;
    logger: Logger;
  }): CallbackConversationResolver =>
  async ({ origin, spaceId, request, input }) => {
    const keyword = origin.type === ConversationOriginType.Slack && INVESTIGATE_KEYWORD.exec(input);
    if (!keyword) {
      return undefined;
    }

    const client = getClient(request);
    if (!(await client.isAvailable())) {
      return undefined;
    }

    const subject = { type: 'slack_thread' as const, id: origin.external_conversation_id };
    const slackThread = parseSlackThreadKey(subject.id);
    const message = input.slice(keyword[0].length).trim();
    const opened = await client
      .open(
        {
          subject,
          trigger_type: 'manual',
          ...(message ? { message } : {}),
          ...(slackThread ? { slack_thread: slackThread } : {}),
        },
        { entryPoint: 'slack' }
      )
      .catch((error) => {
        if (error instanceof InvestigationQuotaDeniedError) {
          throw createQuotaRefusal(error.deniedBy, getSettingsUrl(spaceId), error.limit);
        }
        throw error instanceof InvestigationUnavailableError
          ? createInternalError(error.message, { statusCode: 503 })
          : error;
      });

    if (opened.outcome === 'continued') {
      return { conversationId: opened.investigationId };
    }

    getTriggerEmitter(request)?.(INVESTIGATION_STARTED_TRIGGER_ID, {
      investigation_id: opened.investigationId,
      subject,
      trigger_type: 'manual',
      started_at: new Date().toISOString(),
      status: 'running',
    });
    telemetry?.reportInvestigationStarted(opened.startedEvent);
    logger.info(`Opened investigation "${opened.investigationId}" for ${subject.id}`);
    return {
      conversationId: opened.investigationId,
      ...(opened.release ? { release: opened.release } : {}),
    };
  };
