/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Bottom clearance so page content clears the Ask AlertZero FAB. */
export const ALERTZERO_FAB_CONTENT_OFFSET = 96;

/**
 * Top inset for AlertZero page sections. Kept small so titles sit snug under
 * Kibana chrome (closer to Discover / Chats than a full `l`/`xl` pad).
 */
export const ALERTZERO_PAGE_PADDING_TOP = 12;

/** Watches section secondary nav width (Throughline panel feel). */
export const ALERTZERO_WATCHES_SUBNAV_WIDTH = 240;

/** Page content column. */
export const ALERTZERO_PAGE_CONTENT_WIDTH = 1000;

/**
 * The application scroll container's height. Kibana's `--kbn-layout--application-height` already
 * leaves out the chrome's top bar and bottom margin, so it is the height as is.
 */
export const ALERTZERO_APPLICATION_HEIGHT = 'var(--kbn-layout--application-height, 100vh)';
