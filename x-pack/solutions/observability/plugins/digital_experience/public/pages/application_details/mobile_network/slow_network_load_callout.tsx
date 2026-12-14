/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { useIsSlowLoad } from '../../../hooks/use_is_slow_load';

/** How long the Network tab loads before it says that a slow load is expected. */
export const SLOW_LOAD_DELAY_MS = 3000;

const TITLE = i18n.translate('xpack.digitalExperience.mobile.network.slowLoad.title', {
  defaultMessage: 'Loading the network requests can take a while',
});

const BODY = i18n.translate('xpack.digitalExperience.mobile.network.slowLoad.body', {
  defaultMessage:
    'This tab reads every HTTP request the application made in the selected time range, so long ranges and busy applications take longer to load.',
});

/** Says that the Network tab's requests take a while, once their load lasts `SLOW_LOAD_DELAY_MS`. */
export function SlowNetworkLoadCallout({ isLoading }: { isLoading: boolean }) {
  const isSlow = useIsSlowLoad(isLoading, SLOW_LOAD_DELAY_MS);

  if (!isSlow) {
    return null;
  }
  return (
    <>
      <KbnInfoCallout
        data-test-subj="digitalExperienceMobileNetworkSlowLoad"
        size="s"
        title={TITLE}
        text={BODY}
      />
      <EuiSpacer size="m" />
    </>
  );
}
