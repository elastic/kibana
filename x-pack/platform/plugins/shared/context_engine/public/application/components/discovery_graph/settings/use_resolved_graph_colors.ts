/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLOR_MODES_STANDARD, useEuiTheme } from '@elastic/eui';
import { useMemo } from 'react';
import { getGroupForType, type LevelId } from '../graph/levels';
import { useDiscoveryGraphSettings } from './settings_context';

export interface ResolvedGraphColors {
  /** Mode of the palette in use and of React Flow. */
  colorMode: 'light' | 'dark';
  canvasBackground: string;
  canvasPattern: string;
  label: string;
  fillOpacity: number;
  hoverFillOpacity: number;
  /** `key` is the node's `DiscoveryNode.key`: group id, KI type, or KI key. */
  getNodeColor: (level: LevelId, key: string) => string;
  getBorderColor: (level: LevelId, key: string) => string;
}

/** Palette colors from the settings, with EUI theme tokens wherever a color is unset. */
export const useResolvedGraphColors = (): ResolvedGraphColors => {
  const { euiTheme, colorMode: euiColorMode } = useEuiTheme();
  const {
    settings: { colors },
  } = useDiscoveryGraphSettings();

  const kibanaColorMode = euiColorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';
  const colorMode = colors.mode === 'auto' ? kibanaColorMode : colors.mode;
  const palette = colors[colorMode];
  const { fillOpacity, hoverFillOpacity } = colors;

  return useMemo(() => {
    const accent = euiTheme.colors.backgroundLightAccent;
    const groupFacts = palette.groupFacts ?? accent;
    const groupEntities = palette.groupEntities ?? accent;

    const getNodeColor = (level: LevelId, key: string): string => {
      if (level === 'ki') {
        return palette.ki ?? euiTheme.colors.backgroundLightDanger;
      }
      const groupId = level === 'group' ? key : getGroupForType(key)?.id;
      const groupColor = groupId === 'entity' ? groupEntities : groupFacts;
      return level === 'type' ? (palette.type ?? groupColor) : groupColor;
    };

    return {
      colorMode,
      canvasBackground: palette.canvasBackground ?? euiTheme.colors.backgroundBaseSubdued,
      canvasPattern: palette.canvasPattern ?? euiTheme.colors.borderBasePlain,
      label: palette.label ?? euiTheme.colors.text,
      fillOpacity,
      hoverFillOpacity,
      getNodeColor,
      getBorderColor: (level, key) => palette.border ?? getNodeColor(level, key),
    };
  }, [colorMode, palette, euiTheme, fillOpacity, hoverFillOpacity]);
};
