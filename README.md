# BridgeTap Web

Website for the [BridgeTap mod](https://github.com/sgggnnn/bridgetap) for Minecraft 1.8.9. The 3D player opens `.btreplay` files and lets you compare two runs on the same timeline.

## Run locally

With Node.js 24:

```sh
npm ci
npm run dev
```

Open `/replay` to watch a local file. Run `npm run build` to build the site into `dist`.

## Deploy on ESA Functions & Pages

The site and replay API run natively on Alibaba Cloud ESA Functions & Pages. The `api/`
directory is packaged as region functions; `publish.js` and `replay-store.js` store private replay
objects in Alibaba Cloud OSS.

1. Create a private OSS bucket in the mainland region you want to use for storage.
2. Create a RAM user with `oss:PutObject` and `oss:GetObject` access limited to the
   `<prefix>/*` object path of that bucket. Do not use the root account AccessKey.
3. Configure these ESA Functions & Pages environment variables as **secrets**:

   ```text
   ALIYUN_OSS_REGION=oss-cn-hangzhou
   ALIYUN_OSS_BUCKET=your-private-bucket
   ALIYUN_OSS_ACCESS_KEY_ID=...
   ALIYUN_OSS_ACCESS_KEY_SECRET=...
   ALIYUN_OSS_PREFIX=replays
   ```

   `ALIYUN_OSS_REGION` may also be supplied as `cn-hangzhou`; it is normalized to
   `oss-cn-hangzhou`. `ALIYUN_OSS_ENDPOINT` is optional and is useful when the region function
   should use a custom or internal OSS endpoint.

4. Import this repository into ESA Functions & Pages or deploy with `esa-cli`. The repository uses
   `npm ci` and `npm run build`; static output is `dist/`, and `/api/replay` is the file-based
   region function at `api/replay.js`.

The browser never talks to OSS directly. The region function uses signed server-side OSS REST
requests, so OSS CORS is not required.

Published replays get a URL at `/replay/<id>`. Anyone with the link can watch the replay. The API accepts `.btreplay` archives up to 4 MiB.

### Verify the API route

After deployment, `POST /api/replay` must reach the ESA region function rather than the static OSS
origin. Sending a small invalid file should return a JSON `INVALID_ARCHIVE` error, not static XML
or `405 MethodNotAllowed`:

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
