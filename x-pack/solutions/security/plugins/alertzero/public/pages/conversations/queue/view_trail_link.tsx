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
  /** Opens the trail where the user is, so a plain click leaves the page as it is. */
  onViewTrail: (alertId: string) => void;
}

/**
 * Opens the trail of one alert in a flyout on the current page. The link still points at the Trails
 * page, so a modified click (a new tab or window) lands there with the same trail open.
 */
export const ViewTrailLink = ({
  proposalId,
  proposalTitle,
  alertId,
  onViewTrail,
}: ViewTrailLinkProps) => {
  const history = useHistory();
  const { euiTheme } = useEuiTheme();
  const path = buildTrailPath(alertId);

  const onClick = useCallback(
    (event: React.MouseEvent) => {
      // Leave modified clicks to the browser: they open the href in a new tab or window.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onViewTrail(alertId);
    },
    [alertId, onViewTrail]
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
