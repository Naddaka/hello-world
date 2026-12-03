import { useEffect, useRef, useState } from 'react';
import { actions, boardPath, useStore } from '../model/store';
import { HOME_ID, type BoardElement } from '../model/types';
import { BoardIcon } from '../icons/boardIcons';
import { boardTint } from './colors';
import { openMenu } from './ContextMenu';
import { IconBoard, IconPin } from './icons';
import { MAX_VISIBLE, isPinned, movePin, togglePin, unpin, usePins, visiblePins } from './pins';
import { tr } from '../i18n';

const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
const shortcut = (n: number) => `${MAC ? '⌘' : 'Ctrl+'}${n}`;
/** Pointer distance (px) before a press counts as a drag. */
const DRAG_START = 5;

interface Drag {
  id: string;
  /** The chip the dragged one would land next to, and whether after it. */
  target: string | null;
  after: boolean;
}

/**
 * Where a chip lands when dropped at pointer x: next to the chip under the
 * pointer, on its left half (before) or right half (after).
 */
function landingAt(nav: HTMLElement | null, x: number): { target: string; after: boolean } | null {
  if (!nav) return null;
  const chips = [...nav.querySelectorAll<HTMLElement>('[data-pin-id]')];
  if (!chips.length) return null;
  for (const chip of chips) {
    const r = chip.getBoundingClientRect();
    if (x < r.left + r.width / 2) return { target: chip.dataset.pinId!, after: false };
  }
  return { target: chips[chips.length - 1].dataset.pinId!, after: true };
}

/** The new position of a pin dragged to land next to `target`. */
export function destination(ids: string[], from: number, target: string, after: boolean): number {
  let dest = ids.indexOf(target) + (after ? 1 : 0);
  if (from < dest) dest -= 1;
  return dest;
}

/** Pinned boards in the top bar: one click from anywhere. */
export function PinBar() {
  const ids = usePins((s) => s.ids);
  const elements = useStore((s) => s.elements);
  const boardId = useStore((s) => s.boardId);
  const ready = useStore((s) => s.ready);
  const [drag, setDrag] = useState<Drag | null>(null);
  const nav = useRef<HTMLElement | null>(null);
  // A press that turned into a drag must not also open the board when released.
  const swallowClick = useRef(false);

  // A board deleted for good no longer has an element: forget it. Only once the data is loaded.
  useEffect(() => {
    if (!ready) return;
    for (const id of ids) if (!elements[id]) unpin(id);
  }, [ready, ids, elements]);

  const pinned = visiblePins(elements, ids);
  const shown = pinned.slice(0, MAX_VISIBLE);
  const hidden = pinned.slice(MAX_VISIBLE);
  const current = elements[boardId];
  const currentPinned = isPinned(boardId);

  const open = (board: BoardElement) => actions.openBoard(board.id);

  const menuFor = (board: BoardElement, x: number, y: number) =>
    openMenu(x, y, [
      { label: tr('Открыть'), run: () => open(board) },
      { label: tr('Открепить'), hint: tr('с панели'), run: () => unpin(board.id) },
    ]);

  /** Starts following the pointer; a short move is still a click. */
  const press = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let landing: { target: string; after: boolean } | null = null;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_START) return;
      moved = true;
      landing = landingAt(nav.current, ev.clientX);
      setDrag({ id, target: landing?.target ?? null, after: landing?.after ?? false });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDrag(null);
      if (!moved) return;
      swallowClick.current = true;
      setTimeout(() => (swallowClick.current = false), 0);
      const from = usePins.getState().ids.indexOf(id);
      if (landing && landing.target !== id) {
        movePin(from, destination(usePins.getState().ids, from, landing.target, landing.after));
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <>
      <nav ref={nav} className="pins" aria-label={tr("Закреплённые доски")} data-tauri-drag-region>
        {shown.map((board, i) => {
          const tint = boardTint(board.color);
          const path = boardPath(elements, board.id).map((b) => b.title).join(' / ');
          const number = ids.indexOf(board.id) + 1;
          const hint = number <= 9 ? ` (${shortcut(number)})` : '';
          const isCurrent = board.id === boardId;
          const dropClass = drag?.target === board.id && drag.id !== board.id ? (drag.after ? ' drop-after' : ' drop-before') : '';
          return (
            <button
              key={board.id}
              type="button"
              className={`pin-chip${isCurrent ? ' on' : ''}${drag?.id === board.id ? ' dragging' : ''}${dropClass}`}
              data-pin-id={board.id}
              aria-current={isCurrent ? 'page' : undefined}
              title={`${path}${hint}`}
              onPointerDown={(e) => press(e, board.id)}
              onClick={() => {
                if (swallowClick.current) return;
                if (!isCurrent) open(board);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                menuFor(board, e.clientX, e.clientY);
              }}
            >
              <span className="pin-icon" style={{ background: tint.bg, color: tint.fg }}>
                {board.icon ? <BoardIcon icon={board.icon} size={12} /> : <IconBoard size={11} strokeWidth={2.4} />}
              </span>
              <span className="pin-name">{board.title || tr('Без названия')}</span>
              {i < 9 && <span className="pin-key" aria-hidden="true">{number}</span>}
            </button>
          );
        })}
        {hidden.length > 0 && (
          <button
            type="button"
            className="pin-more"
            aria-label={tr('Ещё закреплённые: {p0}', { p0: hidden.length })}
            title={tr("Ещё закреплённые доски")}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(r.left, r.bottom + 6, hidden.map((board) => ({ label: board.title || tr('Без названия'), run: () => open(board) })));
            }}
          >
            ⋯ {hidden.length}
          </button>
        )}
      </nav>
      {current && current.type === 'BOARD' && boardId !== HOME_ID && (
        <button
          type="button"
          className={`ibtn pin-toggle${currentPinned ? ' on' : ''}`}
          aria-pressed={currentPinned}
          aria-label={currentPinned ? 'Открепить эту доску от панели' : tr('Закрепить эту доску на панели')}
          title={currentPinned ? 'Открепить эту доску от панели' : tr('Закрепить эту доску на панели')}
          onClick={() => togglePin(boardId)}
        >
          <IconPin size={16} />
        </button>
      )}
    </>
  );
}
