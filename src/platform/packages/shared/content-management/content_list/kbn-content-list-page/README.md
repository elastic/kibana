# @kbn/content-list-page

Kibana's page shell for a Content List. See [Page layouts](../../../../../../../docs-dev/content-list/layouts.md) for header guidelines, section labels, and tabbed listings.

The package wraps `KibanaPageTemplate`. The root shares heading and test subject IDs with its compound components. An explicit section `aria-label` takes precedence over its generated `aria-labelledby`. `ActiveTab` resolves the selected tab's content while the app owns routing and navigation.
