# BSquare documentation

**New here?** The [developer quickstart](https://getbsquare.com/quickstart.html)
takes you from nothing to an agent acting on your own page in about ten minutes.

## Guides

- **[Page actions](page-actions.md):** let the agent run JavaScript on your page. How calls flow, designing good actions, errors and timeouts, the built-in page actions, the agent cursor, security.
- **[Interactive cards (A2UI)](a2ui.md):** render product cards, forms and charts in the chat from a backend tool.
- **[Deployment and troubleshooting](deployment.md):** running in production, models, auth, and fixes for common problems.

## Reference

- **[`bsquare-widget`](../packages/widget/README.md)** (npm): `mountAgent` options, page-action format, events, instance methods.
- **[`getbsquare`](../packages/host/README.md)** (PyPI): `host_action_proxy`, `mount_agent_app`, `page_tools`, the `a2ui` helpers.
- **[Chart spec](../packages/widget/CHART_SPEC.md):** the bar and line chart format.

## Examples

- **[`examples/store-demo`](../examples/store-demo):** an outdoor-gear store the agent drives, with product cards. [Live](https://store-demo.getbsquare.com/).
- **[`examples/page-actions`](../examples/page-actions):** an ordinary cabin-booking page the agent reads and fills in, with no handlers. [Live](https://page-actions-demo.getbsquare.com/).
- **[`examples/single-agent`](../examples/single-agent):** the smallest complete setup.
- **[`examples/multi-tenant`](../examples/multi-tenant):** one widget bundle, several agents, routed per tenant.
