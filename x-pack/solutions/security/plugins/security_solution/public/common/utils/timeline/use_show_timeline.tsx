/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useShowTimelineForGivenPath } from './use_show_timeline_for_path';
import { useUserPrivileges } from '../../components/user_privileges';
import { ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH } from '../../../../common/constants';
import { TimelineId } from '../../../../common/types/timeline';
import { useActivePrototypeVersion } from '../../../entity_analytics/prototype/active_version';
import { useShallowEqualSelector } from '../../hooks/use_selector';

/**
 * EA vision prototype, from v.1: the Risk graph has no Timeline bar until there is something in
 * the Timeline — the user sent an entity of the graph there, or brought a Timeline along from
 * another page. Open, saved, or with a query, filters or data providers counts as something.
 */
const useIsRiskGraphWithEmptyTimeline = (pathname: string) => {
  const [prototypeVersion] = useActivePrototypeVersion();
  const isRiskGraph =
    prototypeVersion !== 'v0' && pathname.startsWith(ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH);
  const isTimelineInUse = useShallowEqualSelector((state) => {
    const timeline = state.timeline.timelineById[TimelineId.active];
    return Boolean(
      timeline &&
        (timeline.show ||
          timeline.savedObjectId ||
          timeline.dataProviders?.length ||
          timeline.filters?.length ||
          timeline.kqlQuery?.filterQuery?.kuery?.expression)
    );
  });
  return isRiskGraph && !isTimelineInUse;
};

/**
 * Whether the page has the Timeline, and whether its bar is out of sight for now.
 *
 * EA vision prototype: the second is the Risk graph before anything is in the Timeline. The
 * Timeline stays mounted and its actions stay available: it is what opens when something is sent
 * to it, and mounting it only at that moment resets it to the empty Timeline of the URL.
 */
export const useShowTimeline = () => {
  const { pathname } = useLocation();
  const getIsTimelineVisible = useShowTimelineForGivenPath();
  const {
    timelinePrivileges: { read: canSeeTimeline },
  } = useUserPrivileges();

  const isRiskGraphWithEmptyTimeline = useIsRiskGraphWithEmptyTimeline(pathname);

  const hasTimeline = useMemo(
    () => canSeeTimeline && getIsTimelineVisible(pathname),
    [pathname, canSeeTimeline, getIsTimelineVisible]
  );
  return [hasTimeline, hasTimeline && isRiskGraphWithEmptyTimeline];
};
