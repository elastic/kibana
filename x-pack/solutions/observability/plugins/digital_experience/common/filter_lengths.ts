/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Shared by the routes' validation and the app's URL params, so a URL the app accepts never fails
// the route it queries.

/**
 * Longest environment the routes accept, APM's `ignore_above` for `service.environment`; longer
 * ones (kept only by logs-mode OTel indices) could overflow the request header once in the URL.
 */
export const MAX_ENVIRONMENT_LENGTH = 1024;

/** Longest application name the routes accept, APM's `ignore_above` for `service.name`. */
export const MAX_SERVICE_NAME_LENGTH = 1024;

/** Longest mobile release the routes accept, as long as an application name. */
export const MAX_RELEASE_LENGTH = MAX_SERVICE_NAME_LENGTH;

/** Longest mobile `os.name` the routes accept, e.g. `iPadOS`. */
export const MAX_OS_NAME_LENGTH = 64;

/** Longest mobile OS version filter the routes accept: an OS name and its major, e.g. `iOS 18`. */
export const MAX_OS_VERSION_LENGTH = MAX_OS_NAME_LENGTH + 16;

/** Longest mobile `network.connection.type` the routes accept, e.g. `cell`. */
export const MAX_NETWORK_TYPE_LENGTH = 64;

/** Longest mobile country the routes accept: an ISO code from GeoIP, with room for other forms. */
export const MAX_COUNTRY_LENGTH = 64;

/** Longest mobile `device.model.identifier` the routes accept, e.g. `iPhone15,2` or `Pixel 8`. */
export const MAX_DEVICE_MODEL_LENGTH = 256;

/** Longest screen name the routes accept; the SDKs send class names or navigation titles. */
export const MAX_SCREEN_NAME_LENGTH = 256;

/** A string's Unicode code points, the unit ES|QL `LENGTH` and filter value limits use. */
export const codePointLength = (value: string): number => [...value].length;
