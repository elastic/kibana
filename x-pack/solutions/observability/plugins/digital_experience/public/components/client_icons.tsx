/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { EuiIcon } from '@elastic/eui';
import { getAgentIcon } from '@kbn/custom-icons';
import { DEVICE_DESKTOP_LABEL, DEVICE_MOBILE_LABEL } from '../../common/otel_source_fields';

const chrome = (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <circle cx="12" cy="12" r="11" fill="#fbbc04" />
    <path fill="#ea4335" d="M2.5 6.5a11 11 0 0 1 19 0H12l-4.7 8.2Z" />
    <path fill="#34a853" d="M2.5 6.5A11 11 0 0 0 12 23l4.7-8.3H7.3Z" />
    <circle cx="12" cy="12" r="5" fill="#4285f4" stroke="white" strokeWidth="1.6" />
  </svg>
);

const safari = (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <circle cx="12" cy="12" r="11" fill="#0487e6" stroke="#c4ddea" />
    <circle
      cx="12"
      cy="12"
      r="8.8"
      stroke="white"
      strokeWidth="1.6"
      strokeDasharray=".8 1.5"
      fill="none"
    />
    <path fill="#fff" d="M4 20l6-10 4 4Z" />
    <path fill="#ff483f" d="M20 4l-6 10-4-4Z" />
  </svg>
);

const edge = (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path fill="#0784d8" d="M1 12a11 11 0 1 0 21 4c-4 2-10 1-11-2-2-4 3-6 6-3C14 4 4 4 1 12Z" />
    <path fill="#0cb5ce" d="M1 12a11 11 0 0 0 16 10C6 23 3 11 12 9 10 5 3 6 1 12Z" />
    <path fill="#30c698" d="M1 12C3 5 15 6 15 12c0 2-2 2-3 2 5 4 11 1 11-4C21-3 1-2 1 12Z" />
  </svg>
);

const firefox = (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <circle cx="12" cy="13" r="9" fill="#7845e0" />
    <path
      fill="#ff7139"
      d="M4 4 7 7l5 1-4 3c-1 3 3 5 6 2-1 5-8 5-9 0 0 8 14 8 13-2-1-4-6-5-4-11 2 4 9 6 9 13a11 11 0 1 1-22 0c0-3 2-5 3-9Z"
    />
    <path fill="#ffbd4f" d="M14 0c-1 6 9 8 5 17C26 7 17 5 14 0Z" />
  </svg>
);

const apple = (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="currentColor">
    <path d="M17 1c.1 2.1-1.7 5-4.6 5 .1-2.6 2.1-4.8 4.6-5ZM21 8.9c-3.3 2-3.3 7.1.6 8.6-1.3 3.2-3.2 5.7-5.2 5.5-1.5-.1-2.2-1.1-4.1-1.1-1.6 0-2.8 1.1-4.1 1.1C5 23 1.5 15.5 2.8 10.9c1.1-4.1 5-5.3 7.5-4.3l2.2.7 2.6-.9c2.3-.7 4.8.1 5.9 2.5Z" />
  </svg>
);

// Tux, simplified: a black penguin with a white belly and yellow beak and feet. On a dark
// background its body has a light outline, or only the belly would show.
const linuxIcon = (dark: boolean) => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path
      fill="#1d1d1b"
      stroke={dark ? '#c8ccd4' : 'none'}
      strokeWidth={dark ? 1 : 0}
      d="M12 1c3 0 4.5 2.4 4.5 5.5 0 2 1.4 3.4 2.6 5.6 1.4 2.6 1.2 6.4-1.6 7.9H6.5c-2.8-1.5-3-5.3-1.6-7.9 1.2-2.2 2.6-3.6 2.6-5.6C7.5 3.4 9 1 12 1Z"
    />
    <ellipse cx="12" cy="14.5" rx="4.4" ry="5.3" fill="#fff" />
    <circle cx="10.4" cy="5.6" r="1" fill="#fff" />
    <circle cx="13.6" cy="5.6" r="1" fill="#fff" />
    <path fill="#f4b400" d="M10 7.6h4l-2 2Z" />
    <path
      fill="#f4b400"
      d="M4 20.5c1-1.6 3.6-1.6 4.6 0l.4 2.5H3.4ZM15 20.5c1-1.6 3.6-1.6 4.6 0l1 2.5H14.6Z"
    />
  </svg>
);

const BROWSER_ICONS = new Map<string, ReactElement>([
  ['Chrome', chrome],
  ['Chrome Mobile', chrome],
  ['Safari', safari],
  ['Mobile Safari', safari],
  ['Edge', edge],
  ['Microsoft Edge', edge],
  ['Firefox', firefox],
]);

/** The icon of a browser, `null` for one without an icon. */
export const browserIcon = (browser: string | null): ReactElement | null =>
  BROWSER_ICONS.get(browser ?? '') ?? null;

/** The icon of an operating system, `null` for one without an icon. */
export const osIcon = (os: string | null, dark: boolean): ReactElement | null => {
  switch (os) {
    case 'Windows':
      return <EuiIcon type="logoWindows" aria-hidden />;
    case 'Android':
      return <EuiIcon type={getAgentIcon('opentelemetry/android', dark)} aria-hidden />;
    case 'iOS':
    case 'macOS':
    case 'Mac OS X':
      return apple;
    case 'Linux':
    case 'Ubuntu':
      return linuxIcon(dark);
    default:
      return null;
  }
};

/**
 * The icon of a device, as the Overview's device filter names it: a mobile or a desktop, the
 * labels a browser without a device model or type is given. `null` for a device model.
 */
export const deviceIcon = (device: string | null): ReactElement | null => {
  switch (device) {
    case DEVICE_MOBILE_LABEL:
      return <EuiIcon type="mobile" aria-hidden />;
    case DEVICE_DESKTOP_LABEL:
      return <EuiIcon type="display" aria-hidden />;
    default:
      return null;
  }
};
