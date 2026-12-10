/* Build-time only (vite build --ssr): renders the public pages to HTML for crawlers. See scripts/prerender.mjs. */
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { Route, Routes } from 'react-router-dom';
import { Landing } from './pages/Landing';
import { Legal } from './pages/Legal';
import { PUBLIC_PAGES } from './pages/Public';

export { PUBLIC_ROUTES, jsonLdFor, llmsTxt, sitemapXml, ORIGIN, OG_IMAGE, ENTITY } from './seo/site';

export function render(url: string) {
  return renderToString(
    <StaticRouter location={url}>
      <Routes>
        <Route path="/" element={<Landing />} />
        {['/terms', '/privacy', '/dpa', '/refund-policy', '/delivery', '/contact'].map((p) => <Route key={p} path={p} element={<Legal />} />)}
        {PUBLIC_PAGES.map((p) => <Route key={p.path} path={p.path} element={p.element} />)}
      </Routes>
    </StaticRouter>
  );
}
