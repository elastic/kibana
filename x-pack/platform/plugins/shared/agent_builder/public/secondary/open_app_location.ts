/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import type { ApplicationStart } from '@kbn/core/public';
import { AGENTBUILDER_APP_ID } from '../../common/features';

/** An app location relative to the app, as recorded for a conversation. */
export interface AppLocation {
  appId: string;
  path?: string;
}

/**
 * Opens `location` in the primary slot. With a `conversationPath`, the conversation follows into the
 * secondary slot when Agent Builder isn't already there.
 */
export const openAppLocation = async (
  application: ApplicationStart,
  { appId, path }: AppLocation,
  conversationPath?: string
) => {
  const { secondary } = application;
  const current = secondary && (await firstValueFrom(secondary.currentSecondaryApp$));
  await application.navigateToApp(appId, { path });
  if (
    secondary &&
    conversationPath !== undefined &&
    current?.appId !== AGENTBUILDER_APP_ID &&
    secondary.getSecondaryAppIds().includes(AGENTBUILDER_APP_ID)
  ) {
    secondary.open(AGENTBUILDER_APP_ID, { path: conversationPath, replace: true });
  }
};
