(() => {
  const articleRoot = document.getElementById('journal-article');
  if (!articleRoot) return;
  if (articleRoot.dataset.serverRendered === 'true') return;
  const $ = id => document.getElementById(id);
  const labels = { guide: 'Destination guide', '48-hours': '48 hours in…', 'local-insider': 'Local insider notes' };
  function setMeta(selector, attribute, value) {
    let meta = document.querySelector(selector);
    if (!meta) { meta = document.createElement('meta'); meta.setAttribute(attribute, selector.includes('property=') ? selector.match(/property="([^"]+)/)?.[1] : selector.match(/name="([^"]+)/)?.[1]); document.head.append(meta); }
    meta.content = value;
  }
  function showArticle(item) {
    document.title = item.seoTitle || item.title;
    setMeta('meta[name="description"]', 'name', item.seoDescription || item.excerpt || item.title);
    setMeta('meta[property="og:title"]', 'property', document.title);
    setMeta('meta[property="og:description"]', 'property', item.seoDescription || item.excerpt || item.title);
    const canonical = new URL(`/journal/${encodeURIComponent(item.slug)}`, location.origin).href;
    setMeta('meta[property="og:url"]', 'property', canonical);
    const canonicalLink = document.querySelector('link[rel="canonical"]'); if (canonicalLink) canonicalLink.href = canonical;
    const blocks = String(item.bodyText || '').split(/\n\s*\n/).map(text => text.trim()).filter(Boolean);
    $('article-type').textContent = labels[item.type] || 'The Luxentia Journal';
    $('article-title').textContent = item.title || 'Journal article';
    $('article-excerpt').textContent = item.excerpt || '';
    $('article-meta').textContent = [item.destinationName, item.publishedAt ? new Date(item.publishedAt).toLocaleDateString() : ''].filter(Boolean).join(' · ');
    $('article-body').replaceChildren(...blocks.map(text => { const p = document.createElement('p'); p.textContent = text; return p; }));
    const schema = document.querySelector('script[data-schema="article"]');
    if (schema) schema.textContent = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: item.title,
      description: item.seoDescription || item.excerpt, datePublished: item.publishedAt, dateModified: item.updatedAt,
      mainEntityOfPage: canonical, publisher: { '@type': 'Organization', name: 'Luxentia' } });
  }
  async function load() {
    articleRoot.setAttribute('aria-busy', 'true');
    const slug = location.pathname.split('/').filter(Boolean).at(-1);
    try {
      const response = await fetch(`/api/journal/articles/${encodeURIComponent(slug)}`, { headers: { Accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.article) throw new Error(data.error || 'This Journal article is not available.');
      showArticle(data.article);
    } catch (error) {
      articleRoot.hidden = true;
      $('article-error').hidden = false;
      $('article-error').textContent = error.message || 'This Journal article is not available.';
    } finally { articleRoot.removeAttribute('aria-busy'); }
  }
  load();
})();
