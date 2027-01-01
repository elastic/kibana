---
navigation_title: Content List
description: Build searchable content listings with the Kibana Content List components.
---

# Content List [content-list]

Use `@kbn/content-list` to build a searchable list of saved objects or other content. The provider owns list state, and the toolbar, table, and footer render that state. Your app supplies the data and what each row action does. If you already have an EUI table, start with [Migrate from EUI tables](migrate-from-eui.md).

:::{storybook}
:id: kibana:content_management:content-list-layouts--minimal
:::

## Build a list

1. Choose a [provider](providers.md) and give it a stable list ID, entity labels, and a data source.
2. Place the toolbar, table, and footer inside `ContentList`. Start with the built-in components and customize them where your app needs different behavior.
3. For a route-level view, add a [Kibana page shell](layouts.md) around the list.

The following example uses an in-memory data source. It supports free-text search and pagination with the same `findItems` contract an API-backed list uses.

```tsx
import { i18n } from '@kbn/i18n';
import {
  ContentList,
  ContentListProvider,
  ContentListToolbar,
  ContentListTable,
  ContentListFooter,
  type FindItemsFn,
} from '@kbn/content-list';

const labels = {
  entity: i18n.translate('myApp.reports.item', { defaultMessage: 'report' }),
  entityPlural: i18n.translate('myApp.reports.items', { defaultMessage: 'reports' }),
};
const items = [
  { id: 'monthly', title: 'Monthly activity' },
  { id: 'service', title: 'Service health' },
];
const findItems: FindItemsFn = async ({ searchQuery, page }) => {
  const matches = items.filter(({ title }) =>
    title.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const start = page.index * page.size;
  return { items: matches.slice(start, start + page.size), total: matches.length };
};
const dataSource = { findItems };
const features = { sorting: false, selection: false } as const;

export const ReportsList = () => (
  <ContentListProvider
    id="my-app-reports"
    labels={labels}
    dataSource={dataSource}
    features={features}
  >
    <ContentList>
      <ContentListToolbar />
      <ContentListTable title={i18n.translate('myApp.reports.title', { defaultMessage: 'Reports' })} />
      <ContentListFooter />
    </ContentList>
  </ContentListProvider>
);
```

## Built-in behavior and app configuration

| Content List provides | Your app supplies |
| --- | --- |
| Query state, toolbar controls, sorting, and pagination | A [provider and data source](providers.md) that can apply the registered options. |
| [Column presets](table.md), loading skeletons, and [empty and no-results states](states.md) | Item titles, links, and any domain-specific cell rendering or copy. |
| Selection and confirmation for delete | [Action handlers and restrictions](actions.md) for the actions your app offers. |
| A shell for the list region | [App Header and page layout](layouts.md), routes, and access checks. |

## Run the examples locally

Run `pnpm storybook content_management` and open **Content List**.
