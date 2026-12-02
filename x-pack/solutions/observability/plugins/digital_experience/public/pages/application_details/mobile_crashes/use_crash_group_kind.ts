/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';

export interface CrashGroupKindState {
  kind: CrashGroupKind;
  /** Switches what the tab groups, and closes the open group, which the other kind doesn't have. */
  setKind: (kind: CrashGroupKind) => void;
}

/** What the Crashes tab groups, from the URL: crashes, or freezes (ANRs and hangs). */
export const useCrashGroupKind = (): CrashGroupKindState => {
  const { value } = useQueryParam('crashKind');
  const updateUrlQuery = useUpdateUrlQuery();
  const setKind = useCallback(
    (kind: CrashGroupKind) =>
      updateUrlQuery(
        { crashKind: kind === 'freezes' ? kind : undefined },
        { remove: ['crashGroup'] }
      ),
    [updateUrlQuery]
  );
  return { kind: value ?? 'crashes', setKind };
};
