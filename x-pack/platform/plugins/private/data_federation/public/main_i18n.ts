/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const mainTranslations = {
  pageTitle: i18n.translate('xpack.dataFederation.pageTitle', {
    defaultMessage: 'ES|QL Data Federation',
  }),

  pageDescription: i18n.translate('xpack.dataFederation.pageDescription', {
    defaultMessage:
      'Connect to external data sources and add specific datasets to query with ES|QL, just like your indexed data. No ingestion required.',
  }),

  experimental: i18n.translate('xpack.dataFederation.technicalPreview', {
    defaultMessage: 'Technical Preview',
  }),

  docsLink: i18n.translate('xpack.dataFederation.docsLink', {
    defaultMessage: 'Learn more',
  }),

  quickstartLink: i18n.translate('xpack.dataFederation.quickstartLink', {
    defaultMessage: 'Quickstart',
  }),

  usageLink: i18n.translate('xpack.dataFederation.usageLink', {
    defaultMessage: 'Usage stats',
  }),
  usageComingSoon: i18n.translate('xpack.dataFederation.usageComingSoon', {
    defaultMessage: 'Coming soon',
  }),

  columns: {
    dataSources: {
      name: i18n.translate('xpack.dataFederation.table.columnName', {
        defaultMessage: 'Name',
      }),
      type: i18n.translate('xpack.dataFederation.table.columnType', {
        defaultMessage: 'Type',
      }),
      dataSetsCount: i18n.translate('xpack.dataFederation.table.columnDataSetsCount', {
        defaultMessage: 'Datasets',
      }),
      status: i18n.translate('xpack.dataFederation.table.columnStatus', {
        defaultMessage: 'Status',
      }),
      connectionStatusConnected: i18n.translate(
        'xpack.dataFederation.table.connectionStatusConnected',
        {
          defaultMessage: 'Connected',
        }
      ),
      connectionStatusBroken: i18n.translate('xpack.dataFederation.table.connectionStatusBroken', {
        defaultMessage: 'Disconnected',
      }),
      connectionLastUpdated: (time: string) =>
        i18n.translate('xpack.dataFederation.table.connectionLastUpdated', {
          defaultMessage: 'Last updated {time}',
          values: { time },
        }),
      connectionFailure: {
        title: i18n.translate('xpack.dataFederation.table.connectionFailureTitle', {
          defaultMessage: 'Connection failed',
        }),
        issueTitles: {
          authentication: i18n.translate(
            'xpack.dataFederation.table.connectionFailureIssueAuthentication',
            {
              defaultMessage: 'Authentication failed',
            }
          ),
          unreachable: i18n.translate(
            'xpack.dataFederation.table.connectionFailureIssueUnreachable',
            {
              defaultMessage: 'Data source unreachable',
            }
          ),
          permissions: i18n.translate(
            'xpack.dataFederation.table.connectionFailureIssuePermissions',
            {
              defaultMessage: 'Access denied',
            }
          ),
        },
        solutions: {
          authentication: i18n.translate(
            'xpack.dataFederation.table.connectionFailureSolutionAuthentication',
            {
              defaultMessage:
                'The stored credentials were rejected. Update them in the data source settings.',
            }
          ),
          unreachable: i18n.translate(
            'xpack.dataFederation.table.connectionFailureSolutionUnreachable',
            {
              defaultMessage:
                'The connection timed out. Check the endpoint and make sure Elasticsearch can reach it, then retry.',
            }
          ),
          permissions: i18n.translate(
            'xpack.dataFederation.table.connectionFailureSolutionPermissions',
            {
              defaultMessage:
                'The credentials cannot read this data. Grant them read access, or switch to credentials that have it.',
            }
          ),
        },
        editButton: i18n.translate('xpack.dataFederation.table.connectionFailureEditButton', {
          defaultMessage: 'Edit data source',
        }),
        retryButton: i18n.translate('xpack.dataFederation.table.connectionFailureRetryButton', {
          defaultMessage: 'Retry connection',
        }),
      },
      connectionStatusChecking: i18n.translate(
        'xpack.dataFederation.table.connectionStatusChecking',
        {
          defaultMessage: 'Checking connection…',
        }
      ),
      connectionStatusClosed: i18n.translate('xpack.dataFederation.table.connectionStatusClosed', {
        defaultMessage: 'Open the data source to check its connection',
      }),
      description: i18n.translate('xpack.dataFederation.table.columnDescription', {
        defaultMessage: 'Description',
      }),
      state: i18n.translate('xpack.dataFederation.table.columnState', {
        defaultMessage: 'State',
      }),
      stateOpen: i18n.translate('xpack.dataFederation.table.stateOpen', {
        defaultMessage: 'Open',
      }),
      stateClosed: i18n.translate('xpack.dataFederation.table.stateClosed', {
        defaultMessage: 'Closed',
      }),
      openAction: i18n.translate('xpack.dataFederation.table.openAction', {
        defaultMessage: 'Open data source',
      }),
      closeAction: i18n.translate('xpack.dataFederation.table.closeAction', {
        defaultMessage: 'Close data source',
      }),
      actions: i18n.translate('xpack.dataFederation.table.columnActions', {
        defaultMessage: 'Actions',
      }),
      moreActions: i18n.translate('xpack.dataFederation.table.moreActions', {
        defaultMessage: 'More actions',
      }),
      editAction: i18n.translate('xpack.dataFederation.table.editAction', {
        defaultMessage: 'Edit',
      }),
      editActionUnsupportedTypeDescription: i18n.translate(
        'xpack.dataFederation.table.editActionUnsupportedTypeDescription',
        {
          defaultMessage: 'This data source type is not supported for editing in this view.',
        }
      ),
      deleteAction: i18n.translate('xpack.dataFederation.table.deleteAction', {
        defaultMessage: 'Delete',
      }),
      deleteActionHasDataSetsDescription: i18n.translate(
        'xpack.dataFederation.table.deleteActionHasDataSetsDescription',
        {
          defaultMessage:
            'To delete a data source, you must first delete all datasets that read from it.',
        }
      ),
      caption: i18n.translate('xpack.dataFederation.table.caption', {
        defaultMessage: 'Data sources',
      }),
      noItems: i18n.translate('xpack.dataFederation.table.noItems', {
        defaultMessage:
          "You don't have any data sources yet. Connect to a data source to get started.",
      }),
      searchPlaceholder: i18n.translate('xpack.dataFederation.search.placeholder', {
        defaultMessage: 'Search data sources…',
      }),
    },
    dataSets: {
      name: i18n.translate('xpack.dataFederation.setsTable.columnName', {
        defaultMessage: 'Name',
      }),
      dataSourceId: i18n.translate('xpack.dataFederation.setsTable.columnDataSourceId', {
        defaultMessage: 'Data source',
      }),
      dataSourceType: i18n.translate('xpack.dataFederation.setsTable.columnDataSourceType', {
        defaultMessage: 'Data source type',
      }),
      dataSourceTypeMissing: i18n.translate(
        'xpack.dataFederation.setsTable.dataSourceTypeMissing',
        {
          defaultMessage: 'Unknown',
        }
      ),
      resource: i18n.translate('xpack.dataFederation.setsTable.columnResource', {
        defaultMessage: 'Resource',
      }),
      description: i18n.translate('xpack.dataFederation.setsTable.columnDescription', {
        defaultMessage: 'Description',
      }),
      state: i18n.translate('xpack.dataFederation.setsTable.columnState', {
        defaultMessage: 'State',
      }),
      stateOpen: i18n.translate('xpack.dataFederation.setsTable.stateOpen', {
        defaultMessage: 'Open',
      }),
      stateClosed: i18n.translate('xpack.dataFederation.setsTable.stateClosed', {
        defaultMessage: 'Closed',
      }),
      openAction: i18n.translate('xpack.dataFederation.setsTable.openAction', {
        defaultMessage: 'Open',
      }),
      closeAction: i18n.translate('xpack.dataFederation.setsTable.closeAction', {
        defaultMessage: 'Close',
      }),
      openDisabledBecauseDataSourceClosed: i18n.translate(
        'xpack.dataFederation.setsTable.openDisabledBecauseDataSourceClosed',
        {
          defaultMessage: 'The data source is closed, so this dataset cannot be opened.',
        }
      ),
      actions: i18n.translate('xpack.dataFederation.setsTable.columnActions', {
        defaultMessage: 'Actions',
      }),
      editAction: i18n.translate('xpack.dataFederation.setsTable.editAction', {
        defaultMessage: 'Edit',
      }),
      cloneAction: i18n.translate('xpack.dataFederation.setsTable.cloneAction', {
        defaultMessage: 'Clone',
      }),
      deleteAction: i18n.translate('xpack.dataFederation.setsTable.deleteAction', {
        defaultMessage: 'Delete',
      }),
      discoverAction: i18n.translate('xpack.dataFederation.setsTable.discoverAction', {
        defaultMessage: 'Open in Discover',
      }),
      moreActions: i18n.translate('xpack.dataFederation.setsTable.moreActions', {
        defaultMessage: 'More actions',
      }),
      caption: i18n.translate('xpack.dataFederation.setsTable.caption', {
        defaultMessage: 'Datasets',
      }),
      noItems: i18n.translate('xpack.dataFederation.setsTable.noItems', {
        defaultMessage: 'Add a dataset to start querying your data sources.',
      }),
      searchPlaceholder: i18n.translate('xpack.dataFederation.setsSearch.placeholder', {
        defaultMessage: 'Search datasets…',
      }),
      addButtonLabel: i18n.translate('xpack.dataFederation.setsAddButtonLabel', {
        defaultMessage: 'Add dataset',
      }),
    },
  },

  tabs: {
    sets: i18n.translate('xpack.dataFederation.tabs.sets', {
      defaultMessage: 'Datasets',
    }),
    sources: i18n.translate('xpack.dataFederation.tabs.sources', {
      defaultMessage: 'Data sources',
    }),
  },

  actions: {
    addButtonLabel: i18n.translate('xpack.dataFederation.addButtonLabel', {
      defaultMessage: 'Connect data source',
    }),
  },

  bulkActions: {
    dataSources: {
      manage: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.manageDataSources', {
          defaultMessage: 'Manage {count, plural, one {# data source} other {# data sources}}',
          values: { count },
        }),
      open: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.openDataSources', {
          defaultMessage: 'Open {count, plural, one {data source} other {data sources}}',
          values: { count },
        }),
      close: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.closeDataSources', {
          defaultMessage: 'Close {count, plural, one {data source} other {data sources}}',
          values: { count },
        }),
      delete: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.deleteDataSources', {
          defaultMessage: 'Delete {count, plural, one {data source} other {data sources}}',
          values: { count },
        }),
      deleteDisabledReason: i18n.translate(
        'xpack.dataFederation.bulkActions.deleteDataSourcesDisabledReason',
        {
          defaultMessage:
            "Data sources that have datasets can't be deleted. Delete their datasets first.",
        }
      ),
    },
    dataSets: {
      manage: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.manageDataSets', {
          defaultMessage: 'Manage {count, plural, one {# dataset} other {# datasets}}',
          values: { count },
        }),
      open: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.openDataSets', {
          defaultMessage: 'Open {count, plural, one {dataset} other {datasets}}',
          values: { count },
        }),
      close: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.closeDataSets', {
          defaultMessage: 'Close {count, plural, one {dataset} other {datasets}}',
          values: { count },
        }),
      delete: (count: number) =>
        i18n.translate('xpack.dataFederation.bulkActions.deleteDataSets', {
          defaultMessage: 'Delete {count, plural, one {dataset} other {datasets}}',
          values: { count },
        }),
    },
  },

  filters: {
    allDataSources: i18n.translate('xpack.dataFederation.filters.allDataSources', {
      defaultMessage: 'Data sources',
    }),
    state: i18n.translate('xpack.dataFederation.filters.state', {
      defaultMessage: 'State',
    }),
  },

  confirmDeleteDataSource: {
    title: i18n.translate('xpack.dataFederation.confirmDeleteDataSource.title', {
      defaultMessage: 'Delete data source',
    }),
    prompt: i18n.translate('xpack.dataFederation.confirmDeleteDataSource.prompt', {
      defaultMessage: 'Are you sure you want to delete this data source?',
    }),
    warning: i18n.translate('xpack.dataFederation.confirmDeleteDataSource.warning', {
      defaultMessage: 'This action cannot be undone.',
    }),
    cancelButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSource.cancelButton', {
      defaultMessage: 'Cancel',
    }),
    confirmButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSource.confirmButton', {
      defaultMessage: 'Delete',
    }),
    errorTitle: i18n.translate('xpack.dataFederation.confirmDeleteDataSource.errorTitle', {
      defaultMessage: 'Delete failed',
    }),
  },

  confirmDeleteDataSources: {
    title: i18n.translate('xpack.dataFederation.confirmDeleteDataSources.title', {
      defaultMessage: 'Delete data sources',
    }),
    prompt: (count: number) =>
      i18n.translate('xpack.dataFederation.confirmDeleteDataSources.prompt', {
        defaultMessage: 'Are you sure you want to delete {count} data sources?',
        values: { count },
      }),
    countLabel: (count: number) =>
      i18n.translate('xpack.dataFederation.confirmDeleteDataSources.countLabel', {
        defaultMessage: '{count} data sources selected',
        values: { count },
      }),
    warning: i18n.translate('xpack.dataFederation.confirmDeleteDataSources.warning', {
      defaultMessage: 'This action cannot be undone.',
    }),
    cancelButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSources.cancelButton', {
      defaultMessage: 'Cancel',
    }),
    confirmButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSources.confirmButton', {
      defaultMessage: 'Delete',
    }),
    errorTitle: i18n.translate('xpack.dataFederation.confirmDeleteDataSources.errorTitle', {
      defaultMessage: 'Delete failed',
    }),
    hasRelatedDataSetsError: i18n.translate(
      'xpack.dataFederation.confirmDeleteDataSources.hasRelatedDataSetsError',
      {
        defaultMessage:
          'Unable to delete one or more data sources because datasets read from them. Delete those datasets first.',
      }
    ),
  },

  confirmDeleteDataSet: {
    title: i18n.translate('xpack.dataFederation.confirmDeleteDataSet.title', {
      defaultMessage: 'Delete dataset',
    }),
    prompt: i18n.translate('xpack.dataFederation.confirmDeleteDataSet.prompt', {
      defaultMessage: 'Are you sure you want to delete this dataset?',
    }),
    warning: i18n.translate('xpack.dataFederation.confirmDeleteDataSet.warning', {
      defaultMessage: 'This action cannot be undone.',
    }),
    cancelButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSet.cancelButton', {
      defaultMessage: 'Cancel',
    }),
    confirmButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSet.confirmButton', {
      defaultMessage: 'Delete',
    }),
    errorTitle: i18n.translate('xpack.dataFederation.confirmDeleteDataSet.errorTitle', {
      defaultMessage: 'Delete failed',
    }),
  },

  confirmDeleteDataSets: {
    title: i18n.translate('xpack.dataFederation.confirmDeleteDataSets.title', {
      defaultMessage: 'Delete datasets',
    }),
    prompt: (count: number) =>
      i18n.translate('xpack.dataFederation.confirmDeleteDataSets.prompt', {
        defaultMessage: 'Are you sure you want to delete {count} datasets?',
        values: { count },
      }),
    warning: i18n.translate('xpack.dataFederation.confirmDeleteDataSets.warning', {
      defaultMessage: 'This action cannot be undone.',
    }),
    cancelButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSets.cancelButton', {
      defaultMessage: 'Cancel',
    }),
    confirmButton: i18n.translate('xpack.dataFederation.confirmDeleteDataSets.confirmButton', {
      defaultMessage: 'Delete',
    }),
    errorTitle: i18n.translate('xpack.dataFederation.confirmDeleteDataSets.errorTitle', {
      defaultMessage: 'Delete failed',
    }),
  },

  refreshDataSetsErrorTitle: i18n.translate('xpack.dataFederation.refreshDataSets.errorTitle', {
    defaultMessage: 'Could not refresh the datasets list',
  }),

  refreshDataSourcesErrorTitle: i18n.translate(
    'xpack.dataFederation.refreshDataSources.errorTitle',
    {
      defaultMessage: 'Could not refresh the data sources list',
    }
  ),
} as const;
