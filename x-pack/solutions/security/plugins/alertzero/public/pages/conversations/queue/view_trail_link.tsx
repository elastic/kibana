/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { parsePath } from 'history';
import { useHistory } from 'react-router-dom';
import { EuiLink, EuiText, useEuiTheme } from '@elastic/eui';
import { buildTrailPath } from '../../trails/trail_link';
import { VIEW_TRAIL_LINK, getViewTrailLinkAriaLabel } from '../../trails/translations';

interface ViewTrailLinkProps {
  proposalId: string;
  proposalTitle: string;
  /** The alert whose trail opens: the first alert of the proposal's action input. */
  alertId: string;
}

/** Opens the trail of one alert on the Trails page, inside the app and without a reload. */
export const ViewTrailLink = ({ proposalId, proposalTitle, alertId }: ViewTrailLinkProps) => {
  const history = useHistory();
  const { euiTheme } = useEuiTheme();
  const path = buildTrailPath(alertId);

  const onClick = useCallback(
    (event: React.MouseEvent) => {
      // Leave modified clicks to the browser: they open the href in a new tab or window.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.push(path);
    },
    [history, path]
  );

  return (
    <EuiText size="xs" css={{ paddingInline: euiTheme.size.s }}>
      <EuiLink
        data-test-subj={`alertZeroViewTrail-${proposalId}`}
        href={history.createHref(parsePath(path))}
        aria-label={getViewTrailLinkAriaLabel(proposalTitle)}
        onClick={onClick}
      >
        {VIEW_TRAIL_LINK}
      </EuiLink>
    </EuiText>
  );
};
