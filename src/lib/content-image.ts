/** Shared Tailwind classes for in-content images (not hero backgrounds). */

export const photoInSplit =
  'w-full max-h-[100dvh] max-w-full rounded-lg object-cover';

export const photoInCard = 'max-h-[100dvh] max-w-full';

export const productOrUi =
  'mx-auto w-auto max-h-[min(28rem,100dvh)] max-w-full rounded-lg object-contain';

/** Cap Astro responsive widths for a known intrinsic width (avoids upscaling). */
export function widthsUpTo(intrinsicWidth: number, candidates: number[]): number[] {
  const cap = Math.max(1, Math.round(intrinsicWidth));
  const filtered = candidates.filter((w) => w <= cap);
  return filtered.length > 0 ? filtered : [cap];
}