/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';

/**
 * Closes the "View" filter popover if it is open. EUI unmounts a popover as soon as it closes,
 * so rendered filter items mean the popover is open.
 */
export const closeViewFilterPopoverIfOpen = async () => {
  const viewButton = screen.queryByTestId('viewButton');

  if (!screen.queryAllByTestId('filterItem').length || !viewButton) return;

  fireEvent.click(viewButton);
  await waitFor(() => {
    expect(screen.queryAllByTestId('filterItem')).toHaveLength(0);
  });
};
