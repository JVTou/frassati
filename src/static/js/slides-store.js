/* Frassati Slides Client Store — Merges static seed decks with live API decks + image upload */
(function (global) {
  'use strict';

  const PASS_KEY = 'frassati_slides_editor_pw';

  function getSavedPassword() {
    try {
      return localStorage.getItem(PASS_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function setSavedPassword(pw) {
    try {
      if (pw) localStorage.setItem(PASS_KEY, pw);
      else localStorage.removeItem(PASS_KEY);
    } catch (_) {}
  }

  async function fetchSeedDecks(baseUrl) {
    const root = (baseUrl || '/').replace(/\/?$/, '/');
    const res = await fetch(root + 'slides-data/seed-decks.json', { cache: 'no-cache' });
    if (!res.ok) return [];
    return res.json();
  }

  async function fetchLiveOverrides() {
    try {
      const res = await fetch('/api/slides', { cache: 'no-store' });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.decks) ? data.decks : [];
    } catch (_) {
      return [];
    }
  }

  // Merge seed decks + live cloud/local API decks (by slug)
  async function loadAllDecks(baseUrl) {
    const [seed, live] = await Promise.all([fetchSeedDecks(baseUrl), fetchLiveOverrides()]);
    const bySlug = new Map();
    for (const d of seed) {
      if (d && d.slug) bySlug.set(d.slug, d);
    }
    for (const d of live) {
      if (!d || !d.slug) continue;
      if (d.deleted) {
        bySlug.delete(d.slug);
      } else {
        bySlug.set(d.slug, d);
      }
    }
    const merged = Array.from(bySlug.values());
    merged.sort((a, b) => {
      const da = a.date || '';
      const db = b.date || '';
      if (da !== db) return db.localeCompare(da);
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    return merged;
  }

  async function loadDeckBySlug(slug, baseUrl) {
    const decks = await loadAllDecks(baseUrl);
    return decks.find((d) => d.slug === slug) || null;
  }

  async function saveDeck(deck, password) {
    const res = await fetch('/api/slides', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slides-Password': password || '',
      },
      body: JSON.stringify({ action: 'save', deck }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(payload.error || 'Could not save slide deck');
      err.status = res.status;
      throw err;
    }
    if (password) setSavedPassword(password);
    return payload.deck;
  }

  async function deleteDeck(slug, password) {
    const res = await fetch('/api/slides', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slides-Password': password || '',
      },
      body: JSON.stringify({ action: 'delete', slug }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(payload.error || 'Could not delete slide deck');
      err.status = res.status;
      throw err;
    }
    if (password) setSavedPassword(password);
    return true;
  }

  // Resize/compress pasted or dropped images before uploading so huge screenshots upload instantly
  async function compressImageFile(file) {
    if (file.type === 'image/svg+xml' || file.type === 'image/gif') {
      const dataUrl = await readFileAsDataUrl(file);
      return { dataUrl, mimeType: file.type, ext: file.type === 'image/svg+xml' ? 'svg' : 'gif' };
    }

    const bitmapUrl = URL.createObjectURL(file);
    try {
      const img = await loadImage(bitmapUrl);
      const maxDim = 1600;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      // Keep PNG if small PNG (like logos with transparency), otherwise WebP/JPEG
      const usePng = file.type === 'image/png' && file.size < 350 * 1024;
      const outMime = usePng ? 'image/png' : 'image/webp';
      let dataUrl = canvas.toDataURL(outMime, 0.86);
      let finalMime = outMime;
      let ext = usePng ? 'png' : 'webp';
      if (!dataUrl.startsWith('data:image/webp') && !usePng) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        finalMime = 'image/jpeg';
        ext = 'jpg';
      }
      return { dataUrl, mimeType: finalMime, ext };
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to decode image'));
      img.src = src;
    });
  }

  async function uploadImage(file, password) {
    const compressed = await compressImageFile(file);
    const cleanBase = (file.name || 'flyer')
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'flyer';

    const res = await fetch('/api/slides', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slides-Password': password || '',
      },
      body: JSON.stringify({
        action: 'upload',
        name: cleanBase,
        ext: compressed.ext,
        mimeType: compressed.mimeType,
        dataUrl: compressed.dataUrl,
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(payload.error || 'Could not upload image');
      err.status = res.status;
      throw err;
    }
    if (password) setSavedPassword(password);
    return payload.url;
  }

  global.FrassatiSlidesStore = {
    getSavedPassword,
    setSavedPassword,
    loadAllDecks,
    loadDeckBySlug,
    saveDeck,
    deleteDeck,
    uploadImage,
  };
})(window);
