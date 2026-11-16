(() => {
  const list = document.getElementById('journal-list');
  if (!list) return;
  if (list.dataset.serverRendered === 'true') return;
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  };
  const labels = { guide: 'Destination guide', '48-hours': '48 hours in…', 'local-insider': 'Local insider notes' };
  async function load() {
    list.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/journal/articles', { headers: { Accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Journal articles are unavailable right now.');
      const articles = Array.isArray(data.articles) ? data.articles : [];
      if (!articles.length) {
        const empty = node('p', 'journal-empty', 'The Journal is being prepared. No articles have been published yet. Drafts remain private until their details are checked.');
        list.replaceChildren(empty);
        return;
      }
      list.replaceChildren(...articles.map(article => {
        const card = node('article', 'journal-card');
        card.append(node('p', 'eyebrow', labels[article.type] || 'Journal'));
        const heading = node('h3');
        const link = node('a', '', article.title || 'Journal article');
        link.href = `/journal/${encodeURIComponent(article.slug)}`;
        heading.append(link);
        card.append(heading);
        if (article.destinationName) card.append(node('p', 'journal-meta', article.destinationName));
        card.append(node('p', '', article.excerpt || ''));
        if (article.publishedAt) card.append(node('p', 'journal-meta', new Date(article.publishedAt).toLocaleDateString()));
        return card;
      }));
    } catch (error) {
      list.replaceChildren(node('p', 'journal-empty', error.message || 'The Journal could not be loaded.'));
    } finally { list.removeAttribute('aria-busy'); }
  }
  load();
})();
