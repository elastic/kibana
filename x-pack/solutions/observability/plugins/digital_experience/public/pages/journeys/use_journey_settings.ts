/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import {
  decodeJourneyPath,
  DEFAULT_JOURNEY_DIRECTION,
  DEFAULT_JOURNEY_STEPS,
  encodeJourneyPath,
  JOURNEY_CONTINUES_NODE_ID,
  type JourneyComparison,
  type JourneyDirection,
  type JourneyNodeRef,
  type JourneySessionSteps,
} from '../../../common/journeys';
import {
  decodeJourneyStep,
  encodeJourneyStep,
  type JourneyStep,
} from '../../../common/analysis/step';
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
  /** Whether clicks are steps; a click anchor is one either way. */
  includeClicks: boolean;
  /** The nodes the journey is narrowed to, in the order they were picked. */
  through: JourneyNodeRef[];
  /** How many steps its sessions have; any when both ends are unset. */
  sessionSteps: JourneySessionSteps;
}

/** The settings as the journey routes take them in their query. */
export const journeySettingsQuery = ({
  direction,
  anchor,
  steps,
  combineRepeated,
  includeClicks,
  through,
  sessionSteps,
}: JourneySettings) => ({
  direction,
  ...(anchor && { anchor: encodeJourneyStep(anchor) }),
  steps: String(steps),
  combineRepeated: String(combineRepeated),
  includeClicks: String(includeClicks),
  ...(through.length > 0 && { through: encodeJourneyPath(through) }),
  ...(sessionSteps.min !== undefined && { minSessionSteps: String(sessionSteps.min) }),
  ...(sessionSteps.max !== undefined && { maxSessionSteps: String(sessionSteps.max) }),
});

export interface JourneySettingsState {
  settings: JourneySettings;
  /**
   * Changes the settings it is given; the others, and the URL's other params, stay. A change of
   * what the journey is drawn from (its direction, anchor, how repeats count or whether clicks are
   * steps) drops the narrowing, as its nodes would name other steps.
   */
  setSettings: (patch: Partial<JourneySettings>) => void;
}

/**
 * What the journey is compared with, from the URL: none when unset. It is not one of the journey's
 * settings, which every request of the tab takes: only the journey's reads the earlier range.
 */
export const useJourneyComparison = (): {
  compareTo?: JourneyComparison;
  setCompareTo: (compareTo: JourneyComparison | undefined) => void;
} => {
  const {
    query: { journeyCompare },
  } = useDigitalExperienceParams('/{serviceName}/journeys');
  const updateUrlQuery = useUpdateUrlQuery();
  const setCompareTo = useCallback(
    (compareTo: JourneyComparison | undefined) => updateUrlQuery({ journeyCompare: compareTo }),
    [updateUrlQuery]
  );
  return { compareTo: journeyCompare, setCompareTo };
};

/**
 * The Journeys tab's settings from the URL, each at its default when unset, and a setter that keeps
 * a default out of the URL.
 */
export const useJourneySettings = (): JourneySettingsState => {
  const {
    query: {
      journeyDirection,
      journeyAnchor,
      journeySteps,
      journeyCombine,
      journeyClicks,
      journeyThrough,
      journeyMinSessionSteps,
      journeyMaxSessionSteps,
    },
  } = useDigitalExperienceParams('/{serviceName}/journeys');
  const updateUrlQuery = useUpdateUrlQuery();

  const settings = useMemo<JourneySettings>(
    () => ({
      direction: journeyDirection ?? DEFAULT_JOURNEY_DIRECTION,
      anchor: journeyAnchor ? decodeJourneyStep(journeyAnchor) : undefined,
      steps: journeySteps ?? DEFAULT_JOURNEY_STEPS,
      combineRepeated: journeyCombine !== 'false',
      includeClicks: journeyClicks === 'true',
      through: (journeyThrough && decodeJourneyPath(journeyThrough)) || [],
      sessionSteps: { min: journeyMinSessionSteps, max: journeyMaxSessionSteps },
    }),
    [
      journeyDirection,
      journeyAnchor,
      journeySteps,
      journeyCombine,
      journeyClicks,
      journeyThrough,
      journeyMinSessionSteps,
      journeyMaxSessionSteps,
    ]
  );

  const setSettings = useCallback(
    (patch: Partial<JourneySettings>) => {
      const redraws = (['direction', 'anchor', 'combineRepeated', 'includeClicks'] as const).some(
        (key) => key in patch
      );
      const next = { ...settings, ...(redraws && { through: [] }), ...patch };
      // A shorter journey has no column for a node past the one after its last step, and the node
      // of the sessions that went on is in the column after the last step of the journey it was in.
      const through = next.through.filter(({ offset, id }) =>
        id === JOURNEY_CONTINUES_NODE_ID
          ? Math.abs(offset) === next.steps
          : Math.abs(offset) <= next.steps
      );
      updateUrlQuery({
        journeyDirection: next.direction === DEFAULT_JOURNEY_DIRECTION ? undefined : next.direction,
        journeyAnchor: next.anchor ? encodeJourneyStep(next.anchor) : undefined,
        journeySteps: next.steps === DEFAULT_JOURNEY_STEPS ? undefined : String(next.steps),
        journeyCombine: next.combineRepeated ? undefined : 'false',
        journeyClicks: next.includeClicks ? 'true' : undefined,
        journeyThrough: through.length > 0 ? encodeJourneyPath(through) : undefined,
        journeyMinSessionSteps:
          next.sessionSteps.min === undefined ? undefined : String(next.sessionSteps.min),
        journeyMaxSessionSteps:
          next.sessionSteps.max === undefined ? undefined : String(next.sessionSteps.max),
      });
    },
    [settings, updateUrlQuery]
  );

  return { settings, setSettings };
};
