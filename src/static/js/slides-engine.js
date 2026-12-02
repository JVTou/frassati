/* Frassati Smart Auto-Layout Slide Engine */
(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseMarkdown(md) {
    if (global.marked && typeof global.marked.parse === 'function') {
      return global.marked.parse(md, { gfm: true, breaks: true });
    }
    return '<p>' + escapeHtml(md).replace(/\n\n+/g, '</p><p>').replace(/\n/g, '<br>') + '</p>';
  }

  // Normalize Obsidian wiki-links, legacy HTML wrappers, and inline style hacks
  function normalizeInput(raw) {
    let text = String(raw || '').replace(/\r\n/g, '\n');
    // Strip YAML frontmatter if someone pastes an Obsidian note directly
    text = text.replace(/^---\n[\s\S]*?\n---\n?/, '');
    // Strip <style> hacks (auto-fit handles sizing automatically)
    text = text.replace(/<style>[\s\S]*?<\/style>\s*/gi, '');
    // Strip <split> / <div> layout wrappers
    text = text.replace(/<\/?(?:split|div)[^>]*>\s*/gi, '\n');
    // Convert Obsidian ![[file.png|300]] or ![[file.png]] to standard markdown
    text = text.replace(/!\[\[([^\]|]+)(?:\|\d+)?\]\]/g, function (_, name) {
      const clean = name.trim();
      if (clean.toLowerCase() === 'brandmark.png') {
        return '![Frassati](/img/brandmark.png)';
      }
      if (/^https?:\/\//i.test(clean) || clean.startsWith('/')) {
        return '![](' + clean + ')';
      }
      return '![' + clean + '](/img/slides/' + encodeURI(clean) + ')';
    });
    return text.trim();
  }

  // Paginate very long un-headed prose talks (e.g. homilies/essays) into digestible slides
  function paginateLongProse(chunk) {
    const paragraphs = chunk.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length <= 2 || chunk.length <= 850) {
      return [chunk];
    }

    const pages = [];
    let current = [];
    let currentLen = 0;

    for (const para of paragraphs) {
      const isStandaloneImg = /^!\[[^\]]*\]\([^)]+\)$/.test(para);
      if (isStandaloneImg) {
        // Pair image with current text if short, otherwise flush and start image+next-para slide
        if (currentLen > 420 && current.length > 0) {
          pages.push(current.join('\n\n'));
          current = [para];
          currentLen = 120;
        } else {
          current.push(para);
          currentLen += 120;
        }
        continue;
      }

      if (currentLen + para.length > 680 && current.length > 0) {
        pages.push(current.join('\n\n'));
        current = [para];
        currentLen = para.length;
      } else {
        current.push(para);
        currentLen += para.length;
      }
    }
    if (current.length > 0) {
      pages.push(current.join('\n\n'));
    }
    return pages;
  }

  // Smart split: explicit `---` dividers + automatic `#` / `##` / `###` top-heading splits
  function splitIntoRawSlides(rawMarkdown) {
    const normalized = normalizeInput(rawMarkdown);
    if (!normalized) return [];

    const explicitBlocks = normalized
      .split(/\n---\s*\n|^---\s*\n|\n---\s*$/)
      .map((b) => b.trim())
      .filter(Boolean);

    const rawSlides = [];

    for (const block of explicitBlocks) {
      const lines = block.split('\n');
      let currentLines = [];
      let seenContent = false;
      let inCodeFence = false;

      for (const line of lines) {
        if (/^```/.test(line.trim())) {
          inCodeFence = !inCodeFence;
        }
        // Main slide headings: #, ##, ### (leave ####/#####/###### inside the slide as sub-sections!)
        const isMainHeading = !inCodeFence && /^#{1,3}\s+\S/.test(line);
        if (isMainHeading && seenContent) {
          const candidate = currentLines.join('\n').trim();
          if (candidate) rawSlides.push(candidate);
          currentLines = [line];
          seenContent = true;
        } else {
          currentLines.push(line);
          if (line.trim()) seenContent = true;
        }
      }

      const tail = currentLines.join('\n').trim();
      if (tail) rawSlides.push(tail);
    }

    // Paginate any unusually long prose-only blocks
    const finalSlides = [];
    for (const s of rawSlides) {
      const hasBulletsOrTable = /^[-*+]\s+|^\d+\.\s+|^\|.+\|/m.test(s);
      if (!hasBulletsOrTable && s.length > 900) {
        finalSlides.push(...paginateLongProse(s));
      } else {
        finalSlides.push(s);
      }
    }

    return finalSlides;
  }

  function parseMarkdownImageToken(line) {
    // Matches ![alt](url "optional title") or ![alt](url)
    const m = line.trim().match(/^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]*)")?\)$/);
    if (!m) return null;
    return {
      alt: m[1] || m[3] || '',
      src: m[2],
      caption: m[3] || m[1] || '',
    };
  }

  function ordinalDay(dayNum) {
    const mod100 = dayNum % 100;
    if (mod100 >= 11 && mod100 <= 13) return dayNum + 'th';
    switch (dayNum % 10) {
      case 1:
        return dayNum + 'st';
      case 2:
        return dayNum + 'nd';
      case 3:
        return dayNum + 'rd';
      default:
        return dayNum + 'th';
    }
  }

  function formatDisplayDate(dateStr, fallbackLabel) {
    if (dateStr) {
      const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) {
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        if (!Number.isNaN(d.getTime())) {
          const month = d.toLocaleDateString('en-US', { month: 'long' });
          return month + ' ' + ordinalDay(d.getDate()) + ', ' + d.getFullYear();
        }
      }
    }
    return fallbackLabel || dateStr || '';
  }

  function formatCoverDate(dateStr, fallbackLabel) {
    if (dateStr) {
      const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) {
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        if (!Number.isNaN(d.getTime())) {
          const month = d.toLocaleDateString('en-US', { month: 'long' });
          return month + ' ' + ordinalDay(d.getDate());
        }
      }
    }
    if (fallbackLabel) {
      return String(fallbackLabel).replace(/,\s*\d{4}$/, '');
    }
    return '';
  }

  function buildCoverSlide(deck, baseUrl) {
    const root = baseUrl || '/';
    const logoSrc = root.replace(/\/?$/, '/') + 'img/brandmark.png';
    const dateText = formatCoverDate(deck.date, deck.displayDate);
    const subtitle = (deck.subtitle || '').trim();

    const html =
      '<div class="fs-slide fs-slide--cover" data-layout="cover">' +
        '<div class="fs-cover-inner">' +
          '<h1 class="fs-cover-brand">Frassati</h1>' +
          (dateText ? '<p class="fs-cover-date">' + escapeHtml(dateText) + '</p>' : '') +
          '<img class="fs-cover-logo" src="' + escapeHtml(logoSrc) + '" alt="Frassati" />' +
          (subtitle ? '<p class="fs-cover-subtitle">' + escapeHtml(subtitle) + '</p>' : '') +
        '</div>' +
      '</div>';

    return {
      layout: 'cover',
      layoutLabel: 'Cover',
      title: 'Frassati',
      html,
    };
  }

  function classifyAndRenderSlide(rawBlock, index, totalCount, baseUrl) {
    const root = (baseUrl || '/').replace(/\/?$/, '/');
    const lines = rawBlock.split('\n');

    // Extract leading main heading (#, ##, ###) if it's the first non-empty line
    let heading = '';
    let bodyStartIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      const hm = trimmed.match(/^#{1,3}\s+(.+)$/);
      if (hm) {
        heading = hm[1].trim();
        bodyStartIdx = i + 1;
      }
      break;
    }

    const restLines = lines.slice(bodyStartIdx);
    const images = [];
    const textLines = [];

    for (const line of restLines) {
      const img = parseMarkdownImageToken(line);
      if (img) {
        // Resolve root-relative /img/... against baseUrl
        let resolvedSrc = img.src;
        if (resolvedSrc.startsWith('/') && root !== '/') {
          resolvedSrc = root + resolvedSrc.slice(1);
        }
        images.push({ alt: img.alt, src: resolvedSrc, caption: img.caption });
      } else {
        textLines.push(line);
      }
    }

    const textMarkdown = textLines.join('\n').trim();
    const headerHtml = heading
      ? '<div class="fs-header"><h2 class="fs-title">' + parseInlineHeading(heading) + '</h2></div>'
      : '';

    let innerBodyHtml = '';
    let layout = 'standard';
    let layoutLabel = 'Agenda Slide';

    // CASE 1: Single Flyer / Image-Only Slide (or image + tiny 1-line caption)
    const plainTextLen = textMarkdown.replace(/[#*_`~>\-\[\]()]/g, '').trim().length;
    if (images.length === 1 && plainTextLen === 0) {
      layout = 'flyer';
      layoutLabel = 'Event Flyer';
      const img = images[0];
      const showCap =
        !heading &&
        img.caption &&
        !/^(pasted image|img_|screenshot|resized_image|april|nov|oct)/i.test(img.caption) &&
        img.caption.length < 90;
      innerBodyHtml =
        headerHtml +
        '<div class="fs-layout-flyer">' +
          '<img src="' + escapeHtml(img.src) + '" alt="' + escapeHtml(img.alt) + '" loading="lazy" />' +
          (showCap ? '<p class="fs-flyer-caption">' + escapeHtml(img.caption) + '</p>' : '') +
        '</div>';
    }
    // CASE 2: Multi-Image Gallery (2+ images, minimal/no body text <= 80 chars)
    else if (images.length >= 2 && plainTextLen <= 85) {
      layout = 'gallery';
      layoutLabel = 'Photo Split';
      const cols = Math.min(images.length, 3);
      innerBodyHtml =
        headerHtml +
        (textMarkdown ? '<div class="fs-prose" style="margin-bottom:14px">' + parseMarkdown(textMarkdown) + '</div>' : '') +
        '<div class="fs-layout-gallery" style="--gallery-cols:' + cols + '">' +
          images
            .map(
              (im) =>
                '<div class="fs-gallery-item"><img src="' +
                escapeHtml(im.src) +
                '" alt="' +
                escapeHtml(im.alt) +
                '" loading="lazy" /></div>'
            )
            .join('') +
        '</div>';
    }
    // CASE 3: Text/Bullets/Schedule + Image(s) -> Side-by-Side Split!
    else if (images.length >= 1 && plainTextLen > 0) {
      layout = 'split';
      layoutLabel = 'Text + Flyer';
      const multiClass = images.length > 1 ? ' has-multiple' : '';
      innerBodyHtml =
        headerHtml +
        '<div class="fs-layout-split">' +
          '<div class="fs-split-text fs-prose">' + parseMarkdown(textMarkdown) + '</div>' +
          '<div class="fs-split-media' + multiClass + '">' +
            images
              .slice(0, 2)
              .map(
                (im) =>
                  '<img src="' + escapeHtml(im.src) + '" alt="' + escapeHtml(im.alt) + '" loading="lazy" />'
              )
              .join('') +
          '</div>' +
        '</div>';
    }
    // CASE 4: Multi-Column Subheadings (2 or 3 #### / ##### groups inside a slide)
    else if (hasMultipleSubsections(textMarkdown)) {
      layout = 'columns';
      layoutLabel = '2-Column Cards';
      const parsedCols = splitSubsections(textMarkdown);
      const colsCount = Math.min(parsedCols.columns.length, 3);
      innerBodyHtml =
        headerHtml +
        '<div class="fs-layout-columns">' +
          (parsedCols.intro ? '<div class="fs-prose">' + parseMarkdown(parsedCols.intro) + '</div>' : '') +
          '<div class="fs-columns-grid" style="--cols-count:' + colsCount + '">' +
            parsedCols.columns
              .map((colMd) => '<div class="fs-col-card fs-prose">' + parseMarkdown(colMd) + '</div>')
              .join('') +
          '</div>' +
          (parsedCols.outro
            ? '<div class="fs-columns-footer">' + parseInlineHeading(parsedCols.outro) + '</div>'
            : '') +
        '</div>';
    }
    // CASE 5: Centered Short Statement / Closing Slide
    else if (isShortStatement(heading, textMarkdown)) {
      layout = 'statement';
      layoutLabel = 'Callout';
      const combined = (heading ? '## ' + heading + '\n\n' : '') + textMarkdown;
      innerBodyHtml =
        '<div class="fs-layout-statement">' +
          '<div class="fs-prose">' + parseMarkdown(combined) + '</div>' +
        '</div>';
    }
    // CASE 6: Standard Agenda / Schedule / Auto 2-Col Long Bullet List
    else {
      const twoColList = isLongCompactBulletList(textMarkdown);
      const hasTable = /^\|.+\|/m.test(textMarkdown);
      layout = twoColList ? 'two-col-list' : hasTable ? 'schedule' : 'standard';
      layoutLabel = twoColList ? '2-Col List' : hasTable ? 'Schedule' : 'Agenda';
      innerBodyHtml =
        headerHtml +
        '<div class="fs-prose' + (twoColList ? ' fs-two-col-list' : '') + '">' +
          parseMarkdown(textMarkdown) +
        '</div>';
    }

    const slideHtml =
      '<div class="fs-slide" data-layout="' + layout + '">' +
        '<div class="fs-slide-inner">' + innerBodyHtml + '</div>' +
      '</div>';

    return {
      layout,
      layoutLabel,
      title: heading || summarizeFirstLine(textMarkdown) || (images[0] && images[0].caption) || 'Slide ' + index,
      html: slideHtml,
    };
  }

  function parseInlineHeading(text) {
    if (global.marked && typeof global.marked.parseInline === 'function') {
      return global.marked.parseInline(text);
    }
    return escapeHtml(text);
  }

  function hasMultipleSubsections(md) {
    const matches = md.match(/^#{4,6}\s+.+$/gm);
    return Boolean(matches && matches.length >= 2 && matches.length <= 3);
  }

  function splitSubsections(md) {
    const lines = md.split('\n');
    const introLines = [];
    const columns = [];
    let currentCol = null;

    for (const line of lines) {
      if (/^#{4,6}\s+/.test(line.trim())) {
        if (currentCol) columns.push(currentCol);
        currentCol = [line];
      } else if (currentCol) {
        currentCol.push(line);
      } else {
        introLines.push(line);
      }
    }
    if (currentCol) columns.push(currentCol);

    // Check if the last column has a trailing standalone non-bullet paragraph (like "RSVP to Marie Kelly")
    let outro = '';
    if (columns.length >= 2) {
      const last = columns[columns.length - 1];
      while (last.length > 0 && !last[last.length - 1].trim()) last.pop();
      if (last.length >= 3) {
        const tailLine = last[last.length - 1].trim();
        const prevBlank = !last[last.length - 2].trim();
        if (prevBlank && tailLine && !/^[-*+\d#]/.test(tailLine) && tailLine.length < 70) {
          outro = tailLine;
          last.pop();
        }
      }
    }

    return {
      intro: introLines.join('\n').trim(),
      columns: columns.map((c) => c.join('\n').trim()),
      outro,
    };
  }

  function isShortStatement(heading, textMd) {
    if (/^[-*+]\s+|^\d+\.\s+|^\|.+\||^>/m.test(textMd)) return false;
    const nonEmpty = textMd.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!heading && nonEmpty.length <= 2 && textMd.length <= 75) return true;
    if (heading && nonEmpty.length <= 2 && textMd.length <= 45) return true;
    return false;
  }

  function isLongCompactBulletList(textMd) {
    const lines = textMd.split('\n').map((l) => l.trim()).filter(Boolean);
    const bulletLines = lines.filter((l) => /^[-*+]\s+/.test(l));
    if (bulletLines.length < 8) return false;
    // Don't 2-col if nested bullets or long descriptive sentences
    if (/^\s{2,}[-*+]\s+/m.test(textMd)) return false;
    const avgLen = bulletLines.reduce((sum, l) => sum + l.length, 0) / bulletLines.length;
    return avgLen <= 46;
  }

  function summarizeFirstLine(md) {
    const line = md
      .split('\n')
      .map((l) => l.replace(/^[-*+#>\s]+/, '').replace(/[*_`]/g, '').trim())
      .find(Boolean);
    if (!line) return '';
    return line.length > 48 ? line.slice(0, 45) + '…' : line;
  }

  // Build full array of slide descriptors for a deck
  function compileDeck(deck, options) {
    const opts = options || {};
    const baseUrl = opts.baseUrl || '/';
    const rawBlocks = splitIntoRawSlides(deck.markdown || '');
    const includeCover = deck.autoCover !== false;

    const slides = [];
    const totalCount = rawBlocks.length + (includeCover ? 1 : 0);

    if (includeCover) {
      slides.push(buildCoverSlide(deck, baseUrl));
    }

    rawBlocks.forEach((block, i) => {
      const slideNum = includeCover ? i + 2 : i + 1;
      slides.push(classifyAndRenderSlide(block, slideNum, totalCount, baseUrl));
    });

    if (slides.length === 0) {
      slides.push(buildCoverSlide(deck, baseUrl));
    }

    return slides;
  }

  // Extract topic tags & smart fallback title from markdown so cards never all say "Frassati"
  function summarizeDeck(deck) {
    const rawBlocks = splitIntoRawSlides(deck.markdown || '');
    const headings = [];
    for (const b of rawBlocks) {
      const m = b.match(/^#{1,3}\s+(.+)$/m);
      if (m) {
        const clean = m[1]
          .replace(/[*_`~]/g, '')
          .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
          .trim();
        if (clean && clean.toLowerCase() !== 'frassati') {
          headings.push(clean);
        }
      }
    }

    let autoTitle = deck.title && deck.title.trim();
    if (!autoTitle || autoTitle.toLowerCase() === 'frassati') {
      if (headings.length >= 2) {
        autoTitle = headings.slice(0, 2).join(' & ');
      } else if (headings.length === 1) {
        autoTitle = headings[0];
      } else {
        autoTitle = 'Meeting Notes';
      }
    }

    const slideCount = rawBlocks.length + (deck.autoCover !== false ? 1 : 0);
    return {
      title: autoTitle,
      topics: headings.slice(0, 3),
      slideCount: Math.max(1, slideCount),
      displayDate: formatDisplayDate(deck.date, deck.displayDate),
    };
  }

  // Measure a rendered 1280x720 .fs-slide element and shrink --slide-scale until zero overflow
  function fitSlideElement(slideEl) {
    if (!slideEl || slideEl.classList.contains('fs-slide--cover')) return;
    const inner = slideEl.querySelector('.fs-slide-inner');
    if (!inner) return;

    slideEl.style.setProperty('--slide-scale', '1');
    let scale = 1.0;
    // Available height inside 720px slide minus top/bottom padding & footer clearance
    const maxH = 596;

    while (scale > 0.54 && inner.scrollHeight > maxH) {
      scale = Math.round((scale - 0.05) * 100) / 100;
      slideEl.style.setProperty('--slide-scale', String(scale));
    }
  }

  // Scale a 1280x720 stage wrapper to fit inside its parent .fs-viewport
  function scaleViewport(viewportEl, paddingPx) {
    if (!viewportEl) return;
    const stage = viewportEl.querySelector('.fs-stage-wrap');
    if (!stage) return;
    const pad = typeof paddingPx === 'number' ? paddingPx : 0;
    const availW = Math.max(100, viewportEl.clientWidth - pad * 2);
    const availH = Math.max(60, viewportEl.clientHeight - pad * 2);
    const scale = Math.min(availW / 1280, availH / 720);
    stage.style.transform = 'scale(' + scale.toFixed(4) + ')';
  }

  global.FrassatiSlides = {
    compileDeck,
    summarizeDeck,
    fitSlideElement,
    scaleViewport,
    formatDisplayDate,
    escapeHtml,
  };
})(window);
