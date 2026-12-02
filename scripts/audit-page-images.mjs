/**
 * Inventories in-content images per route (excludes hero backgrounds).
 * Writes docs/image-audit-report.md for duplicate / sizing follow-ups.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const PAGES_DIR = join(SRC, 'pages');
const POSTS_DIR = join(SRC, 'content', 'posts');
const REPORT = join(ROOT, 'docs', 'image-audit-report.md');

const SMALL_SOURCE_PX = 480;
const COMPACT_MAX_H = 'max-h-[22rem]';

function legacyContentImageIssues() {
  const path = join(SRC, 'lib', 'content-image.ts');
  if (!existsSync(path)) return ['missing src/lib/content-image.ts'];
  const src = readFileSync(path, 'utf8');
  /** @type {string[]} */
  const issues = [];
  if (src.includes('100dvh')) issues.push('content-image.ts still uses 100dvh');
  if (!src.includes(COMPACT_MAX_H)) issues.push('content-image.ts missing compact max-h-[22rem]');
  if (/photoInSplit[\s\S]*object-cover/.test(src)) {
    issues.push('photoInSplit still uses object-cover (prefer object-contain)');
  }
  const splitDecl = src.match(/export const photoInSplit\s*=\s*['`]([^'`]+)['`]/);
  if (splitDecl) {
    const classes = splitDecl[1];
    if (/(?<![\w-])w-full\b/.test(classes)) {
      issues.push('photoInSplit still uses w-full on in-content photos');
    }
    if (!/\bw-auto\b/.test(classes)) {
      issues.push('photoInSplit should use w-auto for compact sizing');
    }
  }
  return issues;
}

/** @type {Map<string, { width?: number; height?: number }>} */
const dimensionCache = new Map();

async function imageDimensions(absPath) {
  const key = absPath.toLowerCase();
  if (dimensionCache.has(key)) return dimensionCache.get(key);
  if (!existsSync(absPath)) {
    dimensionCache.set(key, {});
    return {};
  }
  try {
    const meta = await sharp(absPath).metadata();
    const info = { width: meta.width, height: meta.height };
    dimensionCache.set(key, info);
    return info;
  } catch {
    dimensionCache.set(key, {});
    return {};
  }
}

function normalizeImagePath(p) {
  return normalize(p.replace(/\\/g, '/')).toLowerCase();
}

async function walk(dir, ext) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, ext)));
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

/** @param {string} filePath */
function routeFromPage(filePath) {
  const rel = relative(PAGES_DIR, filePath).replace(/\\/g, '/');
  if (rel === 'index.astro') return '/';
  const slug = rel
    .replace(/\/index\.astro$/, '/')
    .replace(/\.astro$/, '')
    .replace(/\[slug\]/, ':slug')
    .replace(/\[\.\.\.page\]/, ':page');
  return slug.startsWith('/') ? slug : `/${slug}`;
}

/**
 * @param {string} source
 * @param {string} fileDir
 * @returns {string | null}
 */
