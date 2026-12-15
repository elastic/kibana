/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_APP_ID } from '@kbn/deeplinks-agent-builder';

/** The app keeps Agent Builder's id. Privileges, nav trees and links in other plugins use it. */
export const ARC_APP_ID = AGENT_BUILDER_APP_ID;
export const ARC_APP_PATH = '/app/arc';
export const ARC_APP_TITLE = i18n.translate('xpack.arc.app.title', {
  defaultMessage: 'Arc',
});
