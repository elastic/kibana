/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
/** Thrown when a notification type or its connector-specific destination params are invalid. */
export class InvalidNotificationDestinationError extends Error {
  constructor(reason: string) {
    super(
      i18n.translate('xpack.nightshiftInvestigations.errors.invalidNotificationDestination', {
        defaultMessage: 'Invalid notification destination: {reason}',
        values: { reason },
      })
    );
    this.name = 'InvalidNotificationDestinationError';
  }
}
