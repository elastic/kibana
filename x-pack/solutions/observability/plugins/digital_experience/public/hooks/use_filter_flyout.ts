/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { useIsWithinMinBreakpoint } from '@elastic/eui';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import useSessionStorage from 'react-use/lib/useSessionStorage';
import { useEqualValue } from './use_equal_value';

export type FlyoutType = 'overlay' | 'push';

/** Share the open push panel within this browser tab, but never restore an overlay or draft. */
export const useFilterFlyout = () => {
  const isWide = useIsWithinMinBreakpoint('xl');
  const [preferredType, setType] = useLocalStorage<FlyoutType>(
    'xpack.digitalExperience.overview.filtersFlyoutType'
  );
  const [pushOpen, setPushOpen] = useSessionStorage(
    'xpack.digitalExperience.filtersFlyoutPushOpen',
    false
  );
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [autoApply, setAutoApply] = useLocalStorage(
    'xpack.digitalExperience.filtersAutoApply',
    true
  );
  // A resize must not switch an open draft from manual Apply to auto-apply.
  const defaultType = pushOpen === true || (!overlayOpen && isWide) ? 'push' : 'overlay';
  const type: FlyoutType =
    preferredType === 'overlay' || preferredType === 'push' ? preferredType : defaultType;
  const setOpen = type === 'push' ? setPushOpen : setOverlayOpen;
  const isOpen = type === 'push' ? pushOpen === true : overlayOpen;

  return {
    isOpen,
    autoApply: type === 'push' && autoApply !== false,
    setAutoApply,
    showQuickFilters: !isOpen || type !== 'push',
    open: () => setOpen(true),
    close: () => setOpen(false),
    type,
    changeType: (next: string) => {
      if (next !== 'push' && next !== 'overlay') return;
      setType(next);
      setPushOpen(next === 'push');
      setOverlayOpen(next === 'overlay');
    },
  };
};

export type FilterFlyout = ReturnType<typeof useFilterFlyout>;

/** Follow applied changes from pills and saved views without remounting the open panel. */
export const useFilterDraft = <T>(value: T) => {
  const applied = useEqualValue(value);
  const [draft, setDraft] = useState(applied);
  useEffect(() => setDraft(applied), [applied]);
  return [draft, setDraft] as const;
};
