/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SUPPORTED_ACTION_TYPES } from './constants';
import type { SupportedUserActionTypes } from './types';

export const isUserActionTypeSupported = (type: string): type is SupportedUserActionTypes =>
  SUPPORTED_ACTION_TYPES.includes(type as SupportedUserActionTypes);

/** Viewport offset of the scroll container's visible top; the document scrolls from the viewport's top. */
export const getScrollContainerTop = (scrollContainer: HTMLElement): number =>
  scrollContainer === document.documentElement ? 0 : scrollContainer.getBoundingClientRect().top;

const SETTLE_CHECK_MS = 16;
const SETTLE_STABLE_CHECKS = 15;
const SETTLE_MAX_CHECKS = 300;

/**
 * Calls back once the activity whose copy link has this id stops moving: rows above it keep growing
 * while their content renders, and a scroll computed before that lands in the wrong place.
 */
export const whenActivitySettles = (linkId: string, callback: () => void): void => {
  let checks = 0;
  let stableChecks = 0;
  let lastTop: number | undefined;
  const check = () => {
    const top = document.getElementById(`${linkId}-permLink`)?.getBoundingClientRect().top;
    stableChecks = top != null && top === lastTop ? stableChecks + 1 : 0;
    lastTop = top;
    if (stableChecks >= SETTLE_STABLE_CHECKS || ++checks >= SETTLE_MAX_CHECKS) {
      callback();
      return;
    }
    window.setTimeout(check, SETTLE_CHECK_MS);
  };
  window.setTimeout(check, SETTLE_CHECK_MS);
};
