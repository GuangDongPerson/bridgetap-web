# BridgeTap Web

Website for the [BridgeTap mod](https://github.com/sgggnnn/bridgetap) for Minecraft 1.8.9. The 3D player opens `.btreplay` files and lets you compare two runs on the same timeline.

## Run locally

With Node.js 24:

```sh
npm ci
npm run dev
```

Open `/replay` to watch a local file. Run `npm run build` to build the site into `dist`.

## Deploy on Vercel

1. Import this repository into Vercel. Use the repository root as the **Root Directory**. Vercel picks up the Vite configuration from `vercel.json`.
2. Connect a **private Vercel Blob** store to the project. The publishing API uses `BLOB_READ_WRITE_TOKEN`.
3. The in-game Publish button currently uses [bridgetap.vercel.app](https://bridgetap.vercel.app). If you change the public URL, update the mod’s publishing endpoint too.

Published replays get a URL at `/replay/<id>`. Anyone with the link can watch the replay. The API accepts `.btreplay` archives up to 4 MiB.

## Internationalization

Interface copy lives in `locales/en.json` and `locales/zh-CN.json`. Static HTML elements use `data-i18n` or `data-i18n-attr`; JavaScript uses `t(key, variables)` from `i18n.js`.

On a first visit, the site checks `navigator.language` / `navigator.languages` and falls back to English. A manual language choice is stored in `localStorage` under `bridgetap.locale` and takes priority on later visits. Publishing API errors and replay preview pages also follow the request's `Accept-Language` header.

The homepage feature cards use the anchored drawer in `feature-drawer.js`. It opens from the nearest suitable edge of the triggering card, follows viewport changes, supports Escape/outside-click dismissal, and disables motion when `prefers-reduced-motion` is set.

BridgeTap code is licensed under [GPL-3.0-only](LICENSE). Textures from the 1.14 Default Textures for 1.8 pack and third-party libraries retain their respective rights and licenses.
