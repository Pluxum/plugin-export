# Data Export for Pluxum

Official [Pluxum](https://github.com/Pluxum/pluxum) module (`@pluxum/plugin-export`) enabling members and administrators to download forum content in open **JSON** or **Markdown** formats.

## Features

- **Personal export (`export.self`, default `member`):** download your profile and recent public posts as JSON (`pluxum.export.self.v1`) or Markdown.
- **Public site export (`export.site`, default `admin`):** download site metadata, guest-visible categories, public threads, and post bodies (excludes DMs and private categories).
- Temporary export files stored in `this.ctx.storage`, served strictly to the requesting user via `api.registerExtFile`, and cleaned up automatically after expiration.
- Dedicated `/export` page and command palette shortcut.

## Install

In Pluxum (Plugin API `^1.5.0`), open **Admin → Modules → Add module** and install `@pluxum/plugin-export`.

## Develop

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## License

AGPL-3.0-only
