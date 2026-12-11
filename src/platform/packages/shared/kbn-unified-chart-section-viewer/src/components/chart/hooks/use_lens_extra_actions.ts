/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import { OPEN_IN_DISCOVER_TAB_LABEL } from '@kbn/discover-utils';
import type { Action } from '@kbn/ui-actions-plugin/public';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import { useMemo } from 'react';
import {
  ACTION_COPY_TO_DASHBOARD,
  ACTION_VIEW_DETAILS,
  ACTION_EXPLORE_IN_DISCOVER_TAB,
} from '../../../common/constants';

interface ActionEventHandler {
  onClick: () => void;
  displayName?: string;
}

type LensActions = Pick<LensPublicStart['actions'], 'createSaveToDashboardAction'>;

interface UseLensExtraActions {
  copyToDashboard?: LensActions;
  viewDetails?: ActionEventHandler;
  exploreInDiscoverTab?: ActionEventHandler;
}
export const useLensExtraActions = (config: UseLensExtraActions): Action[] => {
  const extraActions = useMemo(() => {
    const actions: Action[] = [];

    if (config.copyToDashboard) {
      actions.push(getCopyToDashboardAction(config.copyToDashboard));
    }

    if (config.viewDetails?.onClick) {
      actions.push(getViewDetailsAction(config.viewDetails.onClick));
    }

    if (config.exploreInDiscoverTab?.onClick) {
      actions.push(
        getExploreInDiscoverTabAction(
          config.exploreInDiscoverTab.onClick,
          config.exploreInDiscoverTab.displayName
        )
      );
    }

    return actions;
  }, [
    config.copyToDashboard,
    config.viewDetails?.onClick,
    config.exploreInDiscoverTab?.onClick,
    config.exploreInDiscoverTab?.displayName,
  ]);

  return extraActions;
};

const getViewDetailsAction = (onExecute: () => void): Action => {
  return {
    id: ACTION_VIEW_DETAILS,
    order: 2,
    type: 'actionButton',
    getDisplayName() {
      return i18n.translate('metricsExperience.lens.actions.viewDetails', {
        defaultMessage: 'View details',
      });
    },
    getIconType() {
      return 'eye';
    },
    async isCompatible() {
      return true;
    },
    async execute() {
      onExecute();
    },
  };
};

// This action is rendered in context menu
// ACTION_EXPLORE_CHART_DISCOVER_TAB is included in QUICK_ACTIONS_IDS
const getExploreInDiscoverTabAction = (onExecute: () => void, displayName?: string): Action => {
  return {
    id: ACTION_EXPLORE_IN_DISCOVER_TAB,
    order: 20, // same position as ACTION_OPEN_IN_DISCOVER action
    type: 'actionButton',
    getDisplayName() {
      return displayName ?? OPEN_IN_DISCOVER_TAB_LABEL;
    },
    getIconType() {
      return 'productDiscover';
    },
    async isCompatible() {
      return true;
    },
    async execute() {
      onExecute();
    },
  };
};

const getCopyToDashboardAction = (lensActions: LensActions): Action => ({
  ...lensActions.createSaveToDashboardAction({
    displayName: i18n.translate('metricsExperience.lens.actions.copyToDashboard', {
      defaultMessage: 'Copy to dashboard',
    }),
  }),
  // the id, the order and the icon are relied on by the quick actions row and the tests
  id: ACTION_COPY_TO_DASHBOARD,
  order: 1,
  getIconType: () => 'addToDashboard',
});
