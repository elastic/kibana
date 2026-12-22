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

const RAW_EVENTS_QUERY_IGNORED = i18n.translate(
  'xpack.digitalExperience.mobile.rawEventsQueryIgnored',
  {
    defaultMessage:
      "The search query filters sessions, and these values come from the app's events, so it doesn't apply to them.",
  }
);

/** Why a panel that reads the raw OTel events doesn't narrow with the Overview's search query. */
export const RawEventsQueryCallout = ({
  isQueryIgnored,
  'data-test-subj': dataTestSubj,
}: {
  isQueryIgnored: boolean;
  'data-test-subj': string;
}) =>
  isQueryIgnored ? (
    <>
      <KbnInfoCallout data-test-subj={dataTestSubj} size="s" title={RAW_EVENTS_QUERY_IGNORED} />
      <EuiSpacer size="m" />
    </>
  ) : null;
