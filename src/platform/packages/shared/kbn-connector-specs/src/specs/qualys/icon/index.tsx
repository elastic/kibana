/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiIcon } from '@elastic/eui';
import type { ConnectorIconProps } from '../../../types';
// Qualys shield mark, cut from elastic/integrations packages/qualys_vmdr/img/qualys-vmdr-logo.svg:
// the two shield paths unchanged, the wordmark dropped, the viewBox squared around the shield.
import qualysIcon from './qualys.svg';

export default (props: ConnectorIconProps) => {
  return <EuiIcon type={qualysIcon} {...props} />;
};
