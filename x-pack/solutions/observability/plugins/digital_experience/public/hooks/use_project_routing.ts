/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import useObservable from 'react-use/lib/useObservable';
import { EMPTY } from 'rxjs';
import type { ProjectRouting } from '@kbn/es-query';
import { useKibanaServices } from './use_kibana_services';

/**
 * The project routing the browser's searches use under cross-project search (CPS): the space's.
 * Digital Experience registers as a read-only picker (see `plugin.ts`) so that the picker shows
 * what the routes read, as they route by the space too. `undefined` without CPS, which makes
 * Lens search this project alone.
 */
export const useProjectRouting = (): ProjectRouting | undefined => {
  const { cps } = useKibanaServices();
  return useObservable(cps?.cpsManager?.getProjectRouting$() ?? EMPTY, undefined);
};
