/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { of } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import { i18n } from '@kbn/i18n';
import { VIEW_TRAIL_ACTION_ID } from '../../../../common/constants/action_ids';
import { useKibana } from '../../../../common/lib/kibana';
import type { AlertTableContextMenuItem } from '../types';

const VIEW_TRAIL = i18n.translate('xpack.securitySolution.alerts.actions.viewTrail', {
  defaultMessage: 'View trail',
});

/**
 * Tag prefix AlertZero puts on the alerts it triaged. It is the check `findBatchForAlert` makes on
 * the server (`ALERTZERO_TAG_PREFIX`); an alert without it has no trail to show.
 */
const ALERTZERO_TAG_PREFIX = 'az:';

export interface UseViewTrailActionParams {
  /**
   * Alert document ID the trail is opened for.
   */
  alertId: string;
  /**
   * The alert's `kibana.alert.workflow_tags`, as the other alert actions read them.
   */
  tags: readonly string[] | undefined;
  /**
   * Closes the menu after the action is triggered.
   */
  onMenuItemClick: () => void;
}

/** Stands in for `alertzero.trailAvailable$` while AlertZero is not installed. */
const TRAIL_UNAVAILABLE$ = of(false);

const hasAlertZeroTag = (tags: readonly string[] | undefined): boolean =>
  Array.isArray(tags) &&
  tags.some((tag) => typeof tag === 'string' && tag.startsWith(ALERTZERO_TAG_PREFIX));

/**
 * "View trail" menu item: opens AlertZero's trail of the alert in place, with the alert pinned.
 * Present only while AlertZero reports the trail as available (`trailAvailable$`: enabled, in a supported
 * space, allowed by the subscription and the user's capabilities) and the alert carries an `az:` tag.
 */
export const useViewTrailAction = ({
  alertId,
  tags,
  onMenuItemClick,
}: UseViewTrailActionParams): { viewTrailActionItems: AlertTableContextMenuItem[] } => {
  const { alertzero } = useKibana().services;
  const isTrailAvailable = useObservable(alertzero?.trailAvailable$ ?? TRAIL_UNAVAILABLE$, false);
  const openTrailFlyout = isTrailAvailable ? alertzero?.openTrailFlyout : undefined;
  const isTriaged = hasAlertZeroTag(tags);

  const viewTrailActionItems: AlertTableContextMenuItem[] = useMemo(() => {
    if (!openTrailFlyout || !isTriaged) {
      return [];
    }

    return [
      {
        key: VIEW_TRAIL_ACTION_ID,
        name: VIEW_TRAIL,
        'data-test-subj': VIEW_TRAIL_ACTION_ID,
        onClick: () => {
          onMenuItemClick();
          openTrailFlyout({ alertId });
        },
      },
    ];
  }, [openTrailFlyout, isTriaged, onMenuItemClick, alertId]);

  return { viewTrailActionItems };
};
