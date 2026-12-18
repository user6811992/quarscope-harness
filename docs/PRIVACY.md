# Privacy policy

QuarScope Harness is a local-first application. This program will not transfer
any information to other networked systems unless specifically requested by the
user or the person installing or operating it.

## What stays on your machine

- Prompts, chat sessions, files, tool results, rollback snapshots and logs are
  stored locally (under the application data directory and your project folder).
- The model backend is whatever URL you configure (for example a local
  `llama-server`); requests go only to that backend.
- There is no telemetry, analytics, account system or crash reporting.

## When the application uses the network

- When you configure or use a model backend, requests go to that backend URL.
- When you explicitly use model search or download features, requests go to the
  model host you choose (for example Hugging Face).
- npm installs optional dependencies from the npm registry.

## Third-party components

Optional npm dependencies and user-installed MCP servers are third-party
components governed by their own privacy policies. QuarScope Harness does not
bundle a model or the weights.

## Contact

Questions or reports: email **contact@quarscope.com** (brand aliases:
`contact@quarscope.net`, `contact@quarscope.dev`) or open an issue at
https://github.com/user6811992/quarscope-harness/issues. For vulnerability
reports, see
[SECURITY.md](https://github.com/user6811992/quarscope-harness/blob/main/SECURITY.md)
or email the same address privately.
