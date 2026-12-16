/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { ELASTIC_APPS_SLACK_CONNECTOR_ID, RELAY_APP_CONNECTION_SO_TYPE } from './src/constants';
export { RELAY_APP_CONNECTION_STATUS } from './src/types';
export {
  SLACK_CHANNEL_RULES_MAX,
  SLACK_CHANNEL_RULE_PATTERN_REGEX,
  SLACK_CHANNEL_RULE_PREFIX_MAX_LENGTH,
  isValidChannelRulePrefix,
  normalizeChannelRulePrefix,
  toChannelRulePattern,
  toChannelRulePrefix,
} from './src/channel_rules';
export type {
  RelayAppConnectionStatus,
  SlackAppAvailableChannelsResponse,
  SlackAppChannelRulesResponse,
  SlackAppSaveChannelRulesBody,
  SlackChannelRule,
  SlackAppBindChannelResponse,
  SlackAppBindingsResponse,
  SlackAppConfirmResponse,
  SlackAppConnectResponse,
  SlackAppDisconnectResponse,
  SlackAppStatusResponse,
  SlackAppUnbindChannelResponse,
  SlackAppWorkspace,
  SlackChannelBinding,
  SlackChannelBindingStatus,
  SlackAvailableChannel,
} from './src/types';
