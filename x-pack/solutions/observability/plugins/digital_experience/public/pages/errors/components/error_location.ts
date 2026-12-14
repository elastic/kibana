/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Shortens the first source location for display only; the flyout preserves the original stack. */
export const errorLocation = (stacktrace: string | null): string | undefined => {
  if (!stacktrace) return;
  for (const line of stacktrace.slice(0, 8192).split('\n', 30)) {
    const frame = line
      .trim()
      .replace(/^at\s+/, '')
      .replace(/\)$/, '');
    const position = /:\d+:\d+$/.exec(frame);
    if (!position) continue;
    const prefix = frame.slice(0, position.index);
    const separator = prefix.includes(' (') ? ' (' : '@';
    const split = prefix.indexOf(separator);
    const fn = split > 0 ? prefix.slice(0, split) : '';
    const path = split < 0 ? prefix : prefix.slice(split + separator.length);
    const file = path.split(/[?#]/, 1)[0].split('/').pop();
    if (!file || file.includes(' ')) continue;
    return `${fn ? `${fn} · ` : ''}${file}${position[0]}`;
  }
};
