import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const CANONICAL_URL = 'https://xbvuno.github.io/receipt-camera/';
const OG_IMAGE_URL = 'https://xbvuno.github.io/receipt-camera/og-banner.png';
const PNG_SIGNATURE = '89504e470d0a1a0a';

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}

function readPngDimensions(absPath) {
  const buf = fs.readFileSync(absPath);
  return {
    size: buf.length,
    signature: buf.subarray(0, 8).toString('hex'),
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('SEO, PWA manifest, crawler files, and static assets', () => {
  describe('index.html', () => {
    const html = readText('index.html');
    const doc = parseHtml(html);

    it('declares core document metadata, canonical link, and PWA tags', () => {
      expect(doc.documentElement.getAttribute('lang')).toBe('en');
      expect(doc.querySelector('meta[charset]')?.getAttribute('charset')).toBe('UTF-8');
      expect(
        doc.querySelector('meta[name="viewport"]')?.getAttribute('content')
      ).toContain('viewport-fit=cover');

      expect(doc.title).toBe(
        'RECEIPT CAMERA — 1-Bit Monochrome Thermal Camera & Dithering PWA'
      );
      expect(
        doc.querySelector('meta[name="description"]')?.getAttribute('content')
      ).toContain('1-bit monochrome thermal receipt camera');
      expect(
        doc.querySelector('meta[name="keywords"]')?.getAttribute('content')
      ).toContain('floyd steinberg');
      expect(
        doc.querySelector('meta[name="author"]')?.getAttribute('content')
      ).toBe('Bruno Cerra (xbvuno)');
      expect(
        doc.querySelector('meta[name="robots"]')?.getAttribute('content')
      ).toBe('index, follow, max-image-preview:large');
      expect(
        doc.querySelector('meta[name="application-name"]')?.getAttribute('content')
      ).toBe('RECEIPT CAMERA');

      expect(
        doc.querySelector('link[rel="canonical"]')?.getAttribute('href')
      ).toBe(CANONICAL_URL);
      expect(
        doc.querySelector('link[rel="manifest"]')?.getAttribute('href')
      ).toBe('./manifest.json');
      expect(
        doc.querySelector('meta[name="theme-color"]')?.getAttribute('content')
      ).toBe('#000000');
      expect(
        doc
          .querySelector('meta[name="mobile-web-app-capable"]')
          ?.getAttribute('content')
      ).toBe('yes');
      expect(
        doc
          .querySelector('meta[name="apple-mobile-web-app-capable"]')
          ?.getAttribute('content')
      ).toBe('yes');
      expect(
        doc
          .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
          ?.getAttribute('content')
      ).toBe('black-translucent');
      expect(
        doc
          .querySelector('meta[name="apple-mobile-web-app-title"]')
          ?.getAttribute('content')
      ).toBe('RECEIPT CAMERA');
    });

    it('declares consistent Open Graph and Twitter/X card metadata', () => {
      const og = (prop) =>
        doc.querySelector(`meta[property="${prop}"]`)?.getAttribute('content');
      const tw = (name) =>
        doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content');

      expect(og('og:type')).toBe('website');
      expect(og('og:site_name')).toBe('RECEIPT CAMERA');
      expect(og('og:locale')).toBe('en_US');
      expect(og('og:url')).toBe(CANONICAL_URL);
      expect(og('og:title')).toBe(doc.title);
      expect(og('og:description')).toBe(
        doc.querySelector('meta[name="description"]')?.getAttribute('content')
      );
      expect(og('og:image')).toBe(OG_IMAGE_URL);
      expect(og('og:image:type')).toBe('image/png');
      expect(og('og:image:width')).toBe('1200');
      expect(og('og:image:height')).toBe('630');
      expect(og('og:image:alt')).toBeTruthy();

      expect(tw('twitter:card')).toBe('summary_large_image');
      expect(tw('twitter:site')).toBe('@xbvuno');
      expect(tw('twitter:creator')).toBe('@xbvuno');
      expect(tw('twitter:title')).toBe(doc.title);
      expect(tw('twitter:description')).toBe(og('og:description'));
      expect(tw('twitter:image')).toBe(OG_IMAGE_URL);
      expect(tw('twitter:image:alt')).toBeTruthy();
    });

    it('embeds valid Schema.org WebApplication JSON-LD linked to xbvuno.dev/#person', () => {
      const ldScript = doc.querySelector('script[type="application/ld+json"]');
      expect(ldScript).not.toBeNull();

      const app = JSON.parse(ldScript.textContent);
      expect(app['@context']).toBe('https://schema.org');
      expect(app['@type']).toBe('WebApplication');
      expect(app['@id']).toBe(`${CANONICAL_URL}#app`);
      expect(app.name).toBe('RECEIPT CAMERA');
      expect(app.url).toBe(CANONICAL_URL);
      expect(app.applicationCategory).toBe('PhotographyApplication');
      expect(app.isAccessibleForFree).toBe(true);
      expect(app.offers).toMatchObject({
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      });
      expect(app.image).toBe(OG_IMAGE_URL);
      expect(app.author).toEqual({
        '@type': 'Person',
        '@id': 'https://xbvuno.dev/#person',
        name: 'Bruno Cerra',
        url: 'https://xbvuno.dev/',
      });
      expect(app.creator).toEqual({ '@id': 'https://xbvuno.dev/#person' });
      expect(app.author.sameAs).toBeUndefined();
      expect(Array.isArray(app.featureList)).toBe(true);
      expect(app.featureList.length).toBeGreaterThanOrEqual(7);
    });

    it('includes #root mount point, noscript fallback, and module entrypoint', () => {
      expect(doc.getElementById('root')).not.toBeNull();
      const noscript = doc.querySelector('noscript');
      expect(noscript).not.toBeNull();
      expect(noscript.textContent).toContain('RECEIPT CAMERA');
      expect(
        doc.querySelector('script[type="module"]')?.getAttribute('src')
      ).toBe('/src/main.js');
    });
  });

  describe('public/manifest.json', () => {
    const manifest = JSON.parse(readText('public/manifest.json'));

    it('contains valid PWA install metadata matching index.html', () => {
      expect(manifest.id).toBe('./');
      expect(manifest.name).toBe('RECEIPT CAMERA');
      expect(manifest.short_name).toBe('RECEIPT CAMERA');
      expect(manifest.description).toBeTruthy();
      expect(manifest.lang).toBe('en');
      expect(manifest.dir).toBe('ltr');
      expect(manifest.theme_color).toBe('#000000');
      expect(manifest.background_color).toBe('#000000');
      expect(manifest.display).toBe('standalone');
      expect(manifest.start_url).toBe('./');
      expect(manifest.scope).toBe('./');
      expect(manifest.orientation).toBe('portrait');
      expect(manifest.categories).toEqual(
        expect.arrayContaining(['photo', 'graphics', 'utilities'])
      );
    });

    it('declares SVG, 192x192, and 512x512 icons that all exist in public/', () => {
      expect(Array.isArray(manifest.icons)).toBe(true);
      expect(manifest.icons).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            src: 'favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
          }),
          expect.objectContaining({
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          }),
          expect.objectContaining({
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          }),
        ])
      );

      for (const icon of manifest.icons) {
        const iconPath = path.join(PUBLIC_DIR, icon.src);
        expect(fs.existsSync(iconPath), `missing icon: ${icon.src}`).toBe(true);
        expect(fs.statSync(iconPath).size).toBeGreaterThan(0);
      }
    });
  });

  describe('public/robots.txt', () => {
    const robots = readText('public/robots.txt');

    it('allows crawling and points to the canonical sitemap.xml', () => {
      expect(robots).toMatch(/^User-agent:\s*\*/m);
      expect(robots).toMatch(/^Allow:\s*\//m);
      expect(robots).toContain(`Sitemap: ${CANONICAL_URL}sitemap.xml`);
    });
  });

  describe('public/sitemap.xml', () => {
    const xml = readText('public/sitemap.xml');

    it('contains well-formed urlset with canonical URL and OG banner image', () => {
      expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(xml).toContain('http://www.sitemaps.org/schemas/sitemap/0.9');
      expect(xml).toContain('http://www.google.com/schemas/sitemap-image/1.1');
      expect(xml).toContain(`<loc>${CANONICAL_URL}</loc>`);
      expect(xml).toContain(`<image:loc>${OG_IMAGE_URL}</image:loc>`);
      expect(xml).toMatch(/<changefreq>\w+<\/changefreq>/);
      expect(xml).toMatch(/<priority>1\.0<\/priority>/);
      expect(xml).toMatch(/<image:title>[^<]+<\/image:title>/);
      expect(xml).toMatch(/<image:caption>[^<]+<\/image:caption>/);
    });
  });

  describe('public/404.html', () => {
    const html404 = readText('public/404.html');
    const doc404 = parseHtml(html404);

    it('sets noindex, dark theme color, instant meta redirect, and fallback link to /receipt-camera/', () => {
      expect(doc404.title).toBe('404 — RECEIPT CAMERA');
      expect(
        doc404.querySelector('meta[name="robots"]')?.getAttribute('content')
      ).toBe('noindex');
      expect(
        doc404.querySelector('meta[name="theme-color"]')?.getAttribute('content')
      ).toBe('#000000');
      expect(
        doc404
          .querySelector('meta[http-equiv="refresh"]')
          ?.getAttribute('content')
      ).toBe('0; url=/receipt-camera/');
      expect(doc404.querySelector('a')?.getAttribute('href')).toBe(
        '/receipt-camera/'
      );
    });
  });

  describe('required static assets in public/', () => {
    it('verifies all linked icons, manifest, crawler files, and OG banner exist with valid headers and dimensions', () => {
      const requiredFiles = [
        'favicon.svg',
        'icon-192.png',
        'icon-512.png',
        'og-banner.png',
        'manifest.json',
        'robots.txt',
        'sitemap.xml',
        '404.html',
      ];

      for (const file of requiredFiles) {
        const fullPath = path.join(PUBLIC_DIR, file);
        expect(fs.existsSync(fullPath), `missing public/${file}`).toBe(true);
        expect(fs.statSync(fullPath).size).toBeGreaterThan(0);
      }

      // Every local ./ asset referenced by index.html <link> tags exists in public/
      const indexDoc = parseHtml(readText('index.html'));
      const localLinks = [...indexDoc.querySelectorAll('link[href^="./"]')].map(
        (el) => el.getAttribute('href').replace(/^\.\//, '')
      );
      expect(localLinks.length).toBeGreaterThanOrEqual(4);
      for (const rel of localLinks) {
        expect(
          fs.existsSync(path.join(PUBLIC_DIR, rel)),
          `index.html references missing public/${rel}`
        ).toBe(true);
      }

      // Verify favicon.svg is valid SVG markup
      const svg = readText('public/favicon.svg');
      expect(svg).toContain('<svg');
      expect(svg).toContain('</svg>');

      // Verify PNG signatures and exact declared pixel dimensions
      expect(readPngDimensions(path.join(PUBLIC_DIR, 'icon-192.png'))).toMatchObject({
        signature: PNG_SIGNATURE,
        width: 192,
        height: 192,
      });
      expect(readPngDimensions(path.join(PUBLIC_DIR, 'icon-512.png'))).toMatchObject({
        signature: PNG_SIGNATURE,
        width: 512,
        height: 512,
      });
      expect(readPngDimensions(path.join(PUBLIC_DIR, 'og-banner.png'))).toMatchObject({
        signature: PNG_SIGNATURE,
        width: 1200,
        height: 630,
      });
    });
  });
});
