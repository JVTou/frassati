import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

const DEFAULT_PASSWORD = 'versoalto';

function verifyPassword(provided) {
  const expected = process.env.FRASSATI_SLIDES_PASSWORD || process.env.SLIDES_PASSWORD || DEFAULT_PASSWORD;
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function sanitizeSlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

export default async (req) => {
  try {
    const url = new URL(req.url);

    // 1. Serve uploaded flyer/photo from Netlify Blobs
    const mediaKey = url.searchParams.get('media');
    if (req.method === 'GET' && mediaKey) {
      const mediaStore = getStore('frassati-slides-media');
      const entry = await mediaStore.getWithMetadata(mediaKey, { type: 'arrayBuffer' });
      if (!entry || !entry.data) {
        return new Response('Image not found', { status: 404 });
      }
      const mimeType = (entry.metadata && entry.metadata.mimeType) || 'image/webp';
      return new Response(entry.data, {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // 2. List all cloud-saved / edited decks
    if (req.method === 'GET') {
      const deckStore = getStore('frassati-slides-decks');
      const { blobs } = await deckStore.list({ prefix: 'deck:' });
      const decks = (
        await Promise.all(
          blobs.map((b) => deckStore.get(b.key, { type: 'json' }).catch(() => null))
        )
      ).filter(Boolean);
      return jsonResponse({ decks });
    }

    // 3. Protected mutations (save deck, delete deck, upload image)
    if (req.method === 'POST') {
      const pw = req.headers.get('x-slides-password') || '';
      if (!verifyPassword(pw)) {
        return jsonResponse({ error: 'Invalid editor password' }, 401);
      }

      const deckStore = getStore('frassati-slides-decks');
      const body = await req.json();
      const action = body && body.action;

      if (action === 'save') {
        const incoming = body.deck || {};
        const slug = sanitizeSlug(incoming.slug || incoming.date || incoming.title || `deck-${Date.now()}`);
        if (!slug) {
          return jsonResponse({ error: 'Invalid deck slug' }, 400);
        }
        const record = {
          slug,
          date: String(incoming.date || '').slice(0, 20),
          displayDate: String(incoming.displayDate || '').slice(0, 60),
          title: String(incoming.title || 'Meeting Notes').slice(0, 140),
          subtitle: String(incoming.subtitle || '').slice(0, 200),
          autoCover: incoming.autoCover !== false,
          markdown: String(incoming.markdown || ''),
          updatedAt: new Date().toISOString(),
        };
        await deckStore.setJSON(`deck:${slug}`, record);
        return jsonResponse({ ok: true, deck: record });
      }

      if (action === 'delete') {
        const slug = sanitizeSlug(body.slug);
        if (!slug) {
          return jsonResponse({ error: 'Missing slug' }, 400);
        }
        // Store tombstone so seed decks can also be hidden if deleted
        await deckStore.setJSON(`deck:${slug}`, {
          slug,
          deleted: true,
          updatedAt: new Date().toISOString(),
        });
        return jsonResponse({ ok: true });
      }

      if (action === 'upload') {
        const dataUrl = String(body.dataUrl || '');
        const match = dataUrl.match(/^data:([a-zA-Z0-9.+/-]+);base64,(.+)$/);
        if (!match) {
          return jsonResponse({ error: 'Invalid image data' }, 400);
        }
        const mimeType = match[1];
        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.byteLength > 8 * 1024 * 1024) {
          return jsonResponse({ error: 'Image exceeds 8MB limit' }, 413);
        }
        const ext = String(body.ext || 'webp').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'webp';
        const baseName = sanitizeSlug(body.name || 'flyer').slice(0, 40) || 'flyer';
        const key = `${Date.now()}-${baseName}.${ext}`;

        const mediaStore = getStore('frassati-slides-media');
        await mediaStore.set(key, buffer, { metadata: { mimeType } });
        return jsonResponse({
          ok: true,
          url: `/api/slides?media=${encodeURIComponent(key)}`,
        });
      }

      return jsonResponse({ error: 'Unsupported action' }, 400);
    }

    return jsonResponse({ error: 'Method not allowed' }, 405);
  } catch (err) {
    console.error('Slides function error:', err);
    return jsonResponse({ error: err.message || 'Internal server error' }, 500);
  }
};
