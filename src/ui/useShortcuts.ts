import { useEffect } from 'react';
import { actions, canvasChildren, useStore } from '../model/store';
import { GRID, type CardElement } from '../model/types';
import { setCamera, sizes, zoomAt, zoomToFit } from '../canvas/runtime';
import { closeMenu, useMenu } from './ContextMenu';
import { openDocument, useOpenDocument } from '../doc/DocumentView';
import { startBoardDrawing, useBoardDraw } from '../draw/BoardDraw';
import { useSketchEditor } from '../draw/SketchEditor';
import { usePresent } from './Presentation';
import { shortcutKey } from './keys';
import { usePins, visiblePins } from './pins';
import { tr } from '../i18n';

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'));
}

function hasText(card: CardElement) {
  return JSON.stringify(card.content).includes('"text":');
}

/** App-wide keyboard shortcuts (the editor handles its own while a note is being edited). */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = shortcutKey(e);

      // Theme toggle works everywhere, even while typing.
      if (mod && e.shiftKey && key === 'd') {
        e.preventDefault();
        actions.toggleTheme();
        return;
      }
      if (mod && key === 'f') {
        e.preventDefault();
        actions.setPanel('search');
        return;
      }
      if (isTyping(e.target) || useMenu.getState().items || useOpenDocument.getState().id) return;
      // Full-screen editors (script, video review) and dialogs handle their own keys.
      if (document.querySelector('.doc-overlay, .sketch-overlay, .modal-backdrop')) return;
      // Drawing, sketching and presenting handle their own keys.
      if (useBoardDraw.getState().active || useSketchEditor.getState().id || usePresent.getState().active) return;

      const state = useStore.getState();
      const selected = state.selection.map((id) => state.elements[id]).filter(Boolean);

      // ⌘1…⌘9: the pinned boards in the top bar, in order.
      if (mod && !e.shiftKey && /^[1-9]$/.test(key)) {
        const board = visiblePins(useStore.getState().elements, usePins.getState().ids)[Number(key) - 1];
        if (board) {
          e.preventDefault();
          actions.openBoard(board.id);
          return;
        }
      }
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) actions.redo();
        else actions.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        actions.redo();
      } else if (mod && key === 'a') {
        e.preventDefault();
        actions.selectAll();
      } else if (mod && key === '[') {
        e.preventDefault();
        actions.goBack();
      } else if (mod && key === ']') {
        e.preventDefault();
        actions.goForward();
      } else if (mod && key === 'u') {
        e.preventDefault();
        actions.goParent();
      } else if (mod && e.shiftKey && e.key === 'ArrowUp') {
        e.preventDefault();
        actions.bringToFront();
      } else if (mod && e.shiftKey && e.key === 'ArrowDown') {
        e.preventDefault();
        actions.sendToBack();
      } else if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomAt(1.25);
      } else if (mod && e.key === '-') {
        e.preventDefault();
        zoomAt(1 / 1.25);
      } else if (mod && e.key === '0') {
        e.preventDefault();
        setCamera({ ...(state.cameras[state.boardId] ?? { x: 120, y: 40, zoom: 1 }), zoom: 1 });
      } else if (mod && e.key === 'Enter' && selected.length === 1) {
        // ⌘Enter on a selected note or board: add another one next to it.
        e.preventDefault();
        const el = selected[0];
        const size = sizes.get(el.id);
        if (el.parentId !== state.boardId) return;
        if (el.type === 'CARD' || el.type === 'TASK_LIST') actions.create({ type: el.type }, state.boardId, el.x, el.y + Math.ceil((size?.h ?? 120) / GRID) + 2, { width: el.width });
        else if (el.type === 'BOARD' || el.type === 'COLUMN') actions.create({ type: el.type }, state.boardId, el.x + Math.ceil((size?.w ?? 112) / GRID) + 2, el.y);
      } else if (!mod && e.shiftKey && key === 'd') {
        e.preventDefault();
        startBoardDrawing();
      } else if (!mod && key === 'z') {
        e.preventDefault();
        zoomToFit(canvasChildren(state.elements, state.boardId));
      } else if (e.key === 'Escape') {
        closeMenu();
        if (state.panel) actions.setPanel(state.panel);
        else actions.clearSelection();
      } else if (e.key === 'Enter' && selected.length === 1) {
        e.preventDefault();
        const el = selected[0];
        if (el.type === 'BOARD') actions.openBoard(el.id);
        else if (el.type === 'DOCUMENT') openDocument(el.id);
        else if (!el.locked && el.section !== 'TRASH') actions.setEditing(el.id);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length > 0) {
        e.preventDefault();
        // A stray Delete never takes a note with text; Ctrl/⌘ + Backspace (or Delete) does, on purpose.
        const deliberate = e.ctrlKey || e.metaKey;
        const deletable = selected.filter((el) => !el.locked && (deliberate || !(el.type === 'CARD' && hasText(el))));
        if (deletable.length) actions.trash(deletable.map((el) => el.id));
        if (deletable.length < selected.length && !deliberate) {
          actions.showToast(tr('Заметку с текстом удаляет Ctrl+Backspace (или ⌘+Backspace) — так её не удалить случайно'));
        }
      } else if (e.key.startsWith('Arrow') && selected.length > 0) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key] ?? [0, 0];
        actions.nudge(d[0], d[1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
