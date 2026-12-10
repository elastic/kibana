/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';
import type { EuiLinkProps } from '@elastic/eui';
import { EuiLink } from '@elastic/eui';

const FlyoutFieldLinkContext = createContext(false);

/**
 * Returns true when rendered inside a FlyoutFieldLink.
 */
export const useIsInFlyoutFieldLink = (): boolean => useContext(FlyoutFieldLinkContext);

/**
 * Link that wraps a field value in the flyout.
 * Lets the formatted value inside it skip formatters that render their own link.
 */
export const FlyoutFieldLink = ({ children, ...props }: EuiLinkProps) => (
  <EuiLink {...props}>
    <FlyoutFieldLinkContext.Provider value={true}>{children}</FlyoutFieldLinkContext.Provider>
  </EuiLink>
);
