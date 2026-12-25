// ---------------------------------------------------------------------------
// Manage session as three pages (board posts 3709-3711): what the pages are,
// which one the box opens on, and how a device list longer than its room is
// cut into pages. Pure, so the check suite proves it without a DOM
// (checks/manageSessionPages.check.ts); ManageSession.tsx and
// EncryptionOptions.tsx render what this decides.
// ---------------------------------------------------------------------------

export type ManagePage = 'session' | 'devices' | 'encryption'

// The tabs, in order. The labels are the ones drawn in board post 3709 (the
// tab strip lowercases them, as it does in Options).
export const MANAGE_PAGES: readonly { id: ManagePage; label: string }[] = [
  { id: 'session', label: 'This sign-in' },
  { id: 'devices', label: 'Devices and sessions' },
  { id: 'encryption', label: 'Encryption' },
]

// WHICH PAGE IT OPENS ON. Remembered: nothing across visits -- it opens on
// "this sign-in" every time (board post 3710). The one exception is a person
// who left part-way through something that needs another device or a
// written-down key -- verifying a device, making or using a recovery key, the
// reset -- and comes back: they return to the page that flow is on (memory
// never-let-the-user-lose-their-place). Held in this tab's memory only, and
// only while such a flow is open: EncryptionOptions sets it when one starts
// and clears it when it ends, and the box clears it on the next open, so it
// never outlives the reason for it. Deliberately not account data: it is
// about this browser's half-finished gesture, not a preference.
let resume: ManagePage | null = null

export function openingPage(): ManagePage {
  return resume ?? 'session'
}

export function holdPage(page: ManagePage | null): void {
  resume = page
}

// The page a flow in progress belongs to, or null when nothing is half done.
// Verification is drawn on the devices page; everything to do with keys and
// the reset on the encryption page.
export function flowPage(f: {
  verifying: boolean
  keyShown: boolean
  confirming: boolean
  rotating: boolean
  restoring: boolean
  resetOpen: boolean
}): ManagePage | null {
  if (f.verifying) return 'devices'
  if (f.keyShown || f.confirming || f.rotating || f.restoring || f.resetOpen) return 'encryption'
  return null
}

// HOW MANY DEVICE ROWS FIT. The list's room is whatever the fixed-height page
// leaves it; rows are one line each (index.css, .tc-device-name nowrap), so
// one measured row height decides it. Always at least one row, so a room
// squeezed to nothing still shows a device and the pager to the rest.
export function rowsThatFit(roomPx: number, rowPx: number): number {
  if (!(roomPx > 0) || !(rowPx > 0)) return 1
  return Math.max(1, Math.floor(roomPx / rowPx))
}

export type DeviceWindow = {
  first: number   // index of the first row shown
  count: number   // rows shown
  total: number
  hasPrev: boolean
  hasNext: boolean
  label: string   // "1-5 of 14", or '' when everything fits
}

// The rows shown, from a FIRST INDEX rather than a page number: when the room
// changes size (a confirm opens below the list, the screen turns) the person
// keeps the device they were looking at at the top instead of being thrown to
// whatever "page 3" now means. first is clamped into the list, so a list that
// shrank under it (a device signed out) still shows its last rows.
export function deviceWindow(total: number, perPage: number, first: number): DeviceWindow {
  const per = Math.max(1, Math.floor(perPage) || 1)
  const n = Math.max(0, Math.floor(total) || 0)
  const lastStart = n === 0 ? 0 : Math.floor((n - 1) / per) * per
  const start = Math.min(Math.max(0, Math.floor(first) || 0), lastStart)
  const count = Math.min(per, n - start)
  const fits = n <= per
  return {
    first: start,
    count,
    total: n,
    hasPrev: start > 0,
    hasNext: start + count < n,
    label: fits ? '' : `${start + 1}-${start + count} of ${n}`,
  }
}

// Previous and Next. Next moves by a full page; Previous returns to the page
// boundary before, so pressing Next then Previous lands exactly where it began.
export function nextFirst(w: DeviceWindow, perPage: number): number {
  return w.hasNext ? w.first + Math.max(1, Math.floor(perPage)) : w.first
}

export function prevFirst(w: DeviceWindow, perPage: number): number {
  return w.hasPrev ? Math.max(0, w.first - Math.max(1, Math.floor(perPage))) : w.first
}
