/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { FormattedMessage } from '@kbn/i18n-react';
import type { EntityPanelTabType } from '../components/entity_panel_tabs';
import type { EntityStoreRecord } from './use_entity_from_store';
import { useActivePrototypeVersion } from '../../../../entity_analytics/prototype/active_version';
import {
  ENTITY_PANEL_ACTIVITY_TAB_TEST_ID,
  ENTITY_PANEL_OVERVIEW_TAB_TEST_ID,
  ENTITY_PANEL_TABLE_TAB_TEST_ID,
} from '../components/right/test_ids';

export const OVERVIEW_TAB_ID = 'overview';
export const TABLE_TAB_ID = 'table';
/** EA vision prototype, from v.1 on: what the entity did. Empty for now. */
export const ACTIVITY_TAB_ID = 'activity';

interface UseEntityPanelTabsParams {
  /** The entity store record (used to determine if tabs should show) */
  entityRecord: EntityStoreRecord | null | undefined;
  /**
   * True when the flyout shows a resolution group. The Table tab would only list the target's own
   * stored document, which disagrees with the aggregated header and Overview, so no tabs render.
   */
  isGroupView?: boolean;
  /** The tab to open the flyout on; Overview when omitted or when that tab is not shown. */
  initialTabId?: string;
  /**
   * EA vision prototype: adds the Activity tab after Table from v.1 on. A resolution group then
   * gets tabs too (Overview and Activity), so that the Activity tab can be reached for it.
   */
  withActivityTab?: boolean;
}

interface UseEntityPanelTabsResult {
  /** Tab definitions. Null when entity is not in the store or in group view (no tabs should render). */
  tabs: EntityPanelTabType[] | null;
  /** Currently selected tab ID */
  selectedTabId: string;
  /** Setter for selected tab ID */
  setSelectedTabId: (id: string) => void;
}

export const useEntityPanelTabs = ({
  entityRecord,
  isGroupView = false,
  initialTabId = OVERVIEW_TAB_ID,
  withActivityTab = false,
}: UseEntityPanelTabsParams): UseEntityPanelTabsResult => {
  const [requestedTabId, setSelectedTabId] = useState<string>(initialTabId);
  const [prototypeVersion] = useActivePrototypeVersion();
  const hasActivityTab = withActivityTab && prototypeVersion !== 'v0';

  const tabs = useMemo<EntityPanelTabType[] | null>(() => {
    if (!entityRecord || (isGroupView && !hasActivityTab)) {
      return null;
    }

    const tableTab: EntityPanelTabType = {
      id: TABLE_TAB_ID,
      'data-test-subj': ENTITY_PANEL_TABLE_TAB_TEST_ID,
      name: (
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.tableTabLabel"
          defaultMessage="Table"
        />
      ),
    };
    const activityTab: EntityPanelTabType = {
      id: ACTIVITY_TAB_ID,
      'data-test-subj': ENTITY_PANEL_ACTIVITY_TAB_TEST_ID,
      name: (
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.activityTabLabel"
          defaultMessage="Activity"
        />
      ),
    };

    return [
      {
        id: OVERVIEW_TAB_ID,
        'data-test-subj': ENTITY_PANEL_OVERVIEW_TAB_TEST_ID,
        name: (
          <FormattedMessage
            id="xpack.securitySolution.flyout.entityDetails.overviewTabLabel"
            defaultMessage="Overview"
          />
        ),
      },
      ...(isGroupView ? [] : [tableTab]),
      ...(hasActivityTab ? [activityTab] : []),
    ];
  }, [entityRecord, isGroupView, hasActivityTab]);

  const selectedTabId = tabs?.some(({ id }) => id === requestedTabId)
    ? requestedTabId
    : OVERVIEW_TAB_ID;

  return { tabs, selectedTabId, setSelectedTabId };
};
