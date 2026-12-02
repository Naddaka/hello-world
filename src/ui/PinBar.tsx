import { useEffect, useRef, useState } from 'react';
import { actions, boardPath, useStore } from '../model/store';
import { HOME_ID, type BoardElement } from '../model/types';
import { BoardIcon } from '../icons/boardIcons';
import { boardTint } from './colors';
import { openMenu } from './ContextMenu';
import { IconBoard, IconPin } from './icons';
import { MAX_VISIBLE, isPinned, movePin, togglePin, unpin, usePins, visiblePins } from './pins';

const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
const shortcut = (n: number) => `${MAC ? '⌘' : 'Ctrl+'}${n}`;
const DRAG_TYPE = 'text/zadum-pin';

/** Pinned boards in the top bar: one click from anywhere. */
export function PinBar() {
  const ids = usePins((s) => s.ids);
  const elements = useStore((s) => s.elements);
  const boardId = useStore((s) => s.boardId);
  const ready = useStore((s) => s.ready);
  const [over, setOver] = useState<string | null>(null);
  const dragging = useRef<string | null>(null);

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
      { label: 'Открыть', run: () => open(board) },
      { label: 'Открепить', hint: 'с панели', run: () => unpin(board.id) },
    ]);

  return (
    <>
      <nav className="pins" aria-label="Закреплённые доски" data-tauri-drag-region>
        {shown.map((board, i) => {
          const tint = boardTint(board.color);
          const path = boardPath(elements, board.id).map((b) => b.title).join(' / ');
          const number = ids.indexOf(board.id) + 1;
          const hint = number <= 9 ? ` (${shortcut(number)})` : '';
          const isCurrent = board.id === boardId;
          return (
            <button
              key={board.id}
              type="button"
              className={`pin-chip${isCurrent ? ' on' : ''}${over === board.id ? ' drop' : ''}`}
              data-pin-id={board.id}
              aria-current={isCurrent ? 'page' : undefined}
              title={`${path}${hint}`}
              draggable
              onClick={() => !isCurrent && open(board)}
              onContextMenu={(e) => {
                e.preventDefault();
                menuFor(board, e.clientX, e.clientY);
              }}
              onDragStart={(e) => {
                dragging.current = board.id;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(DRAG_TYPE, board.id);
              }}
              onDragOver={(e) => {
                if (!dragging.current) return;
                e.preventDefault();
                setOver(board.id);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragging.current;
                dragging.current = null;
                setOver(null);
                if (from && from !== board.id) movePin(ids.indexOf(from), ids.indexOf(board.id));
              }}
              onDragEnd={() => {
                dragging.current = null;
                setOver(null);
              }}
            >
              <span className="pin-icon" style={{ background: tint.bg, color: tint.fg }}>
                {board.icon ? <BoardIcon icon={board.icon} size={12} /> : <IconBoard size={11} strokeWidth={2.4} />}
              </span>
              <span className="pin-name">{board.title || 'Без названия'}</span>
              {i < 9 && <span className="pin-key" aria-hidden="true">{number}</span>}
            </button>
          );
        })}
        {hidden.length > 0 && (
          <button
            type="button"
            className="pin-more"
            aria-label={`Ещё закреплённые: ${hidden.length}`}
            title="Ещё закреплённые доски"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(r.left, r.bottom + 6, hidden.map((board) => ({ label: board.title || 'Без названия', run: () => open(board) })));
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
          aria-label={currentPinned ? 'Открепить эту доску от панели' : 'Закрепить эту доску на панели'}
          title={currentPinned ? 'Открепить эту доску от панели' : 'Закрепить эту доску на панели'}
          onClick={() => togglePin(boardId)}
        >
          <IconPin size={16} />
        </button>
      )}
    </>
  );
}
