# @kbn/app-header

React APIs for Kibana route headers.

See [`docs-dev/chrome/app-header.md`](../../../../../docs-dev/chrome/app-header.md) for the full
usage guide, props reference, layout rules, testing, and migration guidance (published to Elastic
Internal Docs).

## Package boundaries

Presentation (shell, title, tabs, badges, menu rendering, stories) lives in private
`@kbn/ui-app-header`. This package is the stable plugin facade: it keeps registration semantics,
Chrome-connected adapters, and the public `@kbn/app-header` imports.

Connected adapters and Chrome hooks live in `src/app_header/`. Do not import `@kbn/ui-app-header`
from plugins.

The public API (`AppHeaderConfig`, `AppHeaderProps`) is strictly declarative and data-only: do not
add `ReactNode`, `ReactElement`, JSX, or render-prop fields. Extend the API with structured data
fields instead.
