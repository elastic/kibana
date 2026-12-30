/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Decides which source each service ships its logs to when a unit has several: the entry
 * service (the edge of the application) uses the first source, and the services behind it
 * share the remaining ones. With one source, everything goes to it.
 */
export const createSourceAssigner = <T>(sources: readonly T[], entryService: string) => {
  const [first, ...rest] = sources;
  const assigned = new Map<string, T>();

  return (serviceName: string): T => {
    if (rest.length === 0 || serviceName === entryService) {
      return first;
    }
    let source = assigned.get(serviceName);
    if (!source) {
      // Round-robin in order of first appearance keeps a service on one source for the run.
      source = rest[assigned.size % rest.length];
      assigned.set(serviceName, source);
    }
    return source;
  };
};
