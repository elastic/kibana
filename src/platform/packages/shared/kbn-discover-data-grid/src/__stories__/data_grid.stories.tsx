/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import {
  copyToClipboard,
  EuiButton,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';

import {
  createDataGridColumnHelper,
  DataGrid,
  type DataGridAppearance,
  type DataGridCellAction,
  type DataGridCellDensity,
  type DataGridProps,
} from '../..';

interface ExampleRow {
  id: string;
  field: string;
  value: string;
}

const columnHelper = createDataGridColumnHelper<ExampleRow>();
const columns = [
  columnHelper.accessor({
    id: 'field',
    header: 'Field',
    getValue: (row) => row.field,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    getValue: (row) => row.value,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
];
const rows = Array.from({ length: 1_000 }, (_, index) => ({
  id: `row-${index}`,
  field: `field_${index}`,
  value:
    index % 12 === 0
      ? 'A longer value that wraps onto multiple lines and exercises dynamic row measurement.'
      : `value_${index}`,
}));

type ExampleDataGridProps = DataGridProps<ExampleRow>;

const ExampleDataGrid = (props: ExampleDataGridProps) => <DataGrid {...props} />;

interface ConfigurableRow {
  id: string;
  values: readonly string[];
}

interface ConfigurableDataGridProps {
  rowCount: number;
  columnCount: number;
  height: number;
}

const MAX_CONFIGURABLE_ROWS = 10_000;
const MAX_CONFIGURABLE_COLUMNS = 20;
const configurableColumnHelper = createDataGridColumnHelper<ConfigurableRow>();
const getConfigurableRowId = (row: ConfigurableRow) => row.id;
const clampCount = (count: number, minimum: number, maximum: number): number =>
  Number.isFinite(count) ? Math.min(Math.max(Math.floor(count), minimum), maximum) : minimum;

const ConfigurableDataGrid = ({ rowCount, columnCount, height }: ConfigurableDataGridProps) => {
  const safeRowCount = clampCount(rowCount, 0, MAX_CONFIGURABLE_ROWS);
  const safeColumnCount = clampCount(columnCount, 1, MAX_CONFIGURABLE_COLUMNS);
  const configurableColumns = React.useMemo(
    () =>
      Array.from({ length: safeColumnCount }, (_columnValue, columnIndex) => {
        const columnNumber = columnIndex + 1;
        return configurableColumnHelper.accessor({
          id: `column-${columnNumber}`,
          header: `Column ${columnNumber}`,
          getValue: (row) => row.values[columnIndex] ?? '',
          getTextValue: ({ value }) => value,
          renderCell: ({ value }) => value,
        });
      }),
    [safeColumnCount]
  );
  const configurableRows = React.useMemo(
    () =>
      Array.from({ length: safeRowCount }, (_rowValue, rowIndex) => ({
        id: `row-${rowIndex + 1}`,
        values: Array.from(
          { length: safeColumnCount },
          (_cellValue, columnIndex) => `Row ${rowIndex + 1}, column ${columnIndex + 1}`
        ),
      })),
    [safeColumnCount, safeRowCount]
  );

  return (
    <DataGrid
      ariaLabel={`${safeRowCount} rows by ${safeColumnCount} columns`}
      columns={configurableColumns}
      rows={configurableRows}
      getRowId={getConfigurableRowId}
      viewport={{ mode: 'fixed', height }}
      virtualization={{ rows: { estimatedHeight: 40, overscan: 5 } }}
    />
  );
};

interface LinkRow {
  id: string;
  field: string;
  url: string;
}

const linkColumnHelper = createDataGridColumnHelper<LinkRow>();
const linkColumns = [
  linkColumnHelper.accessor({
    id: 'field',
    header: 'Field',
    getValue: (row) => row.field,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
  linkColumnHelper.accessor({
    id: 'url',
    header: 'Value',
    getValue: (row) => row.url,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => (
      <EuiLink href={value} target="_blank">
        {value}
      </EuiLink>
    ),
  }),
];
const linkRows = Array.from({ length: 1_000 }, (_, index) => ({
  id: `row-${index}`,
  field: `url_${index}`,
  url: `https://www.elastic.co/?row=${index}`,
}));
const getLinkRowId = (row: LinkRow) => row.id;

const LinkDataGrid = ({ height }: { height: number }) => (
  <>
    <EuiButton size="s">Before grid</EuiButton>
    <EuiSpacer size="s" />
    <DataGrid
      ariaLabel="Fields with links"
      columns={linkColumns}
      rows={linkRows}
      getRowId={getLinkRowId}
      viewport={{ mode: 'fixed', height }}
    />
    <EuiSpacer size="s" />
    <EuiButton size="s">After grid</EuiButton>
  </>
);

const meta = {
  title: 'Discover/Data grid/Foundation',
  component: ExampleDataGrid,
  parameters: {
    layout: 'padded',
  },
  args: {
    ariaLabel: 'Example fields',
    columns,
    rows,
    getRowId: (row) => row.id,
    viewport: { mode: 'fixed', height: 480 },
    virtualization: {
      rows: {
        estimatedHeight: 40,
        overscan: 5,
      },
    },
  },
} satisfies Meta<typeof ExampleDataGrid>;

export default meta;

export const Default: StoryObj<typeof meta> = {};

export const FillsContainer: StoryObj<typeof meta> = {
  parameters: {
    docs: {
      description: {
        story:
          'With the default `fill` viewport, the grid takes the height of its container, which needs a height of its own, such as the 360px one in this story.',
      },
    },
  },
  decorators: [
    (Story) => (
      <div css={{ blockSize: 360 }}>
        <Story />
      </div>
    ),
  ],
  render: (args) => <ExampleDataGrid {...args} viewport={{ mode: 'fill' }} />,
};

export const ConfigurableSize: StoryObj<typeof ConfigurableDataGrid> = {
  args: {
    rowCount: 1_000,
    columnCount: 5,
    height: 480,
  },
  argTypes: {
    rowCount: {
      control: { type: 'number', min: 0, max: MAX_CONFIGURABLE_ROWS, step: 1 },
      description: 'Number of logical rows in the grid.',
    },
    columnCount: {
      control: { type: 'number', min: 1, max: MAX_CONFIGURABLE_COLUMNS, step: 1 },
      description: 'Number of logical columns in the grid.',
    },
    height: {
      control: { type: 'range', min: 160, max: 800, step: 40 },
      description: 'Height of the contained grid viewport.',
    },
  },
  parameters: {
    controls: {
      include: ['rowCount', 'columnCount', 'height'],
    },
    docs: {
      description: {
        story:
          'Use the controls to change the logical row and column counts while retaining virtualization and stable logical identities.',
      },
    },
  },
  render: (args) => <ConfigurableDataGrid {...args} />,
};

export const InlineLinks: StoryObj<typeof LinkDataGrid> = {
  args: {
    height: 480,
  },
  argTypes: {
    height: {
      control: { type: 'range', min: 160, max: 800, step: 40 },
      description: 'Height of the contained grid viewport.',
    },
  },
  parameters: {
    controls: {
      include: ['height'],
    },
    docs: {
      description: {
        story:
          'Every value cell renders a live link. Tab and Shift+Tab enter the grid on its active cell and leave it without stopping on any link. Press Enter on a value cell to focus its link and Enter again to open it; Escape returns to the cell.',
      },
    },
  },
  render: (args) => <LinkDataGrid {...args} />,
};

// The field column takes 30% of the width within 150–350px, and the value column takes the rest.
const sizedColumns = [
  columnHelper.accessor({
    id: 'field',
    header: 'Field',
    sizing: { minWidth: 150, maxWidth: 350, grow: 3 },
    getValue: (row) => row.field,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    sizing: { minWidth: 100, grow: 7 },
    getValue: (row) => row.value,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
];

export const ColumnSizing: StoryObj<typeof meta> = {
  parameters: {
    docs: {
      description: {
        story:
          "The field column takes 30% of the grid within 150–350px. Drag the container's bottom-right corner to resize it, or drag the inline end of a header cell to resize a column. A dragged width replaces the computed one and is bounded only by the 40px resize minimum.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div css={{ inlineSize: 640, minInlineSize: 200, resize: 'horizontal', overflow: 'hidden' }}>
        <Story />
      </div>
    ),
  ],
  render: (args) => <ExampleDataGrid {...args} columns={sizedColumns} />,
};

interface PresentationDataGridProps {
  cellPadding: DataGridCellDensity['cellPadding'];
  fontSize: DataGridCellDensity['fontSize'];
  border: NonNullable<DataGridAppearance['border']>;
  stripes: boolean;
  rowHover: NonNullable<DataGridAppearance['rowHover']>;
  header: NonNullable<DataGridAppearance['header']>;
}

const PresentationDataGrid = ({
  cellPadding,
  fontSize,
  border,
  stripes,
  rowHover,
  header,
}: PresentationDataGridProps) => (
  <DataGrid
    ariaLabel="Example fields"
    columns={sizedColumns}
    rows={rows}
    getRowId={(row) => row.id}
    viewport={{ mode: 'fixed', height: 480 }}
    density={{ cellPadding, fontSize }}
    appearance={{ border, stripes, rowHover, header }}
  />
);

export const DensityAndAppearance: StoryObj<typeof PresentationDataGrid> = {
  args: {
    cellPadding: 's',
    fontSize: 's',
    border: 'horizontal',
    stripes: true,
    rowHover: 'highlight',
    header: 'underline',
  },
  argTypes: {
    cellPadding: { control: 'inline-radio', options: ['s', 'm', 'l'] },
    fontSize: { control: 'inline-radio', options: ['s', 'm'] },
    border: { control: 'inline-radio', options: ['horizontal', 'none'] },
    stripes: { control: 'boolean' },
    rowHover: { control: 'inline-radio', options: ['highlight', 'none'] },
    header: { control: 'inline-radio', options: ['underline', 'shade', 'hidden'] },
  },
  parameters: {
    controls: {
      include: ['cellPadding', 'fontSize', 'border', 'stripes', 'rowHover', 'header'],
    },
    docs: {
      description: {
        story:
          'Density sets the cell padding and text size; rows take the height of their content, and the virtualizer measures them again. A hidden header stays available to assistive technology.',
      },
    },
  },
  render: (args) => <PresentationDataGrid {...args} />,
};

const LONG_VALUE = Array.from(
  { length: 12 },
  (_, index) =>
    `Sentence ${index + 1} of a long value, which the details show in full and scroll within their maximum height.`
).join(' ');
const actionRows = rows.map((row, index) =>
  index % 25 === 5 ? { ...row, value: LONG_VALUE } : row
);
const logCellAction = action('cell action');

const getValueActions = (value: string): DataGridCellAction[] => [
  {
    id: 'filterFor',
    label: 'Filter for value',
    icon: 'plusCircle',
    onExecute: () => logCellAction('Filter for value', value),
  },
  {
    id: 'filterOut',
    label: 'Filter out value',
    icon: 'minusCircle',
    onExecute: () => logCellAction('Filter out value', value),
  },
  { id: 'copy', label: 'Copy value', icon: 'copy', onExecute: () => copyToClipboard(value) },
];

const actionColumns = [
  columnHelper.accessor({
    id: 'field',
    header: 'Field',
    sizing: { minWidth: 150, maxWidth: 350, grow: 3 },
    getValue: (row) => row.field,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
    getActions: ({ value }) => [
      {
        id: 'filterExists',
        label: 'Filter for field present',
        icon: 'filter',
        onExecute: () => logCellAction('Filter for field present', value),
      },
    ],
    renderDetails: ({ value }) => value,
  }),
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    sizing: { minWidth: 100, grow: 7 },
    getValue: (row) => row.value,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
    getActions: ({ value }) => getValueActions(value),
    renderDetails: ({ row, value }) => (
      <EuiText size="s">
        <p>{value}</p>
        <p>{`From ${row.field}.`}</p>
      </EuiText>
    ),
  }),
];

const CellActionsDataGrid = ({ height }: { height: number }) => (
  <DataGrid
    ariaLabel="Fields with actions"
    columns={actionColumns}
    rows={actionRows}
    getRowId={(row) => row.id}
    viewport={{ mode: 'fixed', height }}
    density={{ cellPadding: 'm', fontSize: 's' }}
  />
);

export const CellActionsAndDetails: StoryObj<typeof CellActionsDataGrid> = {
  args: {
    height: 480,
  },
  argTypes: {
    height: {
      control: { type: 'range', min: 160, max: 800, step: 40 },
      description: 'Height of the contained grid viewport.',
    },
  },
  parameters: {
    controls: {
      include: ['height'],
    },
    docs: {
      description: {
        story:
          "Hover a cell for its actions trigger, and hover the trigger to show the toolbar. With the keyboard, press Enter on a cell to open its details, which repeat the actions in their footer, and Escape to close them and return to the cell. Expand cell opens them too. Press F2 instead to move into the cell's content and actions, and F2 or Escape to return to the cell. Drag the container's bottom-right corner to try narrow columns. Every 25th row, from the 6th, has a long value.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div css={{ inlineSize: 720, minInlineSize: 200, resize: 'horizontal', overflow: 'hidden' }}>
        <Story />
      </div>
    ),
  ],
  render: (args) => <CellActionsDataGrid {...args} />,
};

interface CellActionsFlyoutProps {
  type: 'push' | 'overlay';
}

const CellActionsFlyout = ({ type }: CellActionsFlyoutProps) => {
  const [isOpen, setIsOpen] = useState(true);
  const titleId = useGeneratedHtmlId({ prefix: 'cellActionsFlyoutTitle' });

  return (
    <>
      <EuiButton size="s" onClick={() => setIsOpen(true)}>
        Open flyout
      </EuiButton>
      {isOpen && (
        <EuiFlyout
          type={type}
          ownFocus
          size="m"
          pushMinBreakpoint="xs"
          aria-labelledby={titleId}
          onClose={() => setIsOpen(false)}
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="s">
              <h2 id={titleId}>Document</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <CellActionsDataGrid height={600} />
          </EuiFlyoutBody>
        </EuiFlyout>
      )}
    </>
  );
};

export const CellActionsInAFlyout: StoryObj<typeof CellActionsFlyout> = {
  args: {
    type: 'push',
  },
  argTypes: {
    type: {
      control: 'inline-radio',
      options: ['push', 'overlay'],
      description: "The flyout's type. Discover opens the Doc Viewer in a push flyout by default.",
    },
  },
  parameters: {
    controls: {
      include: ['type'],
    },
    docs: {
      description: {
        story:
          "A cell's details open above the flyout. Keys pressed in them stay in them: Escape closes the details, not the flyout.",
      },
    },
  },
  render: (args) => <CellActionsFlyout {...args} />,
};
