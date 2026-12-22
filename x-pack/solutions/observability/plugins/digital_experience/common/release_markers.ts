/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * A release first seen this soon after the application's first sighting is its launch, not a
 * rollout: what was running when the data starts all shows a first sighting right after it, in an
 * order that means nothing. Mobile release markers and the versions of an EDOT Browser application
 * share the rule.
 */
export const RELEASE_MARKER_MIN_GAP_MS = 24 * 60 * 60 * 1000;

/** Whether a release first seen at `firstSeen` came after the launch, `appFirstSeen` being its start. */
export const isRolloutAfter = (firstSeen: number, appFirstSeen: number): boolean =>
  firstSeen - appFirstSeen > RELEASE_MARKER_MIN_GAP_MS;
