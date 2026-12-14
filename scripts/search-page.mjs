export const siteOrigin = 'https://metriq.info';

export function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Keep navigation inside the deployment, including GitHub Pages PR previews.
// Only the canonical and social URLs refer to the production domain.
export function renderSearchPage({ pagePath, title, description, body, structuredData }) {
  const root = '../'.repeat(pagePath.split('/').filter(Boolean).length);
  const canonical = escapeHtml(siteOrigin + pagePath);
  const image = siteOrigin + '/public/metriq_logo_horizontal.png';
  const pageTitle = escapeHtml(title);
  const summary = escapeHtml(description);
  const schema = structuredData
    ? `<script type="application/ld+json">${JSON.stringify(structuredData).replaceAll('<', '\\u003c')}</script>`
    : '';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${pageTitle}</title>
    <meta name="description" content="${summary}" />
    <link rel="canonical" href="${canonical}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Metriq" />
    <meta property="og:title" content="${pageTitle}" />
    <meta property="og:description" content="${summary}" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:alt" content="Metriq logo" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="${root}public/favicon.ico" sizes="any" />
    <link rel="stylesheet" href="${root}styles.css" />
    ${schema}
  </head>
  <body>
    <div class="container">
      <nav class="nav reading-nav" aria-label="Site navigation">
        <a class="brand" href="${root}" aria-label="Metriq home">
          <img class="brand__logo" src="${root}public/metriq_logo_horizontal_transparent.png" alt="Metriq" />
        </a>
        <div class="reading-links">
          <a href="${root}">Platform scores</a>
          <a href="${root}results/"${pagePath === '/results/' ? ' aria-current="page"' : ''}>Results</a>
        </div>
      </nav>
      <main id="main-content" class="reading-page">
        ${body}
      </main>
      <footer class="reading-footer">Metriq is maintained by <a href="https://unitary.foundation/">Unitary Foundation</a>.</footer>
    </div>
    <script async src="https://plausible.io/js/pa-NZDaKuu7bMzj-XsNC7Z4e.js"></script>
    <script>
      window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};
      plausible.init();
    </script>
  </body>
</html>
`;
}
