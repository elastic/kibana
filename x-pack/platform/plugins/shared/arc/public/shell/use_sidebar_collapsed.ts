/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { useHistory } from 'react-router-dom';
import type { Location } from 'history';

/** URL param that collapses the sidebar once. Links into Arc set it. */
const SIDEBAR_COLLAPSED_PARAM = 'sidebarCollapsed';

const hasCollapsedHint = (search: string): boolean =>
  new URLSearchParams(search).get(SIDEBAR_COLLAPSED_PARAM) === 'true';

/**
 * Keeps the sidebar collapsed state. A `sidebarCollapsed=true` URL param collapses it once,
 * then the param is removed from the URL.
 */
export const useSidebarCollapsed = (): [boolean, React.Dispatch<React.SetStateAction<boolean>>] => {
  const history = useHistory();
  const [isCollapsed, setIsCollapsed] = useState(() => hasCollapsedHint(history.location.search));

  useEffect(() => {
    // Runs once on mount, and again on each in-app URL change (the layout stays mounted).
    const consumeHint = ({ pathname, search, hash, state }: Location) => {
      const searchParams = new URLSearchParams(search);
      if (!searchParams.has(SIDEBAR_COLLAPSED_PARAM)) {
        return;
      }
      if (hasCollapsedHint(search)) {
        setIsCollapsed(true);
      }
      searchParams.delete(SIDEBAR_COLLAPSED_PARAM);
      history.replace({ pathname, search: searchParams.toString(), hash, state });
    };

    consumeHint(history.location);
    return history.listen(consumeHint);
  }, [history]);

  return [isCollapsed, setIsCollapsed];
};
