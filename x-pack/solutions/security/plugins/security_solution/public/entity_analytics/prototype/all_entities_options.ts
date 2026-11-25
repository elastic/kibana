/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';

/** What a prototype version can change on the All entities page. The defaults are v.0. */
export interface AllEntitiesPrototypeOptions {
  /** The standard Kibana date picker (as in Discover) instead of the three preset ranges. */
  kibanaDatePicker: boolean;
  /** "vs. previous period" under the tiles' counts instead of "vs. previous 7d". */
  genericComparisonLabel: boolean;
}

const DEFAULT_OPTIONS: AllEntitiesPrototypeOptions = {
  kibanaDatePicker: false,
  genericComparisonLabel: false,
};

const AllEntitiesOptionsContext = createContext<AllEntitiesPrototypeOptions>(DEFAULT_OPTIONS);

export const AllEntitiesOptionsProvider = AllEntitiesOptionsContext.Provider;
export const useAllEntitiesOptions = () => useContext(AllEntitiesOptionsContext);
