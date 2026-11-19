/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import React from 'react';
import { euiIncludeSelectorInFocusTrap } from '../constants';
import { styles } from './layout_secondary.styles';

export interface LayoutSecondaryProps {
  children: ReactNode;
}

/**
 * The secondary app slot, between the application and the sidebar.
 *
 * @experimental
 */
export const LayoutSecondary = ({ children }: LayoutSecondaryProps) => (
  <div
    css={styles.root}
    className="kbnChromeLayoutSecondary"
    data-test-subj="kbnChromeLayoutSecondary"
    data-kbn-preserve-zindex="true"
    {...euiIncludeSelectorInFocusTrap.prop}
  >
    {children}
  </div>
);
