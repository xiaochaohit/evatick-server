# 0063 Use evatick for the management and research platforms

## Status

Accepted. Updates the display name in [ADR 0062](0062-adopt-eva-product-identity.md).

## Decision

Use lowercase `evatick` on the administration and research pages, in the
OpenAPI title and in product documentation. Both applications share a mark.
The administration header reads “evatick 管理中心”.

## Compatibility

Clients can continue using the same `evatickd` command, `@evatick/*` packages,
`eva.*` schemas, `urn:eva` problem types, environment variables and session
cookies. Existing clients and stored market data need no migration.
