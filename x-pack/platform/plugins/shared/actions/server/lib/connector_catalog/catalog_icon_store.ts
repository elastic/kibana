/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** In-memory SVG bytes of the catalog connector icons, keyed by connector type id. */
export interface CatalogIconStore {
  /** Replaces every stored icon with the given ones.
   * Each load should replace the previous icon set. Otherwise an icon dropped from the manifest would keep being served.
   */
  replaceAll(icons: ReadonlyMap<string, Buffer>): void;
  get(connectorTypeId: string): Buffer | undefined;
  has(connectorTypeId: string): boolean;
}

export const createCatalogIconStore = (): CatalogIconStore => {
  let icons: ReadonlyMap<string, Buffer> = new Map();
  return {
    replaceAll: (next) => {
      icons = new Map(next);
    },
    get: (connectorTypeId) => icons.get(connectorTypeId),
    has: (connectorTypeId) => icons.has(connectorTypeId),
  };
};
