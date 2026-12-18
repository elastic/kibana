/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { MobileSessionSummary } from '../../common/mobile/sessions';
import { formatDurationMs } from './format_duration';

/**
 * A mobile session's average app start, cold when it had one, else warm, with its type; `null`
 * for a session with no start.
 */
export const formatAppStart = ({
  coldStartAvgMs,
  warmStartAvgMs,
}: Pick<MobileSessionSummary, 'coldStartAvgMs' | 'warmStartAvgMs'>): string | null => {
  if (coldStartAvgMs !== null) {
    return i18n.translate('xpack.digitalExperience.mobileSessionDetail.coldStart', {
      defaultMessage: '{duration} (cold)',
      values: { duration: formatDurationMs(coldStartAvgMs) },
    });
  }
  if (warmStartAvgMs !== null) {
    return i18n.translate('xpack.digitalExperience.mobileSessionDetail.warmStart', {
      defaultMessage: '{duration} (warm)',
      values: { duration: formatDurationMs(warmStartAvgMs) },
    });
  }
  return null;
};
