// Paging the tags in the held tag popup (board post 3841): more tags than fit
// are PAGED, as on the devices page (manageSessionPages.ts), never a scrolling
// area -- the standing rule for panels.
//
// The tags flow as wrapped rows. A page is the run of rows that fits the room,
// cut greedily from the first row, so adding a tag at the end can only extend
// the last page or start a new one: nothing already on a page moves to another.

export interface ItemBox {
  top: number
  bottom: number
  // A tag (counted in the label) or a note in the list (not counted).
  tag: boolean
}

export interface TagPagePlan {
  // Page of each item, by index.
  pageOf: number[]
  // How far the list is lifted to show `page` (the top of its first row).
  shift: number
  // The page shown, clamped to the pages there are.
  page: number
  pages: number
  hasPrev: boolean
  hasNext: boolean
  // "1-18 of 26"; empty when everything fits on one page.
  label: string
}

const EPS = 0.5

export function planTagPages(items: readonly ItemBox[], room: number, page: number): TagPagePlan {
  const pageOf: number[] = []
  const tops: number[] = []
  let top = 0
  for (let i = 0; i < items.length; i++) {
    const b = items[i]
    if (i === 0) {
      top = b.top
      tops.push(top)
    } else if (b.bottom - top > room + EPS && b.top > top + EPS) {
      // Does not fit under this page's first row, and is not on that row.
      top = b.top
      tops.push(top)
    }
    pageOf.push(tops.length - 1)
  }
  const pages = Math.max(1, tops.length)
  const p = Math.min(Math.max(0, Math.floor(page)), pages - 1)
  const shift = p === 0 || tops.length === 0 ? 0 : tops[p] - tops[0]
  const total = items.filter((b) => b.tag).length
  let label = ''
  if (pages > 1) {
    let before = 0
    let on = 0
    items.forEach((b, i) => {
      if (!b.tag) return
      if (pageOf[i] < p) before++
      else if (pageOf[i] === p) on++
    })
    label = on === 0 ? `${before} of ${total}` : on === 1 ? `${before + 1} of ${total}` : `${before + 1}-${before + on} of ${total}`
  }
  return { pageOf, shift, page: p, pages, hasPrev: p > 0, hasNext: p < pages - 1, label }
}
