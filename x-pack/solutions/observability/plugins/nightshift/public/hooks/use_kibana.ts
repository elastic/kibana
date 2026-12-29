/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, ScopedHistory } from '@kbn/core/public';
import type { BehaviorSubject } from 'rxjs';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { FocusedSignificantEventService } from '../chat/focused_significant_event_service';
import type { NightshiftStartDependencies } from '../types';

/**
 * Flat `core & dependencies` shape, mirroring the observability plugin's
 * `StartServices` this app was extracted from, so consumers keep destructuring
 * `useKibana().services` directly.
 */
export type StartServices = CoreStart &
  NightshiftStartDependencies & {
    /** Set by the app root; false outside it, for example in a test that does not provide it. */
    isServerless?: boolean;
    appParams: {
      history: ScopedHistory;
    };
    focusedSignificantEventService: FocusedSignificantEventService;
    hidesSectionLinks$: BehaviorSubject<boolean>;
  };

const useTypedKibana = () => useKibana<StartServices>();

export { useTypedKibana as useKibana };
