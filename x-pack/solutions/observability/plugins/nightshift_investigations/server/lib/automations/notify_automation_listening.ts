/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { link } from '@elastic/isomer-sdk/slack';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { isSlackChannelId } from '../../../common';
import type { NightshiftAutomationLocator } from '../../../common/locators';
import type { SlackChannelBindingChecker } from '../../types';
import { postSlackNotice } from '../notifications/post_slack_notice';
import { ELASTIC_APPS_SLACK_CONNECTOR_ID } from './generate_workflow_yaml';
import type { NightshiftAutomationAttributes } from './types';

type ListeningState = Pick<NightshiftAutomationAttributes, 'isEnabled' | 'trigger'>;

export interface AutomationListeningChange {
  request: KibanaRequest;
  spaceId: string;
  automationId: string;
  /** Absent on create. */
  before?: ListeningState;
  after: ListeningState & Pick<NightshiftAutomationAttributes, 'name'>;
}

export interface AutomationListeningNoticeDeps {
  getActions: () => ActionsPluginStart | undefined;
  getChecker: () => SlackChannelBindingChecker | undefined;
  locator: Pick<NightshiftAutomationLocator, 'getRedirectUrl'>;
  kibanaUrl?: string;
  logger: Pick<Logger, 'warn'>;
}

export type NotifyAutomationListening = (change: AutomationListeningChange) => Promise<void>;

const getListeningChannels = ({ isEnabled, trigger }: ListeningState): Set<string> =>
  new Set(
    isEnabled
      ? trigger.rows.flatMap((row) =>
          row.kind === 'slack' ? (row.channels ?? []).map((channel) => channel.trim()) : []
        )
      : []
  );

const getNoticeText = (
  { automationId, spaceId, after }: AutomationListeningChange,
  { locator, kibanaUrl }: AutomationListeningNoticeDeps
): string => {
  const url = locator.getRedirectUrl({ automationId }, { spaceId });
  const name = link(url, after.name.replace(/\s+/g, ' ').trim(), kibanaUrl);
  return `The *${name}* automation is enabled in this channel and may run automatically on messages that match its conditions.`;
};

/** Never throws: routes call it after the save, so a failed post must not fail the request. */
export const notifyAutomationListening = async (
  deps: AutomationListeningNoticeDeps,
  change: AutomationListeningChange
): Promise<void> => {
  const { getActions, getChecker, logger } = deps;
  const { request, spaceId, before, after } = change;
  const checker = getChecker();
  const previous = before ? getListeningChannels(before) : new Set<string>();
  const added = [...getListeningChannels(after)].filter(
    (channel) => !previous.has(channel) && isSlackChannelId(channel)
  );
  if (!checker || added.length === 0) return;
  await postSlackNotice({
    getActions,
    request,
    spaceId,
    targets: added.map((channel) => ({ connectorId: ELASTIC_APPS_SLACK_CONNECTOR_ID, channel })),
    text: getNoticeText(change, deps),
    shouldPost: ({ channel }) => checker(request, channel),
    logger,
  });
};
