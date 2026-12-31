/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { PosturePoint } from '../risk_posture_types';
import { detectRiskSpikes } from './detect_risk_spikes';
import type { RiskSpike } from './detect_risk_spikes';

export const useRiskSpikes = (points: readonly PosturePoint[]): readonly RiskSpike[] =>
  useMemo(
    () =>
      detectRiskSpikes(
        points.map(({ x, counts }) => ({
          x,
          value: counts ? counts.Critical + counts.High : null,
        }))
      ),
    [points]
  );
