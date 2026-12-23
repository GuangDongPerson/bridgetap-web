# BridgeTap Web

Website for the [BridgeTap mod](https://github.com/sgggnnn/bridgetap) for Minecraft 1.8.9. The 3D player opens `.btreplay` files and lets you compare two runs on the same timeline.

## Run locally

With Node.js 22:

```sh
npm ci
npm run dev
```

Open `/replay` to watch a local file. Run `npm run build` to build the site into `dist`.

## Deploy on ESA Functions & Pages

The site and replay API run natively on Alibaba Cloud ESA Functions & Pages. The `api/`
and `edge/api.js` files share the same native handlers. Replay bytes are stored in ESA EdgeKV,
namespace `bridgetap-replays`.

1. In ESA Console → KV 存储, create one namespace named `bridgetap-replays`.
2. No OSS bucket, RAM user, AccessKey, or secret is required.
3. `edge/api.js` is the single EdgeRoutine entry configured by `esa.jsonc`. It handles
   `/api/replay` and `/api/replay-preview` directly and never proxies to another service. The
   canonical `/replay` route is deliberately left out of `edgeFunctionFirst` so the configured
   `singlePageApplication` fallback serves the SPA and `main.js` can open the local replay studio.
   Do not add an exact `/replay` edge rule that redirects to `/`; only `/replay/*` belongs at the
   edge. Public `/replay/<uuid>` links redirect into the static homepage query route, while
   Discordbot requests go directly to the native preview handler.
4. Each replay is split into chunks no larger than 1.5 MiB (EdgeKV's per-value limit is 1.8 MiB).
   The small manifest is written last, so a reader cannot observe a partial upload.
5. A sharded upload-order queue tracks occupied bytes. Before a new upload would exceed 950 MiB,
   complete old replays (manifest, all chunks, and queue record) are deleted oldest-first, leaving
   headroom before EdgeKV's 1 GiB namespace limit.

Published replays get a URL at `/replay/<id>`. Anyone with the link can watch the replay. The API accepts `.btreplay` archives up to 4 MiB.

## Mainland China launcher updates

Vite copies `public/` into the deployed site unchanged. Xelun builds are hosted with the same
versioned path shape as their GitHub Release assets:

```text
public/xelun/releases/download/<tag>/<asset>
https://bridgetap.bond/xelun/releases/download/<tag>/<asset>
```

For example, Xelun 2.1.6 is available at:

```text
https://bridgetap.bond/xelun/releases/download/v2.1.6/Xelun-Launcher-2.1.6.exe
https://bridgetap.bond/xelun/releases/download/v2.1.6/Xelun-Launcher-2.1.6.exe.sha256
```

`public/xelun/latest.json` is the machine-readable update feed fetched concurrently with the GitHub
Release API. Its `sha256` and `assets[].digest` fields carry the expected digest directly, so a
launcher using the Mainland China source does not need an extra checksum download.

When publishing another launcher version, copy both the portable `.exe` and its `.sha256` sidecar
into `public/xelun/releases/download/<tag>/` and update `public/xelun/latest.json`. The updater maps
GitHub asset URLs to this tree when the `中国大陆线路` route is selected.

### Verify the API route

After deployment, `POST /api/replay` must reach `edge/api.js` rather than the static asset origin.
Sending a small invalid file should return a JSON `INVALID_ARCHIVE` error, not static XML or
`405 MethodNotAllowed`:

```sh
curl -i https://bridgetap.bond/api/replay
printf '\000\000\000\000' > invalid.btreplay
curl -i -X POST \
  -H "Content-Type: application/octet-stream" \
  -H "Accept-Language: zh-CN" \
  --data-binary @invalid.btreplay \
  https://bridgetap.bond/api/replay
```

The first request should be handled by the region function (normally `404` without an `id`), and
the second should be a `400` JSON response. A `200 text/html` response means the static SPA fallback
won, while `405 application/xml` with `x-oss-ec` means the request still reached the static OSS
origin.

## Internationalization

Interface copy lives in `locales/en.json` and `locales/zh-CN.json`. Static HTML elements use `data-i18n` or `data-i18n-attr`; JavaScript uses `t(key, variables)` from `i18n.js`.

On a first visit, the site checks `navigator.language` / `navigator.languages` and falls back to English. A manual language choice is stored in `localStorage` under `bridgetap.locale` and takes priority on later visits. Publishing API errors and replay preview pages also follow the request's `Accept-Language` header.

The homepage feature cards use the anchored drawer in `feature-drawer.js`. It opens from the nearest suitable edge of the triggering card, follows viewport changes, supports Escape/outside-click dismissal, and disables motion when `prefers-reduced-motion` is set.

BridgeTap code is licensed under [GPL-3.0-only](LICENSE). Textures from the 1.14 Default Textures for 1.8 pack and third-party libraries retain their respective rights and licenses.
