/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A Slack incoming webhook has a fixed channel, but the form needs a connector that can list channels. */
export const isSlackIncomingWebhook = (
  connectorTypeId: string,
  config?: { authType?: unknown }
): boolean => connectorTypeId === '.slack2' && config?.authType === 'webhook';
