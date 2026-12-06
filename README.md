<p align="center"><img src="public/images/logo.png" alt="Shoko logo" width="120"></p>

<h1 align="center">Shoko</h1>

A local manga / manhwa / manhua index with a built-in reader. Search once and Shoko merges the same title across every supported source, shows the chapters each source has, and reads them without leaving the page.

## Run

Requires Node 24 or newer (the server runs TypeScript directly, there is no build step).

```sh
npm install
npm start
```

`npm start` and `npm run dev` load `.env` when it exists. Fill in `REDIS_URL` (an Upstash connection string) to enable the shared cache; everything else has a sensible default.

## Install as an app

Shoko ships a web app manifest and a service worker, so it can be installed like a native app. In Chrome or Edge use the install button in the address bar; on iPhone or iPad open it in Safari and pick Share → Add to Home Screen. The service worker needs HTTPS (or `localhost`), and the installed app opens without browser chrome.

## License

See `LICENSE` for more information.
