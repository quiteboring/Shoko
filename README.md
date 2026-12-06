<p align="center"><img src="public/images/logo.png" alt="Shoko logo" width="120"></p>

<h1 align="center">Shoko</h1>

A local manga / manhwa / manhua index with a built-in reader. Search once and Shoko merges the same title across every supported source, shows the chapters each source has, and reads them without leaving the page.

## Run

Requires Node 24 or newer (the server runs TypeScript directly, there is no build step).

```sh
npm install
npm start
```

## API

| Route | Purpose |
| --- | --- |
| `GET /api/sources` | ids and names of registered sources |
| `GET /api/search?q=` | per-source search results, 2-100 characters |
| `GET /api/chapters?site=&url=` | chapter list for one series |
| `GET /api/pages?site=&url=` | image URLs for one chapter |
| `GET /img?url=` | image proxy for hosts that need a referer |

## License

See `LICENSE` for more information.
