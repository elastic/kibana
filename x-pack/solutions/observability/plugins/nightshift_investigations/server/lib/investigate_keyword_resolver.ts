/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ConversationOriginType, createInternalError } from '@kbn/agent-builder-common';
import type { CallbackConversationResolver } from '@kbn/agent-builder-server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import { parseSlackThreadKey } from '../../common';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import { InvestigationQuotaDeniedError, InvestigationUnavailableError } from '../client/errors';
import { rethrowInvestigationClientError } from '../routes/rethrow_investigation_client_error';
import type { NightshiftTelemetryClient } from '../telemetry';
import { createQuotaRefusal } from './slack_turn_admission';

const INVESTIGATE_KEYWORD = /^\s*(?:@\S+[^\S\r\n]+)*investigate(?=$|[\s:,])[\s:,]*/i;

// Converse only needs agentBuilder:read, so the write privilege every other open path requires is checked here.
const canOpenInvestigation = async (
  security: SecurityPluginStart | undefined,
  request: KibanaRequest
): Promise<boolean> => {
  if (!security) {
    return false;
  }
  const { authz } = security;
  if (!authz.mode.useRbacForRequest(request)) {
    return true;
  }
  const { hasAllRequested } = await authz.checkPrivilegesDynamicallyWithRequest(request)({
    kibana: [authz.actions.api.get('agentBuilder:write')],
  });
  return hasAllRequested;
};

/** Opens an Investigation for a Slack mention that leads with `investigate`; a claimed thread is resolved first by the agentic_investigations thread resolver. */
export const createInvestigateKeywordResolver =
  ({
    getClient,
    getSecurity,
    telemetry,
    getSettingsUrl,
    logger,
  }: {
    getClient: (
      request: KibanaRequest
    ) => Pick<NightshiftInvestigationsClient, 'isAvailable' | 'open'>;
    getSecurity: () => SecurityPluginStart | undefined;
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

    if (!(await canOpenInvestigation(getSecurity(), request))) {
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
          message: message || undefined,
          slack_thread: slackThread,
        },
        { entryPoint: 'slack' }
      )
      .catch((error) => {
        if (error instanceof InvestigationQuotaDeniedError) {
          throw createQuotaRefusal(error.deniedBy, getSettingsUrl(spaceId), error.limit);
        }
        // Agent Builder turns a 5xx Boom into a bare 500, so a 503 needs its own error; the 4xx Boom errors the routes map surface with their status.
        if (error instanceof InvestigationUnavailableError) {
          throw createInternalError(error.message, { statusCode: 503 });
        }
        return rethrowInvestigationClientError(error);
      });

    if (opened.outcome === 'continued') {
      return { conversationId: opened.investigationId };
    }

    // No started trigger here: Agent Builder can still refuse the turn, and the release then rolls the Investigation back.
    telemetry?.reportInvestigationStarted(opened.startedEvent);
    logger.info(`Opened investigation "${opened.investigationId}" for ${subject.id}`);
    return { conversationId: opened.investigationId, release: opened.release };
  };
