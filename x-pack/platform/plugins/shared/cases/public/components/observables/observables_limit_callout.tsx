/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef, useState } from 'react';
import { EuiSpacer } from '@elastic/eui';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { isAtObservablesLimit, isNearObservablesLimit } from './observables_limit';
import * as i18n from './translations';

type LimitState = 'below' | 'near' | 'at';

const getLimitState = (total: number, limit: number): LimitState => {
  if (isAtObservablesLimit(total, limit)) {
    return 'at';
  }
  return isNearObservablesLimit(total, limit) ? 'near' : 'below';
};

export interface ObservablesLimitCalloutProps {
  /** How many observables the case holds across both stores. */
  totalObservables: number;
  limit: number;
}

/**
 * Says when a case is near or at its observables limit, because observables over it, including
 * the ones extracted from attached alerts, are not added.
 */
export const ObservablesLimitCallout = ({
  totalObservables,
  limit,
}: ObservablesLimitCalloutProps) => {
  const state = getLimitState(totalObservables, limit);
  // A callout that is there when the case opens is part of the page. Once the state changes, every
  // callout is the result of an add or a delete, even one back in the opening state, so screen
  // readers announce it.
  const initialState = useRef(state).current;
  const [hasStateChanged, setHasStateChanged] = useState(false);
  if (!hasStateChanged && state !== initialState) {
    setHasStateChanged(true);
  }
  const announceOnMount = hasStateChanged || state !== initialState;

  if (state === 'at') {
    return (
      <>
        <KbnWarningCallout
          size="s"
          announceOnMount={announceOnMount}
          title={i18n.getLimitReachedTitle(totalObservables, limit)}
          text={i18n.OBSERVABLES_LIMIT_REACHED_DESCRIPTION}
          data-test-subj="cases-observables-limit-reached"
        />
        <EuiSpacer size="s" />
      </>
    );
  }

  if (state === 'near') {
    return (
      <>
        <KbnInfoCallout
          size="s"
          announceOnMount={announceOnMount}
          title={i18n.OBSERVABLES_LIMIT_NEAR_TITLE(totalObservables, limit)}
          text={i18n.OBSERVABLES_LIMIT_NEAR_DESCRIPTION}
          data-test-subj="cases-observables-limit-near"
        />
        <EuiSpacer size="s" />
      </>
    );
  }

  return null;
};

ObservablesLimitCallout.displayName = 'ObservablesLimitCallout';
