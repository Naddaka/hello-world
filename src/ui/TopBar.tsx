import { BoardIcon } from '../icons/boardIcons';
import { actions, boardPath, useStore } from '../model/store';
import { HOME_ID } from '../model/types';
import { useDrag } from '../canvas/dnd';
import { isTauri } from '../storage/repo';
import { startPresenting } from './Presentation';
import { useState } from 'react';
import { exportBoard, type BoardExportFormat } from '../doc/boardExport';
import { openMilanoteImport } from '../import/MilanoteImport';
import { IconBoard, IconHome, IconMoon, IconPresent, IconRedo, IconSearch, IconSun, IconUndo } from './icons';
import { boardTint, isHexColor, textOn } from './colors';
import { BoardAiMenu } from '../ai/BoardAiMenu';
import { boardAiItems } from '../ai/boardAi';
import { PinBar } from './PinBar';
import { LOCALES, setLocale, tr, type Locale, useLocale } from '../i18n';

const macOverlay = isTauri() && /Macintosh/.test(navigator.userAgent);
// Full-window views (documents) also need room for the window buttons.
if (macOverlay) document.documentElement.classList.add('mac-overlay');

function ExportMenu() {
  const [open, setOpen] = useState(false);
  const run = async (format: BoardExportFormat) => {
    setOpen(false);
    try {
      await exportBoard(format);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : tr('Не удалось экспортировать доску'));
    }
  };
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className="btn-accent" aria-expanded={open} onClick={() => setOpen(!open)}>
        {tr("Экспорт")}
      </button>
      {open && (
        <div className="popover panel" style={{ left: 'auto', right: 0, zIndex: 30 }} role="menu" onMouseLeave={() => setOpen(false)}>
          {(
            [
              ['pdf', tr('PDF (печать)')],
              ['png', tr('PNG-изображение')],
              ['doc', 'Word'],
              ['md', 'Markdown'],
              ['txt', tr('Обычный текст')],
              ['zip', tr('ZIP со всеми файлами')],
            ] as const
          ).map(([f, label]) => (
            <button key={f} type="button" role="menuitem" className="menu-item" onClick={() => void run(f)}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const elements = useStore((s) => s.elements);
  const boardId = useStore((s) => s.boardId);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const theme = useStore((s) => s.theme);
  const locale = useLocale((s) => s.locale);
  const dropTarget = useDrag((s) => (s.drop?.kind === 'board' ? s.drop.id : null));
  const path = boardPath(elements, boardId);

  return (
    <header className={`topbar${macOverlay ? ' mac-overlay' : ''}`} data-tauri-drag-region>
      <nav className="crumbs" aria-label={tr("Путь к доске")} data-tauri-drag-region>
        {path.map((board, i) => {
          const current = i === path.length - 1;
          return (
            <span key={board.id} style={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 }}>
              {i > 0 && <span className="crumb-sep" aria-hidden="true">/</span>}
              <button
                type="button"
                className={`crumb${current ? ' current' : ''}${dropTarget === board.id ? ' drop' : ''}`}
                data-crumb-board={board.id}
                aria-current={current ? 'page' : undefined}
                onClick={() => !current && actions.openBoard(board.id)}
              >
                {board.id === HOME_ID ? (
                  <IconHome size={14} />
                ) : current ? (
                  <span className="crumb-badge" style={{ background: boardTint(board.color).fg, color: isHexColor(board.color) ? textOn(board.color) : 'var(--app)' }}>
                    {board.icon ? <BoardIcon icon={board.icon} size={12} /> : <IconBoard size={11} strokeWidth={2.4} />}
                  </span>
                ) : null}
                {board.title}
              </button>
            </span>
          );
        })}
      </nav>
      <PinBar />
      <div className="spacer" data-tauri-drag-region />
      <button type="button" className="search" onClick={() => actions.setPanel('search')}>
        <IconSearch size={15} />
        <span style={{ flex: '1 1 auto', textAlign: 'left' }}>{tr("Поиск по всем доскам")}</span>
        <span className="kbd">⌘F</span>
      </button>
      <div style={{ display: 'flex', gap: 2 }}>
        <select className="lang-select" aria-label={tr('Язык интерфейса')} title={tr('Язык интерфейса')} value={locale} onChange={(e) => { setLocale(e.target.value as Locale); window.location.reload(); }}>
          {LOCALES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <button type="button" className="ibtn" aria-label={tr("Отменить (⌘Z)")} title={tr("Отменить (⌘Z)")} disabled={!canUndo} onClick={() => actions.undo()}>
          <IconUndo size={17} />
        </button>
        <button type="button" className="ibtn" aria-label={tr("Повторить (⌘⇧Z)")} title={tr("Повторить (⌘⇧Z)")} disabled={!canRedo} onClick={() => actions.redo()}>
          <IconRedo size={17} />
        </button>
        <button type="button" className="ibtn" aria-label={tr("Тёмная тема (⌘⇧D)")} title={theme === 'dark' ? 'Светлая тема (⌘⇧D)' : tr('Тёмная тема (⌘⇧D)')} onClick={() => actions.toggleTheme()}>
          {theme === 'dark' ? <IconSun size={17} /> : <IconMoon size={17} />}
        </button>
        <button type="button" className="ibtn" aria-label={tr("Режим презентации")} title={tr("Режим презентации")} onClick={startPresenting}>
          <IconPresent size={17} />
        </button>
      </div>
      <BoardAiMenu items={boardAiItems} />
      <button type="button" className="ibtn wide" title={tr("Импорт из Milanote")} onClick={openMilanoteImport}>
        {tr("Импорт")}
      </button>
      <ExportMenu />
    </header>
  );
}
