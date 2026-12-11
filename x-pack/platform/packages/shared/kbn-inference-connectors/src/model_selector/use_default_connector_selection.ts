/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import type { AIConnector } from '../types';

interface UseDefaultConnectorSelectionParams {
  connectors: AIConnector[];
  isLoading: boolean;
  selectedConnectorId?: string;
  onChange: (connector: AIConnector) => void;
}

export const useDefaultConnectorSelection = ({
  connectors,
  isLoading,
  selectedConnectorId,
  onChange,
}: UseDefaultConnectorSelectionParams) => {
  const autoSelectedIdRef = useRef<string>();

  useEffect(() => {
    if (isLoading) {
      return;
    }
    if (connectors.some(({ id }) => id === selectedConnectorId)) {
      autoSelectedIdRef.current = undefined;
      return;
    }
    const [firstConnector] = connectors;
    if (!firstConnector || autoSelectedIdRef.current === firstConnector.id) {
      return;
    }
    autoSelectedIdRef.current = firstConnector.id;
    onChange(firstConnector);
  }, [connectors, isLoading, selectedConnectorId, onChange]);
};
