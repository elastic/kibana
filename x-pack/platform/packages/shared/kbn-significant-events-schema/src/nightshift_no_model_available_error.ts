/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export class NightshiftNoModelAvailableError extends Error {
  constructor(step: string) {
    super(
      i18n.translate('xpack.significantEvents.nightshiftNoModelAvailableError.message', {
        defaultMessage:
          'No model is available for the Nightshift step "{step}": none of the models configured for it exist. Pick an available model in Stack Management > Model management > Feature settings.',
        values: { step },
      })
    );
    this.name = 'NightshiftNoModelAvailableError';
  }
}
