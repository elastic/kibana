/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useState } from 'react';
import { useSelectedKi } from '../../../hooks/use_selected_ki';

interface UseSelectedKiIdResult {
  selectedKiId: string | undefined;
  setSelectedKiId: (kiId: string | undefined) => void;
}

/** The selected KI id. Starts from the URL, then every change is copied to the URL. */
export const useSelectedKiId = (): UseSelectedKiIdResult => {
  const { selectedKi: urlKi, selectKi: writeUrlKi, clearSelectedKi: clearUrlKi } = useSelectedKi();
  const [selectedKiId, setKiId] = useState(urlKi?.kiId);

  const setSelectedKiId = useCallback(
    (kiId: string | undefined) => {
      setKiId(kiId);
      if (kiId === undefined) {
        clearUrlKi();
        return;
      }
      writeUrlKi({ id: kiId }, { replace: true });
    },
    [writeUrlKi, clearUrlKi]
  );

  return { selectedKiId, setSelectedKiId };
};
