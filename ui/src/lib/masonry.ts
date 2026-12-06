import type { LayoutMode, Post } from "../types";

export const MASONRY_GAP = 10;
export const MASONRY_OVERSCAN = 900;

export interface PositionedCard {
  post: Post;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MasonryLayoutState {
  postsRef: Post[];
  columns: number;
  containerWidth: number;
  layoutMode: LayoutMode;
  colWidth: number;
  colHeights: number[];
  colBuckets: PositionedCard[][];
  items: PositionedCard[];
  totalHeight: number;
}

/**
 * Incremental shortest-column Masonry / Grid layout engine.
 * When `posts` grows via infinite scroll and geometry props are unchanged, appends ONLY the
 * new tail posts while keeping all prior `PositionedCard` object references intact (zero churn).
 */
export function computeIncrementalMasonryLayout(
  prev: MasonryLayoutState | null,
  posts: Post[],
  columns: number,
  containerWidth: number,
  layoutMode: LayoutMode
): MasonryLayoutState {
  const cols = Math.max(2, Math.min(8, columns));
  const colWidth = Math.floor((containerWidth - MASONRY_GAP * (cols - 1)) / cols);

  if (
    prev !== null &&
    prev.postsRef === posts &&
    prev.columns === cols &&
    prev.containerWidth === containerWidth &&
    prev.layoutMode === layoutMode
  ) {
    return prev;
  }

  let canAppend =
    prev !== null &&
    prev.columns === cols &&
    prev.containerWidth === containerWidth &&
    prev.layoutMode === layoutMode &&
    prev.items.length > 0 &&
    posts.length >= prev.items.length;

  if (canAppend && prev !== null) {
    for (let k = 0; k < prev.items.length; k++) {
      if (posts[k] !== prev.items[k].post) {
        canAppend = false;
        break;
      }
    }
  }

  if (canAppend && prev !== null && posts.length === prev.items.length) {
    return prev;
  }

  let colHeights: number[];
  let colBuckets: PositionedCard[][];
  let items: PositionedCard[];
  let startIdx: number;

  if (canAppend && prev !== null) {
    colHeights = prev.colHeights.slice();
    colBuckets = prev.colBuckets.map((b) => b.slice());
    items = prev.items.slice();
    startIdx = prev.items.length;
  } else {
    colHeights = new Array<number>(cols).fill(0);
    colBuckets = Array.from({ length: cols }, () => []);
    items = new Array<PositionedCard>(posts.length);
    startIdx = 0;
  }

  for (let i = startIdx; i < posts.length; i++) {
    const post = posts[i];
    let colIdx = 0;
    if (layoutMode === "grid") {
      colIdx = i % cols;
    } else {
      for (let c = 1; c < cols; c++) {
        if (colHeights[c] < colHeights[colIdx]) colIdx = c;
      }
    }

    const rawRatio = post.width > 0 && post.height > 0 ? post.height / post.width : 1.25;
    const clampedRatio = Math.max(0.55, Math.min(2.15, rawRatio));
    const cardHeight =
      layoutMode === "grid"
        ? Math.round(colWidth * 1.15)
        : Math.round(colWidth * clampedRatio);

    const left = colIdx * (colWidth + MASONRY_GAP);
    const top = colHeights[colIdx];
    const card: PositionedCard = { post, left, top, width: colWidth, height: cardHeight };
    if (canAppend) {
      items.push(card);
    } else {
      items[i] = card;
    }
    colBuckets[colIdx].push(card);
    colHeights[colIdx] = top + cardHeight + MASONRY_GAP;
  }

  let totalHeight = 0;
  for (let c = 0; c < colHeights.length; c++) {
    if (colHeights[c] > totalHeight) totalHeight = colHeights[c];
  }

  return {
    postsRef: posts,
    columns: cols,
    containerWidth,
    layoutMode,
    colWidth,
    colHeights,
    colBuckets,
    items,
    totalHeight,
  };
}

/**
 * Column-bucketed binary search for visible virtualized cards: O(C log(N/C) + K) instead of O(N).
 * Each column bucket is strictly sorted by `top` and non-overlapping, so `item.top + item.height`
 * is strictly increasing per column.
 */
export function findVisibleMasonryCards(
  layout: MasonryLayoutState,
  scrollTop: number,
  viewportHeight: number,
  overscan = MASONRY_OVERSCAN
): PositionedCard[] {
  const effectiveScroll = Math.min(scrollTop, Math.max(0, layout.totalHeight - viewportHeight));
  const minY = Math.max(0, effectiveScroll - overscan);
  const maxY = effectiveScroll + viewportHeight + overscan;
  const visible: PositionedCard[] = [];

  const buckets = layout.colBuckets;
  for (let c = 0; c < buckets.length; c++) {
    const col = buckets[c];
    const len = col.length;
    if (len === 0) continue;

    // Binary search for first card with `top + height >= minY`
    let lo = 0;
    let hi = len;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (col[mid].top + col[mid].height < minY) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    for (let i = lo; i < len; i++) {
      const item = col[i];
      if (item.top > maxY) break;
      visible.push(item);
    }
  }

  return visible;
}
