/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// injectCsp() in prepare_html.ts de-dupes on an exact string match of this value.
export const CUSTOM_CONTENT_CSP_META =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; form-action 'none';\">";

// Scripts, popups and forms stay off in both. Top navigation by a user click is only safe because
// sanitizeHtml leaves nothing but links to the allowed apps.
export const CUSTOM_CONTENT_IFRAME_SANDBOX_TOP_NAV_ONLY = 'allow-top-navigation-by-user-activation';

// `allow-same-origin` lets the parent listen to clicks in the frame (see interactions.ts), only for a
// host that listens. Never add `allow-scripts` next to it: together they let the content remove its
// own sandbox.
export const CUSTOM_CONTENT_IFRAME_SANDBOX_WITH_SAME_ORIGIN = `${CUSTOM_CONTENT_IFRAME_SANDBOX_TOP_NAV_ONLY} allow-same-origin`;

export const CUSTOM_CONTENT_ALLOWED_LINK_APPS: readonly string[] = ['dashboards', 'discover'];
