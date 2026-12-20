/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';

import type { DataSourceClass } from './data_source_class';
import type { DatasetWizardContent } from './types';

export interface WizardContextValue {
  /** Lets the active step report its validity and validation to the wizard. */
  readonly setContent: (content: DatasetWizardContent) => void;
  /** The selected data source; `undefined` while none is selected or its name is unknown. */
  readonly dataSource?: DataSourceClass;
}

const WizardContext = createContext<WizardContextValue>({
  setContent: () => {},
});

export const WizardContextProvider = WizardContext.Provider;

export const useWizardContext = (): WizardContextValue => useContext(WizardContext);
