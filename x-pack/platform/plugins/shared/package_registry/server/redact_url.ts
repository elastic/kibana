/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The URL without its user name and password, for logs and error messages. */
export const redactUrl = (url: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!parsed.username && !parsed.password) {
    return url;
  }
  parsed.username = '';
  parsed.password = '';
  return parsed.href;
};

/** Replaces the URL in a message, as given or normalised, by its redacted form. */
export const redactUrlIn = (message: string, url: string): string => {
  const redacted = redactUrl(url);
  let normalised = url;
  try {
    normalised = new URL(url).href;
  } catch {
    // Not a URL: only the given form can appear.
  }
  return message.split(url).join(redacted).split(normalised).join(redacted);
};
