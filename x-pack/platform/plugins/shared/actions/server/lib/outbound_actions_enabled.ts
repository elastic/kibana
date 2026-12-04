/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const OUTBOUND_ACTIONS_DISABLED_MESSAGE = i18n.translate(
  'xpack.actions.serverSideErrors.outboundActionsDisabled',
  {
    defaultMessage:
      'Outbound actions are turned off for this connector. Turn them on to run or test actions.',
  }
);
