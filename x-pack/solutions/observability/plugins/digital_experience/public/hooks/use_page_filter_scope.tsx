/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import { NO_PAGE_FILTER_SCOPE, type PageFilterScope } from '../../common/page_filter_scope';

const PageFilterScopeContext = createContext<PageFilterScope>(NO_PAGE_FILTER_SCOPE);

/** Gives the panels of the Overview what its page filters are set to, for what they can't narrow. */
export const PageFilterScopeProvider = PageFilterScopeContext.Provider;

export const usePageFilterScope = (): PageFilterScope => useContext(PageFilterScopeContext);
