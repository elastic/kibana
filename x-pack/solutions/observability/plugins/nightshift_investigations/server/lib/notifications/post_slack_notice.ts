/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { brandSpaceId } from '@kbn/core-spaces-common';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';

export interface SlackNoticeTarget {
  connectorId: string;
  channel: string;
  threadTs?: string;
}

export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Never throws, and one failed target does not stop the rest. */
export const postSlackNotice = async ({
  getActions,
  request,
  spaceId,
  targets,
  text,
  shouldPost,
  signal,
  logger,
}: {
  getActions: () => ActionsPluginStart | undefined;
  request: KibanaRequest;
  spaceId: string;
  targets: SlackNoticeTarget[];
  text: string;
  shouldPost?: (target: SlackNoticeTarget) => Promise<boolean>;
  signal?: AbortSignal;
  logger: Pick<Logger, 'warn'>;
}): Promise<void> => {
  let actionsClient:
    | Awaited<ReturnType<ActionsPluginStart['getActionsClientWithRequestInSpace']>>
    | undefined;
  for (const target of targets) {
    if (signal?.aborted) return;
    const { connectorId, channel, threadTs } = target;
    try {
      if (shouldPost && !(await shouldPost(target))) continue;
      if (!actionsClient) {
        const actions = getActions();
        if (!actions) {
          logger.warn('Could not post the Slack notice: actions plugin is unavailable');
          return;
        }
        actionsClient = await actions.getActionsClientWithRequestInSpace(
          request,
          brandSpaceId(spaceId)
        );
      }
      const response = await actionsClient.execute({
        actionId: connectorId,
        signal,
        params: {
          subAction: 'sendMessage',
          subActionParams: { channel, text, ...(threadTs ? { threadTs } : {}) },
        },
      });
      if (response.status !== 'ok') {
        logger.warn(
          `Could not post the Slack notice to ${channel}: ${
            response.serviceMessage || response.message || 'Slack delivery failed'
          }`
        );
      }
    } catch (error) {
      logger.warn(`Could not post the Slack notice to ${channel}: ${describeError(error)}`);
    }
  }
};
