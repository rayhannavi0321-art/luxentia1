const ARTICLE_TYPES = new Set(['guide', '48-hours', 'local-insider']);
const ARTICLE_STATUSES = new Set(['draft', 'published', 'archived']);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function slugify(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
}

function publicArticle(row) {
  return {
    slug: row.slug,
    type: row.article_type,
    title: row.title,
    excerpt: row.excerpt,
    bodyText: row.body_text,
    seoTitle: row.seo_title || row.title,
    seoDescription: row.seo_description || row.excerpt,
    destinationName: row.destination_name || '',
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
  };
}

function adminArticle(row) {
  return { ...publicArticle(row), id: row.id, status: row.status, isPlaceholder: row.is_placeholder === 1,
    createdAt: row.created_at };
}

export function createJournalApi({ json, text, readBody, sameOriginJsonRequest, reviewAuthorization }) {
  async function requireReviewer(request, env) {
    const authorization = await reviewAuthorization(request, env);
    return authorization.ok ? null : json({ error: authorization.error }, authorization.status);
  }

  async function saveArticle(request, env, id = '') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected Journal editor to change articles.' }, 403);
    const authError = await requireReviewer(request, env);
    if (authError) return authError;
    let data;
    try { data = await readBody(request, 16_000); } catch (error) { return json({ error: error.message }, 400); }
    const allowed = new Set(['slug', 'type', 'title', 'excerpt', 'bodyText', 'seoTitle', 'seoDescription', 'destinationName', 'status', 'isPlaceholder', 'confirmPublish']);
    if (Object.keys(data).some(key => !allowed.has(key))) return json({ error: 'This article contains an unsupported field.' }, 400);
    const current = id ? await env.DB.prepare('SELECT * FROM journal_articles WHERE id = ?').bind(id).first() : null;
    if (id && !current) return json({ error: 'Journal article not found.' }, 404);
    const title = text(data.title ?? current?.title, 160);
    const slug = slugify(text(data.slug ?? current?.slug ?? title, 100));
    const type = text(data.type ?? current?.article_type, 24);
    const excerpt = text(data.excerpt ?? current?.excerpt, 500);
    const bodyText = text(data.bodyText ?? current?.body_text, 10_000);
    const seoTitle = text(data.seoTitle ?? current?.seo_title ?? title, 160);
    const seoDescription = text(data.seoDescription ?? current?.seo_description ?? excerpt, 280);
    const destinationName = text(data.destinationName ?? current?.destination_name, 120);
    const status = text(data.status ?? current?.status ?? 'draft', 16);
    const isPlaceholder = data.isPlaceholder === undefined ? current?.is_placeholder === 1 : data.isPlaceholder === true;
    if (status === 'published' && data.confirmPublish !== true) {
      return json({ error: 'Publishing requires explicit reviewer confirmation.' }, 400);
    }
    if (!SLUG_RE.test(slug) || !ARTICLE_TYPES.has(type) || !ARTICLE_STATUSES.has(status) || title.length < 5) {
      return json({ error: 'Enter a readable title, URL-safe slug, supported article type, and valid publication status.' }, 400);
    }
    if (status === 'published' && (isPlaceholder || excerpt.length < 40 || bodyText.length < 100 || seoDescription.length < 40)) {
      return json({ error: 'A public article needs verified editorial copy, a useful excerpt, at least 100 body characters, and a search description; placeholders must remain drafts.' }, 400);
    }
    const now = new Date().toISOString();
    const publishedAt = status === 'published' ? (current?.published_at || now) : null;
    const articleId = id || crypto.randomUUID();
    try {
      if (id) {
        await env.DB.prepare(`UPDATE journal_articles SET slug = ?, article_type = ?, title = ?, excerpt = ?, body_text = ?,
          seo_title = ?, seo_description = ?, destination_name = ?, status = ?, is_placeholder = ?, published_at = ?, updated_at = ? WHERE id = ?`)
          .bind(slug, type, title, excerpt, bodyText, seoTitle, seoDescription, destinationName, status, isPlaceholder ? 1 : 0, publishedAt, now, articleId).run();
      } else {
        await env.DB.prepare(`INSERT INTO journal_articles (id, slug, article_type, title, excerpt, body_text, seo_title, seo_description,
          destination_name, status, is_placeholder, published_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(articleId, slug, type, title, excerpt, bodyText, seoTitle, seoDescription, destinationName, status,
            isPlaceholder ? 1 : 0, publishedAt, now, now).run();
      }
    } catch (error) {
      if (/unique|constraint/i.test(error?.message || '')) return json({ error: 'That Journal URL is already in use.' }, 409);
      throw error;
    }
    const row = await env.DB.prepare('SELECT * FROM journal_articles WHERE id = ?').bind(articleId).first();
    return json({ ok: true, article: adminArticle(row) }, id ? 200 : 201);
  }

  return async function handleJournalApi(request, env, url) {
    const route = url.pathname;
    if (route === '/api/journal/articles' && request.method === 'GET') {
      const { results } = await env.DB.prepare(`SELECT slug, article_type, title, excerpt, seo_title, seo_description, destination_name, published_at, updated_at
        FROM journal_articles WHERE status = 'published' AND is_placeholder = 0 AND published_at IS NOT NULL
        ORDER BY published_at DESC, title COLLATE NOCASE LIMIT 100`).all();
      return json({ articles: (results || []).map(row => ({ slug: row.slug, type: row.article_type, title: row.title,
        excerpt: row.excerpt, seoTitle: row.seo_title || row.title, seoDescription: row.seo_description || row.excerpt,
        destinationName: row.destination_name || '', publishedAt: row.published_at, updatedAt: row.updated_at })) });
    }
    const publicArticleMatch = route.match(/^\/api\/journal\/articles\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
    if (publicArticleMatch && request.method === 'GET') {
      const row = await env.DB.prepare(`SELECT * FROM journal_articles WHERE slug = ? AND status = 'published'
        AND is_placeholder = 0 AND published_at IS NOT NULL`).bind(publicArticleMatch[1]).first();
      return row ? json({ article: publicArticle(row) }) : json({ error: 'Journal article not found.' }, 404);
    }
    if (route.startsWith('/api/admin/journal/articles')) {
      const authError = await requireReviewer(request, env);
      if (authError) return authError;
      if (route === '/api/admin/journal/articles' && request.method === 'GET') {
        const status = text(url.searchParams.get('status') || 'all', 16);
        if (!['all', ...ARTICLE_STATUSES].includes(status)) return json({ error: 'Choose draft, published, archived, or all.' }, 400);
        const where = status === 'all' ? '' : 'WHERE status = ?';
        const query = env.DB.prepare(`SELECT * FROM journal_articles ${where} ORDER BY updated_at DESC LIMIT 300`);
        const result = status === 'all' ? await query.all() : await query.bind(status).all();
        return json({ articles: (result.results || []).map(adminArticle) });
      }
      if (route === '/api/admin/journal/articles' && request.method === 'POST') return saveArticle(request, env);
      const articleMatch = route.match(/^\/api\/admin\/journal\/articles\/([a-f0-9-]{36})$/i);
      if (articleMatch && request.method === 'PATCH') return saveArticle(request, env, articleMatch[1]);
      return json({ error: 'Not found.' }, 404);
    }
    return null;
  };
}
