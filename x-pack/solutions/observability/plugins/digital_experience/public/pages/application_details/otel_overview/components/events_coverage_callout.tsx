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
import type { ApplicationOverviewKpisResponse } from '../../../../../common/types/overview';
import { useFormatters } from '../../../../hooks/use_formatters';

/**
 * Says that a page filter or a KQL query read events, which the time range reaches back beyond:
 * the session summaries can't answer them, so the values leave out the time before the events.
 */
export function EventsCoverageCallout({
  coverage,
}: {
  coverage: ApplicationOverviewKpisResponse['eventsCoverage'];
}) {
  const { formatDate } = useFormatters();
  if (!coverage) {
    return null;
  }
  const { from } = coverage;

  return (
    <>
      <KbnWarningCallout
        announceOnMount
        size="s"
        data-test-subj="digitalExperienceOverviewEventsCoverage"
        title={
          from === null
            ? i18n.translate('xpack.digitalExperience.overview.eventsCoverage.noneTitle', {
                defaultMessage: 'No events to answer a query or page filter',
              })
            : i18n.translate('xpack.digitalExperience.overview.eventsCoverage.partialTitle', {
                defaultMessage: 'Events only reach back to {from}',
                values: { from: formatDate(from) },
              })
        }
        text={
          from === null
            ? i18n.translate('xpack.digitalExperience.overview.eventsCoverage.noneBody', {
                defaultMessage:
                  'A KQL query or page filter reads single events, and none are kept for this application. Remove it to read the session summaries.',
              })
            : i18n.translate('xpack.digitalExperience.overview.eventsCoverage.partialBody', {
                defaultMessage:
                  'A KQL query or page filter reads single events, so the values leave out the time before then. Remove it to read the session summaries for the whole time range.',
              })
        }
      />
      <EuiSpacer size="m" />
    </>
  );
}
