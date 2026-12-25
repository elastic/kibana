/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Dispatcher } from 'undici';
import type { Logger } from '@kbn/core/server';
import type { SSLSettings } from '@kbn/actions-utils';
import { getCustomDispatcher as getCustomDispatcherHelper } from '@kbn/actions-utils';
import type { ActionsConfigurationUtilities } from '../actions_config';

/**
 * Create the undici dispatcher for `fetch` requests, with custom proxy /hosts/SSL settings from configurationUtilities
 */
export function getCustomDispatcher(
  configurationUtilities: ActionsConfigurationUtilities,
  logger: Logger,
  url: string,
  sslOverrides?: SSLSettings
): Dispatcher | undefined {
  return getCustomDispatcherHelper({
    customHostSettings: configurationUtilities.getCustomHostSettings(url),
    logger,
    proxySettings: configurationUtilities.getProxySettings(),
    sslOverrides,
    sslSettings: configurationUtilities.getSSLSettings(),
    url,
  });
}
