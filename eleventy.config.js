import fs from 'node:fs'
import path from 'node:path'
import htmlmin from 'html-minifier'
import markdownIt from 'markdown-it'
import { EleventyHtmlBasePlugin } from '@11ty/eleventy'

const isPages = process.env.ELEVENTY_ENV === 'pages'
const isProdDeployment = Boolean(
  process.env.ELEVENTY_RUN_MODE
  && process.env.ELEVENTY_RUN_MODE === 'build'
)
const outDir = isPages ? 'docs' : 'public'

export default async function(config) {
  config.addPlugin(EleventyHtmlBasePlugin)

  // shortcode to render markdown from string => {{ STRING | markdown | safe }}
  config.addFilter('markdown', function(value) {
    let markdown = markdownIt({
      html: true
    })
    return markdown.render(value)
  })

  // rebuild on CSS changes
  config.addWatchTarget('./src/_includes/css/')

  // Markdown
  config.setLibrary(
    'md',
    markdownIt({
      html: true,
      breaks: true,
      linkify: true,
      typographer: true
    })
  )

  //create collections
  config.addCollection('sections', async (collection) => {
    return collection.getFilteredByGlob('./src/sections/*.md')
  })

  // STATIC FILES
  config.addPassthroughCopy({ './src/static/': '/' })

  // Local dev server API middleware for /api/slides (matches Netlify Functions in production)
  config.setServerOptions({
    middleware: [
      function slidesDevMiddleware(req, res, next) {
        if (!req.url || !req.url.startsWith('/api/slides')) {
          return next()
        }

        const sendJson = (code, obj) => {
          res.statusCode = code
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(obj))
        }

        if (req.method === 'GET') {
          return sendJson(200, { decks: [] })
        }

        if (req.method !== 'POST') {
          return sendJson(405, { error: 'Method not allowed' })
        }

        const expectedPw = process.env.FRASSATI_SLIDES_PASSWORD || process.env.SLIDES_PASSWORD || 'versoalto'
        const providedPw = req.headers['x-slides-password'] || ''
        if (providedPw !== expectedPw) {
          return sendJson(401, { error: 'Invalid editor password' })
        }

        let rawBody = ''
        req.on('data', (chunk) => { rawBody += chunk })
        req.on('end', () => {
          try {
            const body = JSON.parse(rawBody || '{}')
            const seedPath = path.resolve('./src/static/slides-data/seed-decks.json')
            const outSeedPath = path.resolve(outDir, 'slides-data/seed-decks.json')
            const readSeed = () => (fs.existsSync(seedPath) ? JSON.parse(fs.readFileSync(seedPath, 'utf8')) : [])
            const writeSeed = (arr) => {
              const json = JSON.stringify(arr, null, 2)
              fs.mkdirSync(path.dirname(seedPath), { recursive: true })
              fs.writeFileSync(seedPath, json, 'utf8')
              if (fs.existsSync(path.resolve(outDir))) {
                fs.mkdirSync(path.dirname(outSeedPath), { recursive: true })
                fs.writeFileSync(outSeedPath, json, 'utf8')
              }
            }

            if (body.action === 'save') {
              const inc = body.deck || {}
              const slug = String(inc.slug || inc.date || `deck-${Date.now()}`)
                .toLowerCase()
                .replace(/[^a-z0-9-]+/g, '-')
                .replace(/^-|-$/g, '')
              const record = {
                slug,
                date: String(inc.date || ''),
                displayDate: String(inc.displayDate || ''),
                title: String(inc.title || 'Meeting Notes'),
                subtitle: String(inc.subtitle || ''),
                autoCover: inc.autoCover !== false,
                markdown: String(inc.markdown || ''),
                updatedAt: new Date().toISOString()
              }
              const decks = readSeed().filter((d) => d.slug !== slug)
              decks.unshift(record)
              decks.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
              writeSeed(decks)
              return sendJson(200, { ok: true, deck: record })
            }

            if (body.action === 'delete') {
              const decks = readSeed().filter((d) => d.slug !== body.slug)
              writeSeed(decks)
              return sendJson(200, { ok: true })
            }

            if (body.action === 'upload') {
              const m = String(body.dataUrl || '').match(/^data:([a-zA-Z0-9.+/-]+);base64,(.+)$/)
              if (!m) return sendJson(400, { error: 'Invalid image data' })
              const buf = Buffer.from(m[2], 'base64')
              const ext = String(body.ext || 'webp').replace(/[^a-z0-9]/gi, '') || 'webp'
              const cleanName = String(body.name || 'flyer').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40) || 'flyer'
              const filename = `${Date.now()}-${cleanName}.${ext}`
              const srcImgPath = path.resolve('./src/static/img/slides', filename)
              const outImgPath = path.resolve(outDir, 'img/slides', filename)
              fs.mkdirSync(path.dirname(srcImgPath), { recursive: true })
              fs.writeFileSync(srcImgPath, buf)
              if (fs.existsSync(path.resolve(outDir))) {
                fs.mkdirSync(path.dirname(outImgPath), { recursive: true })
                fs.writeFileSync(outImgPath, buf)
              }
              return sendJson(200, { ok: true, url: `/img/slides/${filename}` })
            }

            return sendJson(400, { error: 'Unsupported action' })
          } catch (err) {
            return sendJson(500, { error: err.message })
          }
        })
      }
    ]
  })

  // TRANSFORM -- Minify HTML Output
  if (isProdDeployment) {
    config.addTransform('htmlmin', function(content, outputPath) {
      if ( outputPath && outputPath.endsWith('.html') ) {
        let minified = htmlmin.minify(content, {
          useShortDoctype: true,
          removeComments: true,
          collapseWhitespace: true
        })
        return minified
      }
      return content
    })
  }

  return {
    dir: {
      input: 'src',
      output: outDir,
      data: './_data',
      includes: './_includes',
      layouts: './_layouts'
    },
    templateFormats: [
      'md',
      'njk',
      '11ty.js'
    ],
    htmlTemplateEngine: 'njk'
  }
}
