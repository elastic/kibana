/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';

const RAW_EVENTS_PARTIAL_ACCESS = i18n.translate(
  'xpack.digitalExperience.mobile.rawEventsPartialAccess',
  {
    defaultMessage:
      "You can't read all of the OpenTelemetry indices these values come from, so they may be missing some data. Ask an administrator for read access to them.",
  }
);

/** The partial access warning of a panel that reads the raw OTel events, not the summaries. */
export const RawEventsPartialAccessCallout = ({
  isPartial,
  'data-test-subj': dataTestSubj,
}: {
  isPartial: boolean;
  'data-test-subj': string;
}) =>
  isPartial ? (
    <>
      <KbnWarningCallout data-test-subj={dataTestSubj} size="s" title={RAW_EVENTS_PARTIAL_ACCESS} />
      <EuiSpacer size="m" />
    </>
  ) : null;
