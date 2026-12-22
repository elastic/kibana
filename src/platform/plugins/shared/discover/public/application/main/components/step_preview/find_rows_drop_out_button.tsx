/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EuiButton } from '@elastic/eui';
import { isOfAggregateQueryType } from '@kbn/es-query';
import { getQuerySteps } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { useAppStateSelector } from '../../state_management/redux';
import { useStepPreviewActions } from './use_step_preview';

/** For an ES|QL query without results: finds the last step that still has rows and previews it. */
export const FindRowsDropOutButton = () => {
  const { toastNotifications } = useDiscoverServices();
  const query = useAppStateSelector((state) => state.query);
  const esql = isOfAggregateQueryType(query) ? query.esql : '';
  const steps = useMemo(() => getQuerySteps(esql), [esql]);
  const { openLastStepWithRows } = useStepPreviewActions();
  const [isSearching, setIsSearching] = useState(false);
  const abortControllerRef = useRef<AbortController>();

  useEffect(() => () => abortControllerRef.current?.abort(), []);

  // A query with one command has no step before its results.
  if (steps.length < 2) {
    return null;
  }

  const onClick = async () => {
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    setIsSearching(true);
    try {
      await openLastStepWithRows({ query: esql, steps }, abortController.signal);
    } catch (error) {
      if (!abortController.signal.aborted) {
        toastNotifications.addDanger({
          title: i18n.translate('discover.stepPreview.findRowsDropOutFailedTitle', {
            defaultMessage: 'Could not check the steps of the query',
          }),
          text: error instanceof Error ? error.message : undefined,
        });
      }
    }
    if (!abortController.signal.aborted) {
      setIsSearching(false);
    }
  };

  return (
    <EuiButton
      fill
      onClick={onClick}
      isLoading={isSearching}
      data-test-subj="discoverNoResultsFindRowsDropOut"
    >
      <FormattedMessage
        id="discover.stepPreview.findRowsDropOutButtonLabel"
        defaultMessage="Find where rows drop out"
      />
    </EuiButton>
  );
};
