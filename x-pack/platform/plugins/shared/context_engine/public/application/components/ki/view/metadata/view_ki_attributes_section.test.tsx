/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen, within } from '@testing-library/react';
import React from 'react';
import {
  EDITED_AT_ATTRIBUTE,
  EDITED_BY_ATTRIBUTE,
  LAST_SEEN_AT_ATTRIBUTE,
  RELATIONSHIP_KEY_ATTRIBUTE,
} from '../../../../../../common/dreaming';
import type { KiDocument } from '../../../../../../common/http_api/knowledge_indicators';
import { ViewKiAttributesSection } from './view_ki_attributes_section';

const renderSection = (document: KiDocument) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <ViewKiAttributesSection document={document} />
      </EuiProvider>
    </I18nProvider>
  );

describe('ViewKiAttributesSection', () => {
  it('renders attribute rows from document attributes', () => {
    renderSection({
      attributes: {
        region: 'us-east',
        tier: 'gold',
        blank: '   ',
      },
    });

    const list = screen.getByTestId('contextViewKiAttributesList');
    expect(within(list).getByText('region')).toBeInTheDocument();
    expect(within(list).getByText('us-east')).toBeInTheDocument();
    expect(within(list).getByText('tier')).toBeInTheDocument();
    expect(within(list).getByText('gold')).toBeInTheDocument();
    expect(within(list).getByText('blank')).toBeInTheDocument();
  });

  it('shows readable labels for known memory attributes', () => {
    renderSection({
      attributes: {
        'memory.number_of_occurrences': '12',
      },
    });

    const list = screen.getByTestId('contextViewKiAttributesList');
    expect(within(list).getByText('Occurrences')).toBeInTheDocument();
    expect(within(list).getByText('12')).toBeInTheDocument();
    expect(within(list).queryByText('memory.number_of_occurrences')).not.toBeInTheDocument();
  });

  it('hides the internal memory.key attribute', () => {
    renderSection({
      attributes: {
        [RELATIONSHIP_KEY_ATTRIBUTE]: 'from|rel|to',
        region: 'eu-west',
      },
    });

    const list = screen.getByTestId('contextViewKiAttributesList');
    expect(within(list).queryByText(RELATIONSHIP_KEY_ATTRIBUTE)).not.toBeInTheDocument();
    expect(within(list).queryByText('from|rel|to')).not.toBeInTheDocument();
    expect(within(list).getByText('region')).toBeInTheDocument();
  });

  it('hides memory edit provenance attributes', () => {
    renderSection({
      attributes: {
        [EDITED_BY_ATTRIBUTE]: 'workflow://edit-wf',
        [EDITED_AT_ATTRIBUTE]: '2026-03-01T10:00:00.000Z',
        region: 'eu-west',
      },
    });

    const list = screen.getByTestId('contextViewKiAttributesList');
    expect(within(list).queryByText(EDITED_BY_ATTRIBUTE)).not.toBeInTheDocument();
    expect(within(list).queryByText('workflow://edit-wf')).not.toBeInTheDocument();
    expect(within(list).queryByText(EDITED_AT_ATTRIBUTE)).not.toBeInTheDocument();
    expect(within(list).getByText('region')).toBeInTheDocument();
  });

  it('formats date attributes with KiFormattedDate', () => {
    renderSection({
      attributes: {
        [LAST_SEEN_AT_ATTRIBUTE]: '2026-01-15T12:00:00.000Z',
      },
    });

    expect(screen.getByText('Last seen')).toBeInTheDocument();
    expect(screen.getByTestId('contextViewKiAttributeDate')).toBeInTheDocument();
  });

  it('renders nothing when there are no attributes', () => {
    const { container } = renderSection({});

    expect(screen.queryByTestId('contextViewKiAttributesSection')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it('renders rows for whitespace-only attribute values', () => {
    renderSection({
      attributes: {
        '': 'x',
        onlySpaces: '  ',
      },
    });

    expect(screen.getByTestId('contextViewKiAttributesSection')).toBeInTheDocument();
    expect(screen.getByTestId('contextViewKiAttributesList')).toBeInTheDocument();
    expect(screen.getByText('onlySpaces')).toBeInTheDocument();
  });
});
