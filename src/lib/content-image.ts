/** Shared Tailwind classes for in-content images (not hero backgrounds). */
/** Prose.astro uses the same 22rem max height in CSS. */
export const CONTENT_IMAGE_MAX_HEIGHT = '22rem';

export const photoInSplit =
  'mx-auto block w-auto max-w-full max-h-[22rem] rounded-lg object-contain';

export const photoInCard = 'max-h-[22rem] max-w-full';

export const productOrUi =
  'mx-auto block w-auto max-h-[22rem] max-w-full rounded-lg object-contain';

/** Cap Astro responsive widths for a known intrinsic width (avoids upscaling). */
export function widthsUpTo(intrinsicWidth: number, candidates: number[]): number[] {
  const cap = Math.max(1, Math.round(intrinsicWidth));
  const filtered = candidates.filter((w) => w <= cap);
  return filtered.length > 0 ? filtered : [cap];
}

/** `sizes` for compact in-column photos (~28rem display width cap). */
export function sizesForContentColumn(bare: boolean): string {
  return bare
    ? '(max-width: 768px) 100vw, 28rem'
    : '(max-width: 768px) 100vw, min(50vw, 28rem)';
}

/** Blog article lead image in the 2/3 column. */
export function sizesForBlogLead(): string {
  return '(max-width: 1024px) 100vw, min(66vw, 28rem)';
}