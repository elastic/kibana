/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import { EuiCodeBlock, EuiSpacer, EuiText } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

/** Tall enough to read, and the block scrolls inside it, as a long profile has many lines. */
const JSON_HEIGHT = 480;

/** The profile as Elasticsearch sent it, which can be copied, to read it or to share it. */
export const JsonTab = ({ profile }: { profile: unknown }) => {
  // Only made when the tab is open, since a profile with many drivers and plans is long.
  const text = useMemo(() => JSON.stringify(profile, null, 2), [profile]);

  return (
    <div data-test-subj="esqlQueryProfileJson">
      <EuiText size="xs" color="subdued">
        <p>
          <FormattedMessage
            id="data.inspector.queryProfile.jsonDescription"
            defaultMessage="The profile of this run as Elasticsearch sent it. The rows of the result are not part of it, but it can contain parts of your query and node names, so check it before you share it."
          />
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiCodeBlock
        language="json"
        fontSize="s"
        paddingSize="s"
        isCopyable
        isVirtualized
        overflowHeight={JSON_HEIGHT}
        data-test-subj="esqlQueryProfileJsonCode"
      >
        {text}
      </EuiCodeBlock>
    </div>
  );
};
