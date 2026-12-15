/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const ARC_APP_ROUTES = ['/app/arc', '/app/context_engine'] as const;

interface IsArcNavActiveParams {
  /** The current path name including the basePath + hash value but without any query params. */
  pathNameSerialized: string;
  /** Prepends a path with the basePath. */
  prepend: (path: string) => string;
}

/** Keeps the Arc navigation entry active on Arc pages and on the pages of the apps reached from Arc. */
export const getIsArcNavActive = ({ pathNameSerialized, prepend }: IsArcNavActiveParams): boolean =>
  ARC_APP_ROUTES.some((appRoute) => {
    const appUrl = prepend(appRoute);
    return (
      pathNameSerialized === appUrl ||
      pathNameSerialized.startsWith(`${appUrl}/`) ||
      pathNameSerialized.startsWith(`${appUrl}#`)
    );
  });
