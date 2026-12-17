/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The rows of every "top" list of an application: pages, clicks, errors, requests, resources. */
export const TOP_ROWS = 10;

/**
 * The pages Top pages and Entry pages hold, which their tables page through ten at a time: the
 * busiest pages of an app are rarely all the pages it has.
 */
export const PAGE_LIST_ROWS = 50;

/** The error groups the Errors tab lists, most frequent first, for its table to page through. */
export const ERROR_GROUPS_ROWS = 100;

/** The OS names an OS picker lists, at most: Android, iOS and iPadOS today. */
export const OS_NAME_ROWS = 100;

/** The OS majors an OS version picker lists, at most, e.g. `iOS 18`. */
export const OS_VERSION_ROWS = 100;

/** The connection types a network picker lists, at most, e.g. `wifi` and `cell`. */
export const NETWORK_TYPE_ROWS = 100;

/** The device models a device picker lists, at most, the most used first. */
export const DEVICE_MODEL_ROWS = 100;

/** The screens a screen picker lists, at most, the most shown first. */
export const SCREEN_ROWS = 100;

/** The countries a country picker lists, at most: every ISO 3166 country. */
export const COUNTRY_ROWS = 250;
