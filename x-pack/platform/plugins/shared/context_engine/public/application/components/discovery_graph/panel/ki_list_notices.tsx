/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import { getErrorMessage } from '../../../utils/get_error_message';
const kiListLoadErrorTitle = i18n.translate(
  'xpack.contextEngine.discoveryGraph.kiListLoadErrorTitle',
  {
    defaultMessage: 'Unable to load Knowledge documents for this type',
  }
);

interface KiListNoticesProps {
  error: Error | undefined;
  isCapped: boolean;
  total: number;
}

export const KiListNotices = ({
  error,
  isCapped,
  total,
}: KiListNoticesProps): React.ReactElement | null => {
  const showError = error !== undefined;

  if (!showError && !isCapped) {
    return null;
  }

  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      {showError ? (
        <KbnDangerCallout
          size="s"
          announceOnMount
          title={kiListLoadErrorTitle}
          data-test-subj="contextDiscoveryGraphKiListError"
        >
          {getErrorMessage(error)}
        </KbnDangerCallout>
      ) : null}
      {isCapped ? (
        <KbnWarningCallout
          size="s"
          data-test-subj="contextDiscoveryGraphKiListCap"
          title={
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.showingPartialList"
              defaultMessage="Showing {shown} of {total}"
              values={{ shown: MAX_KI_PAGE_SIZE, total }}
            />
          }
        />
      ) : null}
    </EuiFlexGroup>
  );
};
