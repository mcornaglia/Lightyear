# Product

## Platform

web (standalone)

## Users

Developers and QA engineers designing, executing, scheduling, and observing API requests locally.

## Product Purpose

**Lightyear** (**LY**) is a standalone, local-first API workbench. It organizes projects, collections, folders, and requests; executes HTTP and WebSocket calls; runs concurrent/ramp execution lists and scheduled jobs; and tracks latency and status observability in a local SQLite database.

## Capabilities and Constraints

- 100% standalone — runs directly on Node.js 20+ with no external gateway or cloud dependencies.
- Local-first storage in `data/app.db` (SQLite) and `data/tree.json` (workspace hierarchy).
- Built-in Microsoft Entra SSO (confidential client or PKCE public client), virtual user profiles, project variables & encrypted secrets, environments, and custom TLS/CA support.

## Brand Identity

- **Name:** Lightyear
- **Abbreviation:** LY
- **Logo:** Stylized Space Ranger winged-planet-rocket emblem (`public/brand/lightyear-logo.png`).
