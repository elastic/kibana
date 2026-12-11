/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface EdotBrowserViewport {
  width: number;
  height: number;
}

const DESKTOP_VIEWPORTS: readonly EdotBrowserViewport[] = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
];
export const MOBILE_VIEWPORT: EdotBrowserViewport = { width: 390, height: 844 };

/**
 * The viewport of a browser, which its click records and its replay both report. Mobile browsers
 * use a phone size, and desktop ones one of a few window sizes, picked from a hash of the user
 * agent so that it never changes the random draws of the rest of the session.
 */
export const getSessionViewport = (
  userAgent: string,
  isMobile: boolean
): EdotBrowserViewport => {
  if (isMobile) {
    return MOBILE_VIEWPORT;
  }
  const hash = Array.from(userAgent).reduce(
    (sum, char) => (sum * 31 + char.charCodeAt(0)) % 0x100000000,
    7
  );
  return DESKTOP_VIEWPORTS[hash % DESKTOP_VIEWPORTS.length];
};
