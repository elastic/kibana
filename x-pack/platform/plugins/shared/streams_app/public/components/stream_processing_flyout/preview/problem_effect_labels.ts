/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { UnitPreviewProblemEffect } from '@kbn/streams-plugin/common';

/** What an error did to the records that hit it, in the words that follow their number. */
export const PROBLEM_EFFECT_LABELS: Record<UnitPreviewProblemEffect, string> = {
  continued: i18n.translate('xpack.streams.processingFlyout.preview.problems.continued', {
    defaultMessage: 'processing continued',
  }),
  misrouted: i18n.translate('xpack.streams.processingFlyout.preview.problems.misrouted', {
    defaultMessage: 'the route did not match',
  }),
  batch_dropped: i18n.translate('xpack.streams.processingFlyout.preview.problems.batchDropped', {
    defaultMessage: 'the batch was dropped',
  }),
};
