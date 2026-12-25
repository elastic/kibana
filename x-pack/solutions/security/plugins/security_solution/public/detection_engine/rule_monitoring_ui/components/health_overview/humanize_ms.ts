/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Formats a duration in milliseconds for the health overview KPIs:
 * `850 ms`, `12.3s`, `4m 5s`, `2h 10m`.
 */
export function humanizeMs(ms: number): string {
  if (ms < 1000) {
    return `${ms} ms`;
  }

  // From 59,950 ms, one decimal would round up to "60.0s", so those durations are shown in minutes
  if (ms < 59950) {
    return `${(ms / 1000).toFixed(1)}s`;
  }

  // Round to whole seconds before splitting, so 119,600 ms reads "2m", not "1m 60s"
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes < 60) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}
