# Search and AI-answer readiness (dose.milarch.in)

## How it works
- `apps/web/src/seo/site.ts` holds every public fact once: titles, descriptions, entity details, FAQ, JSON-LD, sitemap and llms.txt.
  Prices come from `TIERS` in `pages/Landing.tsx`, so a price change there updates every page, the structured data and llms.txt.
- `npm run build` in apps/web now also prerenders the public pages (`vite build --ssr src/prerender.tsx`, then `scripts/prerender.mjs`)
  into `dist/.pages/*.html`, and writes `dist/sitemap.xml`, `dist/llms.txt` and `dist/llms-full.txt`.
- `apps/api/src/web.js` serves those files: public pages get their prerendered HTML (indexable), every other page gets the SPA
  shell with `X-Robots-Tag: noindex`, `/features/` redirects to `/features`, hashed assets are cached for a year, unknown files are 404.
- `public/robots.txt` opens the public pages to search engines and named AI crawlers and closes `/api/`, `/platform`, sign-in and setup.
- `public/boot.js` clears the prerendered marketing page for a signed-in visitor to `/` before it paints.

Public pages: `/`, `/features`, `/pricing`, `/faq`, `/pharma-field-force-software-india`, `/contact`, `/terms`, `/privacy`,
`/refund-policy`, `/delivery`. To add one: add a route to `PUBLIC_ROUTES` in `seo/site.ts`, a component in `pages/Public.tsx`
(`PUBLIC_PAGES`), and it is prerendered, put in the sitemap and listed in llms.txt automatically.

Rules for the copy: only what the product does today (check docs/SCOPE_GAP.md), no ratings, reviews, customer counts or made-up statistics.

## Tests
- `npm run build && npm run test:seo` in apps/web: titles, descriptions, canonicals, OG/Twitter tags, one h1, real text in `#root`,
  JSON-LD types and prices, FAQ markup matches the visible FAQ, internal links, robots/sitemap/llms agree.
- `node --test test/web.test.js` in apps/api (no database needed): headers, noindex, redirects, caching, 404s.

## Checking the live site after a deploy
- `curl -s https://dose.milarch.in/features | grep -o '<h1[^<]*'` shows real content without JavaScript.
- `curl -sI https://dose.milarch.in/day | grep -i x-robots` shows `noindex, nofollow`.
- https://search.google.com/test/rich-results and https://validator.schema.org with each public URL.
- Chrome DevTools > Lighthouse (mobile) on `/` and `/features`.
- Share-preview checks: https://www.opengraph.xyz or LinkedIn Post Inspector.
