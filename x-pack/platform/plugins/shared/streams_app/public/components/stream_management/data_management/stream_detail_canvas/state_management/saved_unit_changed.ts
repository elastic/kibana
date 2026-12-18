/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** A Discard that went through and loaded a saved Map other than the one the Map had. */
export const SAVED_UNIT_CHANGED = 'savedUnitChanged';

/** What a Discard from the leave modal did: nothing to report, why it failed, or {@link SAVED_UNIT_CHANGED}. */
export type LeaveDiscardResult = Error | typeof SAVED_UNIT_CHANGED | undefined;

/** Title of the toast and the leave modal when a Discard loaded another saved Map. */
export const getSavedUnitChangedTitle = (): string =>
  i18n.translate('xpack.streams.streamDetailCanvas.savedMapChangedTitle', {
    defaultMessage: 'The saved Map has changed',
  });

/** Why the Map shows another unit after a Discard, in its toast and the leave modal. */
export const getSavedUnitChangedText = (): string =>
  i18n.translate('xpack.streams.streamDetailCanvas.savedMapChangedText', {
    defaultMessage:
      'The saved Map is not the one you started from. Your last save may have gone through, or someone else saved changes. The Map now shows the saved version.',
  });
