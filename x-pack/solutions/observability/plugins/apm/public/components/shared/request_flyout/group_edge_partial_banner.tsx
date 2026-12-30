/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText } from '@elastic/eui';
import { MAX_CONNECTION_RESOURCES, MAX_DEPENDENCY_SERVICE_NAMES } from '@kbn/apm-api-shared';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';

interface GroupEdgePartialBannerProps {
  coveredConnections: number;
  totalConnections: number;
  /** The covered connections have calls the totals miss. */
  partialCalls: boolean;
  /** The charts have their own caps: they can be partial while the totals are complete. */
  partialCharts: boolean;
}

/** Says what the stats or the charts of a group edge leave out. Empty when they are complete. */
export function GroupEdgePartialBanner({
  coveredConnections,
  totalConnections,
  partialCalls,
  partialCharts,
}: GroupEdgePartialBannerProps) {
  const partialCoverage = coveredConnections < totalConnections;
  if (!partialCoverage && !partialCalls && !partialCharts) {
    return null;
  }

  return (
    <>
      <EuiText size="xs" color="subdued" data-test-subj="serviceGroupEdgePartial">
        {partialCoverage && (
          <p>
            <FormattedMessage
              id="xpack.apm.serviceGroupEdgeFlyout.partialConnections"
              defaultMessage="Stats cover {covered} of {total} connections."
              values={{ covered: coveredConnections, total: totalConnections }}
            />
          </p>
        )}
        {partialCalls && !partialCoverage && (
          <p>
            <FormattedMessage
              id="xpack.apm.serviceGroupEdgeFlyout.partialCalls"
              defaultMessage="Some calls behind these connections are not included in the totals."
            />
          </p>
        )}
        {partialCharts && (
          <p>
            <FormattedMessage
              id="xpack.apm.serviceGroupEdgeFlyout.partialChartsDescription"
              defaultMessage="Key metrics charts include at most the first {maxServices} services and {maxResources} resources."
              values={{
                maxServices: MAX_DEPENDENCY_SERVICE_NAMES,
                maxResources: MAX_CONNECTION_RESOURCES,
              }}
            />
          </p>
        )}
      </EuiText>
      <EuiSpacer size="m" />
    </>
  );
}