function resolveImportPath(source, fileDir) {
  if (!source.includes('images/')) return null;
  const cleaned = source.replace(/^\.\.\//g, '').replace(/^\.\//g, '');
  let abs = resolve(fileDir, source);
  if (existsSync(abs)) return normalizeImagePath(abs);
  abs = join(SRC, cleaned);
  if (existsSync(abs)) return normalizeImagePath(abs);
  for (const ext of ['', '.jpg', '.jpeg', '.png', '.webp', '.gif']) {
    const tryPath = abs + ext;
    if (existsSync(tryPath)) return normalizeImagePath(tryPath);
  }
  return null;
}

/**
 * @param {string} content
 * @param {string} filePath
 */
function auditAstroPage(content, filePath) {
  const fileDir = dirname(filePath);
  /** @type {Map<string, string>} */
  const imports = new Map();
  const importRe = /import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = importRe.exec(content)) !== null) {
    const abs = resolveImportPath(m[2], fileDir);
    if (abs) imports.set(m[1], abs);
  }

  /** @type {{ path: string; context: string; hasMaxH: boolean; wFull: boolean }[]} */
  const images = [];

  const featureSplitFile = join(SRC, 'components', 'blocks', 'FeatureSplit.astro');
  const featureSplitUsesShared =
    existsSync(featureSplitFile) && readFileSync(featureSplitFile, 'utf8').includes('photoInSplit');
  const pageUsesFeatureSplit = content.includes('FeatureSplit');
  const contentImageCompact =
    existsSync(join(SRC, 'lib', 'content-image.ts')) &&
    readFileSync(join(SRC, 'lib', 'content-image.ts'), 'utf8').includes(COMPACT_MAX_H);

  const imagePropRe = /image=\{(\w+)\}/g;
  while ((m = imagePropRe.exec(content)) !== null) {
    const p = imports.get(m[1]);
    if (p)
      images.push({
        path: p,
        context: `image={${m[1]}}`,
        hasMaxH: pageUsesFeatureSplit && featureSplitUsesShared && contentImageCompact,
        wFull: false,
      });
  }

  const servicesItemsRe = /<ServicesGrid[\s\S]*?items=\{(\[[\s\S]*?\])\}/g;
  while ((m = servicesItemsRe.exec(content)) !== null) {
    const block = m[1];
    const itemImageRe = /image:\s*(\w+)/g;
    let itemMatch;
    while ((itemMatch = itemImageRe.exec(block)) !== null) {
      const p = imports.get(itemMatch[1]);
      if (p && !images.some((i) => i.path === p && i.context.includes('ServicesGrid'))) {
        images.push({
          path: p,
          context: `ServicesGrid image: ${itemMatch[1]}`,
          hasMaxH: true,
          wFull: false,
        });
      }
    }
  }

  const imageSrcRe = /src=\{(\w+)\}/g;
  while ((m = imageSrcRe.exec(content)) !== null) {
    const p = imports.get(m[1]);
    if (!p) continue;
    const start = Math.max(0, m.index - 400);
    const end = Math.min(content.length, m.index + 400);
    const snippet = content.slice(start, end);
    const hasMaxH = /max-h-|max-h\[|photoInSplit|productOrUi/.test(snippet);
    const wFull = /w-full/.test(snippet);
    const isHeroBg =
      /backgroundImage=\{/.test(snippet) || (/-z-10/.test(snippet) && /object-cover/.test(snippet));
    if (isHeroBg) continue;
    images.push({ path: p, context: `Image src={${m[1]}}`, hasMaxH, wFull });
  }

  const imgRe = /<img[^>]+src=\{([^}]+)\}/g;
  while ((m = imgRe.exec(content)) !== null) {
    const snippet = m[0];
    const hasMaxH = /max-h-|max-h\[|photoInSplit|productOrUi/.test(snippet);
    const wFull = /w-full/.test(snippet);
    images.push({
      path: m[1].includes('photo') ? '(dynamic)' : m[1],
      context: '<img>',
      hasMaxH,
      wFull,
    });
  }

  if (pageUsesFeatureSplit && !featureSplitUsesShared) {
    images.push({
      path: '(feature-split-default)',
      context: 'FeatureSplit default Image missing shared max-height',
      hasMaxH: false,
      wFull: true,
    });
  }

  return images;
}

/**
 * @param {string} frontmatter
 * @param {string} body
 * @param {string} slug
 */
function auditBlogPost(frontmatter, body, slug) {
  /** @type {{ path: string; context: string; hasMaxH: boolean; wFull: boolean }[]} */
  const images = [];

  const heroMatch = frontmatter.match(/heroImage:\s*["']([^"']+)["']/);
  const blogTemplateHasCap = readFileSync(join(PAGES_DIR, 'blog', '[slug].astro'), 'utf8').includes(
    'photoInSplit',
  );
  if (heroMatch) {
    const abs = resolveImportPath(heroMatch[1], POSTS_DIR);
    if (abs) {
      images.push({
        path: abs,
        context: 'blog template lead + heroImage',
        hasMaxH: blogTemplateHasCap,
        wFull: true,
      });
    }
  } else {
    images.push({
      path: '(category-default-via-imageFor)',
      context: 'blog template lead (default category image)',
      hasMaxH: blogTemplateHasCap,
      wFull: true,
    });
  }

  const inlineRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  let inlineMatch;
  while ((inlineMatch = inlineRe.exec(body)) !== null) {
    const abs = resolveImportPath(inlineMatch[1], POSTS_DIR);
    if (abs) {
      images.push({ path: abs, context: 'MDX inline', hasMaxH: true, wFull: false });
    }
  }

  void slug;
  return images;
}

function duplicatesFor(images) {
  const byPath = new Map();
  for (const img of images) {
    if (img.path.startsWith('(')) continue;
    const list = byPath.get(img.path) ?? [];
    list.push(img.context);
    byPath.set(img.path, list);
  }
  /** @type {{ path: string; contexts: string[] }[]} */
  const dups = [];
  for (const [path, contexts] of byPath) {
    if (contexts.length > 1) dups.push({ path, contexts });
  }
  return dups;
}

async function main() {
  const pageFiles = await walk(PAGES_DIR, '.astro');
  const staticPages = pageFiles.filter(
    (f) =>
      !f.includes('[slug]') &&
      !f.includes('[...page]') &&
      f !== join(PAGES_DIR, 'blog', '[slug].astro'),
  );

  /** @type {Map<string, typeof images>} */
  const routes = new Map();

  for (const file of staticPages) {
    const content = await readFile(file, 'utf8');
    if (!content.match(/images\/|Image |<img|FeatureSplit|ServicesGrid/)) continue;
    const route = routeFromPage(file);
    routes.set(route, auditAstroPage(content, file));
  }

  routes.set(
    '/blog/:slug',
    auditAstroPage(
      await readFile(join(PAGES_DIR, 'blog', '[slug].astro'), 'utf8'),
      join(PAGES_DIR, 'blog', '[slug].astro'),
    ),
  );

  const postFiles = await walk(POSTS_DIR, '.mdx');
  /** @type {{ slug: string; images: ReturnType<typeof auditBlogPost>; duplicates: ReturnType<typeof duplicatesFor> }[]} */
  const blogIssues = [];

  for (const file of postFiles) {
    const raw = await readFile(file, 'utf8');
    const fmEnd = raw.indexOf('---', 3);
    const frontmatter = raw.slice(0, fmEnd + 3);
    const body = raw.slice(fmEnd + 3);
    const slug = relative(POSTS_DIR, file)
      .replace(/\.mdx$/, '')
      .replace(/\\/g, '/');
    const images = auditBlogPost(frontmatter, body, slug);
    const duplicates = duplicatesFor(images);
    if (duplicates.length > 0 || images.some((i) => !i.hasMaxH && i.wFull)) {
      blogIssues.push({ slug, images, duplicates });
    }
  }

  const tallRisk = [];
  const smallSource = [];

  for (const [route, images] of routes) {
    const dups = duplicatesFor(images);
    if (dups.length) {
      tallRisk.push({ route, kind: 'duplicateSrc', detail: dups });
    }
    for (const img of images) {
      if (!img.hasMaxH && img.wFull && !img.path.startsWith('(')) {
        tallRisk.push({ route, kind: 'tallRisk', detail: img.context });
      }
      if (img.path.startsWith('(') || img.path === '(dynamic)') continue;
      if (img.path.includes(`${normalize('/insurance/')}`)) continue;
      const dim = await imageDimensions(img.path);
      if (dim.width && dim.width < SMALL_SOURCE_PX && img.wFull && !img.hasMaxH) {
        smallSource.push({
          route,
          path: relative(ROOT, img.path),
          width: dim.width,
          context: img.context,
        });
      }
    }
  }

  for (const post of blogIssues) {
    if (post.duplicates.length) {
      tallRisk.push({
        route: `/blog/${post.slug}/`,
        kind: 'duplicateSrc',
        detail: post.duplicates,
      });
    }
    for (const img of post.images) {
      if (img.path.startsWith('(')) continue;
      const dim = await imageDimensions(img.path);
      if (dim.width && dim.width < SMALL_SOURCE_PX) {
        smallSource.push({
          route: `/blog/${post.slug}/`,
          path: relative(ROOT, img.path),
          width: dim.width,
          context: img.context,
        });
      }
    }
  }

  const lines = [
    '# Image audit report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Summary',
    '',
    `- Routes scanned (static pages with images): ${routes.size}`,
    `- Blog posts with findings: ${blogIssues.length}`,
    `- Duplicate src findings: ${tallRisk.filter((t) => t.kind === 'duplicateSrc').length}`,
    `- Tall-risk (missing max-height on full-width in-content): ${tallRisk.filter((t) => t.kind === 'tallRisk').length}`,
    `- Small source (&lt;${SMALL_SOURCE_PX}px) displayed full-width: ${smallSource.length}`,
    '',
    '## Duplicate src (same file twice on one page)',
    '',
  ];

  const dupEntries = tallRisk.filter((t) => t.kind === 'duplicateSrc');
  if (dupEntries.length === 0) {
    lines.push('None.');
  } else {
    for (const entry of dupEntries) {
      lines.push(`### ${entry.route}`);
      lines.push('');
      lines.push('```json');
      lines.push(JSON.stringify(entry.detail, null, 2));
      lines.push('```');
      lines.push('');
    }
  }

  lines.push('## Tall risk (in-content, full width, no max-h cap)');
  lines.push('');
  const tall = tallRisk.filter((t) => t.kind === 'tallRisk');
  if (tall.length === 0) {
    lines.push('None (after shared class rollout).');
  } else {
    for (const entry of tall) {
      lines.push(`- **${entry.route}**: ${entry.detail}`);
    }
    lines.push('');
  }

  lines.push('## Small source images (may blur if upscaled)');
  lines.push('');
  if (smallSource.length === 0) {
    lines.push('None flagged.');
  } else {
    for (const s of smallSource.slice(0, 80)) {
      lines.push(`- **${s.route}** — \`${s.path}\` (${s.width}px) — ${s.context}`);
    }
    if (smallSource.length > 80) {
      lines.push(`- … and ${smallSource.length - 80} more`);
    }
  }
  lines.push('');

  const legacy = legacyContentImageIssues();
  lines.push('## Legacy in-content sizing (must be empty)');
  lines.push('');
  if (legacy.length === 0) {
    lines.push('None — compact 22rem tokens OK.');
  } else {
    for (const item of legacy) {
      lines.push(`- ${item}`);
    }
  }
  lines.push('');

  await writeFile(REPORT, lines.join('\n'), 'utf8');
  console.log(`Wrote ${relative(ROOT, REPORT)}`);
  console.log(
    `Duplicates: ${dupEntries.length}, tallRisk: ${tall.length}, smallSource: ${smallSource.length}, legacy: ${legacy.length}`,
  );
  if (legacy.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
