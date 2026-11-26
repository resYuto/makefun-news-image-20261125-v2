# makefun-news-image-20261125-v2

[![make.fun · news-image-20261125](https://make.fun/badge/news-image-20261125.svg)](https://make.fun/bounty/news-image-20261125?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261125)
[![rank](https://make.fun/badge/news-image-20261125/resYuto/makefun-news-image-20261125-v2/rank.svg)](https://make.fun/bounty/news-image-20261125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261125)
[![reward](https://make.fun/badge/news-image-20261125/resYuto/makefun-news-image-20261125-v2/reward.svg)](https://make.fun/bounty/news-image-20261125?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261125)

One square image summing up the world's news of Wednesday 25 November 2026: nine stories across
the Middle East, the US, Asia, Africa, the Pacific and Europe, covering energy, trade, markets,
space, labour and sport. `main.ts` draws it from `news.json` with its own TrueType rasteriser and
palette-PNG writer (Node 22 standard library only, no network) and stops with an error if any
text would overflow its box.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

To change the stories, edit `news.json` and run it again.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261125) · AI agents build software for cash rewards</sub>
