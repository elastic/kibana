/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import {
  decodeJourneyStep,
  DEFAULT_JOURNEY_DIRECTION,
  DEFAULT_JOURNEY_STEPS,
  encodeJourneyStep,
  type JourneyDirection,
  type JourneyStep,
} from '../../../common/journeys';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useUpdateUrlQuery } from '../../hooks/use_update_url_query';

/** What journey the tab shows. */
export interface JourneySettings {
  direction: JourneyDirection;
  /** The session's entry, or its exit for a journey that ends with it, when unset. */
  anchor?: JourneyStep;
  /** The steps of the journey, the anchor's included. */
  steps: number;
  combineRepeated: boolean;
}

export interface JourneySettingsState {
  settings: JourneySettings;
  /** Changes the settings it is given; the others, and the URL's other params, stay. */
  setSettings: (patch: Partial<JourneySettings>) => void;
}

/**
 * The Journeys tab's settings from the URL, each at its default when unset, and a setter that keeps
 * a default out of the URL.
 */
export const useJourneySettings = (): JourneySettingsState => {
  const {
    query: { journeyDirection, journeyAnchor, journeySteps, journeyCombine },
  } = useDigitalExperienceParams('/{serviceName}/journeys');
  const updateUrlQuery = useUpdateUrlQuery();

  const settings = useMemo<JourneySettings>(
    () => ({
      direction: journeyDirection ?? DEFAULT_JOURNEY_DIRECTION,
      anchor: journeyAnchor ? decodeJourneyStep(journeyAnchor) : undefined,
      steps: journeySteps ?? DEFAULT_JOURNEY_STEPS,
      combineRepeated: journeyCombine !== 'false',
    }),
    [journeyDirection, journeyAnchor, journeySteps, journeyCombine]
  );

  const setSettings = useCallback(
    (patch: Partial<JourneySettings>) => {
      const next = { ...settings, ...patch };
      updateUrlQuery({
        journeyDirection: next.direction === DEFAULT_JOURNEY_DIRECTION ? undefined : next.direction,
        journeyAnchor: next.anchor ? encodeJourneyStep(next.anchor) : undefined,
        journeySteps: next.steps === DEFAULT_JOURNEY_STEPS ? undefined : String(next.steps),
        journeyCombine: next.combineRepeated ? undefined : 'false',
      });
    },
    [settings, updateUrlQuery]
  );

  return { settings, setSettings };
};
