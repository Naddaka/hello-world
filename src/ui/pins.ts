import { create } from 'zustand';
import { HOME_ID, type BoardElement, type ZElement } from '../model/types';

/**
 * Pinned boards: a short list of boards kept at hand in the top bar, on this
 * device. The list holds ids only; a board that is trashed is hidden while it
 * is there and comes back when restored, and one that is deleted for good is
 * dropped from the list.
 */

export const MAX_PINS = 30;
/** How many chips fit in the bar; the rest is one "⋯" menu. */
export const MAX_VISIBLE = 6;
const KEY = 'zadum.pins';

/** Only text ids, each once, at most MAX_PINS of them. */
export function normalize(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const id of value) if (typeof id === 'string' && id && !out.includes(id) && out.length < MAX_PINS) out.push(id);
  return out;
}

function load(): string[] {
  try {
    return normalize(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export const usePins = create<{ ids: string[] }>(() => ({ ids: load() }));

function store(ids: string[]) {
  usePins.setState({ ids });
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Storage blocked: the bar works until the app closes.
  }
}

export const isPinned = (id: string) => usePins.getState().ids.includes(id);

export function pin(id: string) {
  const ids = usePins.getState().ids;
  // The home board is always first in the breadcrumbs; a chip for it would only repeat that.
  if (!id || id === HOME_ID || ids.includes(id) || ids.length >= MAX_PINS) return;
  store([...ids, id]);
}

export function unpin(id: string) {
  store(usePins.getState().ids.filter((x) => x !== id));
}

export function togglePin(id: string) {
  if (isPinned(id)) unpin(id);
  else pin(id);
}

/** Moves the pin at `from` to position `to` (indices in the whole list). */
export function movePin(from: number, to: number) {
  const ids = [...usePins.getState().ids];
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return;
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);
  store(ids);
}

/** Whether the element, or a board or column it sits in, is in the trash. */
export function inTrash(elements: Record<string, ZElement>, id: string): boolean {
  for (let cur: ZElement | undefined = elements[id], hops = 0; cur && hops < 100; cur = cur.parentId ? elements[cur.parentId] : undefined, hops++) {
    if (cur.section === 'TRASH') return true;
  }
  return false;
}

/** The pinned boards that exist and are not in the trash, in pin order. */
export function visiblePins(elements: Record<string, ZElement>, ids: string[]): BoardElement[] {
  const out: BoardElement[] = [];
  for (const id of ids) {
    const e = elements[id];
    if (e?.type === 'BOARD' && id !== HOME_ID && !inTrash(elements, id)) out.push(e);
  }
  return out;
}
