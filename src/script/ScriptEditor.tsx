import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { EditorContent, useEditor, type Editor, type UseEditorOptions } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { nanoid } from 'nanoid';
import { actions, commit, onFlushEditors, useStore } from '../model/store';
import type { Op } from '../model/ops';
import { DEFAULT_WIDTH, type BreakdownCategory, type BreakdownItem, type ScriptBlock, type ScriptBlockType, type ScriptElement, type ScriptFormat, type ScriptTitlePage } from '../model/types';
import { IconScript } from '../ui/icons';
import { TileTitle } from '../canvas/TileTitle';
import { freeSpot } from '../canvas/placement';
import { confirmDialog } from '../ui/Confirm';
import { FORMATS, characterName, eighthsLabel, paginate, parseHeading, scriptLanguage, scriptStats, type FormatSpec } from './layout';
import { EMPTY_TITLE_PAGE, parseFdx, parseFountain, type ParsedScript } from './formats';
import { exportScript, type ScriptExportFormat } from './print';
import { KIND_LABELS, KIND_ORDER, NEXT_ON_ENTER, TAB_NEXT, blocksToDoc, currentLine, docToBlocks, scriptExtensions, setKind, showBreakdown, showPageBreaks, toggleDual } from './schema';
import { CATEGORIES, addItem, itemSceneCounts, renameItem } from './breakdown';
import { makeBreakdownTable, makeStoryboard } from './storyboard';
import { ScriptAiMenu } from '../ai/ScriptAi';
import { tr } from '../i18n';

export function newScriptFields(blocks?: ScriptBlock[], titlePage?: ScriptTitlePage, title = tr('Новый сценарий')) {
  return {
    type: 'SCRIPT' as const,
    title,
    blocks: blocks?.length ? blocks : [{ id: nanoid(10), type: 'scene' as const, text: '' }],
    format: 'russian' as ScriptFormat,
    titlePage: titlePage ?? { ...EMPTY_TITLE_PAGE },
    sceneNumbers: true,
  };
}

/** Reads a .fountain or .fdx file. */
export function parseScriptFile(name: string, text: string): ParsedScript {
  return /\.fdx$/i.test(name) || /^\s*<\?xml[\s\S]{0,200}<FinalDraft/.test(text) ? parseFdx(text) : parseFountain(text);
}

export const isScriptFileName = (name: string) => /\.(fountain|spmd|fdx)$/i.test(name);

const pagesLabel = (n: number) => {
  const m10 = n % 10;
  const m100 = n % 100;
  return tr('{p0} {p1}', { p0: n, p1: m10 === 1 && m100 !== 11 ? 'страница' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'страницы' : tr('страниц') });
};

/** Board tile of a screenplay. */
export function ScriptTile({ element, selected }: { element: ScriptElement; selected: boolean }) {
  const stats = useMemo(() => scriptStats(element.blocks, FORMATS[element.format]), [element.blocks, element.format]);
  return (
    <div className={`tile${selected ? ' selected' : ''}`}>
      <div className="tile-icon doc-icon script-icon">
        <IconScript size={38} strokeWidth={1.5} />
        <span className="script-badge">{stats.pages}</span>
      </div>
      <TileTitle text={element.title} />
      <div className="tile-meta">
        {pagesLabel(stats.pages)} · {tr('{p0} сц.', { p0: stats.scenes.length })}
      </div>
    </div>
  );
}

export const useOpenScript = create<{ id: string | null }>(() => ({ id: null }));
export const openScript = (id: string) => useOpenScript.setState({ id });

/**
 * Lays the scenes of a script out on its board as a column of cards (heading,
 * first lines of action, length and cast) — the start of a storyboard or a
 * scene breakdown.
 */
export function scenesToBoard(script: ScriptElement): string | null {
  const f = FORMATS[script.format];
  const stats = scriptStats(script.blocks, f);
  if (!stats.scenes.length) return null;
  const now = Date.now();
  const parentId = script.parentId ?? useStore.getState().boardId;
  const columnId = nanoid();
  const spot = freeSpot(parentId, script.x + script.width + 4, script.y, DEFAULT_WIDTH.COLUMN, 12 + stats.scenes.length * 14);
  const ops: Op[] = [
    {
      kind: 'create',
      element: { id: columnId, type: 'COLUMN', parentId, section: 'CANVAS', x: spot.x, y: spot.y, z: script.z + 1, width: DEFAULT_WIDTH.COLUMN, title: tr('Сцены · {p0}', { p0: script.title }), collapsed: false, createdAt: now, updatedAt: now },
    },
  ];
  stats.scenes.forEach((scene, i) => {
    const next = stats.scenes[i + 1]?.block ?? script.blocks.length;
    const action = script.blocks.slice(scene.block + 1, next).find((b) => b.type === 'action' && b.text.trim())?.text ?? '';
    const summary = action.length > 220 ? `${action.slice(0, 217)}…` : action;
    const meta = [tr('{p0} стр.', { p0: eighthsLabel(scene.eighths) }), ...(scene.characters.length ? [scene.characters.join(', ')] : [])].join(' · ');
    ops.push({
      kind: 'create',
      element: {
        id: nanoid(),
        type: 'CARD',
        parentId: columnId,
        section: 'CANVAS',
        x: 0,
        y: 0,
        z: i + 1,
        width: DEFAULT_WIDTH.CARD,
        color: 'default',
        createdAt: now,
        updatedAt: now,
        content: {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: `${scene.number}. ${scene.heading}`, marks: [{ type: 'bold' }] }] },
            ...(summary ? [{ type: 'paragraph', content: [{ type: 'text', text: summary }] }] : []),
            { type: 'paragraph', content: [{ type: 'text', text: meta, marks: [{ type: 'small' }] }] },
          ],
        },
      },
    });
  });
  commit(ops);
  return columnId;
}

// ---------- autocomplete ----------

interface Suggest {
  items: string[];
  index: number;
  from: number;
  to: number;
  /** Text added after the accepted item. */
  suffix: string;
  x: number;
  y: number;
}

const PREFIXES = { ru: [tr('ИНТ. '), tr('НАТ. '), tr('ИНТ./НАТ. ')], en: ['INT. ', 'EXT. ', 'INT./EXT. '] };
const TIMES = { ru: [tr('ДЕНЬ'), tr('НОЧЬ'), tr('УТРО'), tr('ВЕЧЕР'), tr('РАССВЕТ'), tr('СУМЕРКИ'), tr('ПОЗЖЕ'), tr('НЕПРЕРЫВНО')], en: ['DAY', 'NIGHT', 'MORNING', 'EVENING', 'DAWN', 'DUSK', 'LATER', 'CONTINUOUS'] };
const TRANSITIONS = { ru: [tr('СМЕНА ПЛАНА:'), tr('ЗТМ.'), tr('ИЗ ЗТМ:'), tr('ПЕРЕХОД:'), tr('НАПЛЫВ:')], en: ['CUT TO:', 'FADE OUT.', 'FADE IN:', 'DISSOLVE TO:', 'SMASH CUT TO:', 'MATCH CUT TO:'] };

const upper = (s: string) => s.toLocaleUpperCase('ru-RU');

function computeSuggest(editor: Editor, blocks: ScriptBlock[], f: FormatSpec): Suggest | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const { kind, text, atEnd, pos, index } = currentLine(editor);
  if (!atEnd || !text) return null;
  const lang = scriptLanguage(blocks, f);
  const start = pos + 1;
  const end = selection.from;
  const pick = (pool: string[], typed: string) => {
    const t = upper(typed.trim());
    return [...new Set(pool)].filter((p) => upper(p).startsWith(t) && upper(p) !== t).slice(0, 8);
  };
  let items: string[] = [];
  let from = start;
  let suffix = '';
  if (kind === 'character') {
    const names = blocks.filter((b, i) => b.type === 'character' && i !== index).map((b) => characterName(b.text)).filter(Boolean);
    items = pick(names, text);
  } else if (kind === 'scene') {
    const h = parseHeading(text);
    if (!h.prefix) items = pick(PREFIXES[lang], text);
    else {
      const dash = text.search(/\s[-–—]\s[^-–—]*$/);
      if (dash >= 0) {
        const typed = text.slice(dash).replace(/^\s[-–—]\s/, '');
        from = start + text.length - typed.length;
        items = typed ? pick(TIMES[lang], typed) : TIMES[lang].slice(0, 8);
      } else {
        const locStart = text.length - h.location.length;
        from = start + locStart;
        const locations = blocks.filter((b, i) => b.type === 'scene' && i !== index).map((b) => parseHeading(b.text).location).filter(Boolean);
        items = h.location ? pick(locations, h.location) : [];
        suffix = ' — ';
      }
    }
  } else if (kind === 'transition') {
    items = pick(TRANSITIONS[lang], text);
  }
  if (!items.length) return null;
  const coords = editor.view.coordsAtPos(end);
  return { items, index: 0, from, to: end, suffix, x: coords.left, y: coords.bottom + 4 };
}

// ---------- editor ----------

function formatCss(): string {
  return Object.values(FORMATS)
    .map((f) => {
      const sel = `.sp-paper[data-format="${f.id}"]`;
      const rules = KIND_ORDER.map((k) => {
        const ind = f.indent[k];
        // A little slack: a line of exactly N characters must not wrap because of sub-pixel rounding.
        return `${sel} .sl[data-kind="${k}"] { margin-left: ${ind.left}in; width: calc(${ind.width}in + 3px); text-align: ${ind.align ?? 'left'}; margin-top: ${f.spaceBefore[k] / 6}in; ${k === 'scene' && f.sceneBold ? 'font-weight: 700;' : ''} }`;
      }).join('\n');
      return `${sel} { width: ${f.page.w}in; padding: ${f.margin.top}in ${f.margin.right}in ${f.margin.bottom}in ${f.margin.left}in; }\n${rules}`;
    })
    .join('\n');
}
const FORMAT_CSS = formatCss();

type Side = 'scenes' | 'characters' | 'breakdown';

function ScriptEditorView({ element }: { element: ScriptElement }) {
  const [title, setTitle] = useState(element.title);
  const [blocks, setBlocks] = useState(element.blocks);
  const [menu, setMenu] = useState<'export' | 'board' | 'ai' | null>(null);
  const [selText, setSelText] = useState('');
  const [category, setCategory] = useState<BreakdownCategory>('props');
  const [newItem, setNewItem] = useState('');
  const [titleOpen, setTitleOpen] = useState(false);
  const [side, setSide] = useState<Side>('scenes');
  const [kind, setKindState] = useState<ScriptBlockType>('scene');
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const suggestRef = useRef<Suggest | null>(null);
  suggestRef.current = suggest;
  const start = useRef({ title: element.title, blocks: element.blocks, titlePage: element.titlePage, format: element.format, sceneNumbers: element.sceneNumbers, breakdown: element.breakdown ?? [] });
  const latest = useRef({ ...start.current });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const live = useStore((s) => s.elements[element.id]) as ScriptElement | undefined;
  const format = live?.format ?? element.format;
  const f = FORMATS[format];

  const save = (patch: Partial<typeof latest.current>, immediate = false) => {
    latest.current = { ...latest.current, ...patch };
    if (timer.current) clearTimeout(timer.current);
    if (immediate) actions.setLive(element.id, latest.current);
    else timer.current = setTimeout(() => actions.setLive(element.id, latest.current), 300);
  };

  const options = useMemo<UseEditorOptions>(
    () => ({
      extensions: scriptExtensions(),
      content: blocksToDoc(element.blocks),
      immediatelyRender: true,
      editorProps: {
        attributes: { class: 'sp-rt', 'aria-label': tr('Текст сценария'), spellcheck: 'true' },
        handleKeyDown: (view, event) => {
          const s = suggestRef.current;
          if (!s) return false;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const d = event.key === 'ArrowDown' ? 1 : -1;
            setSuggest({ ...s, index: (s.index + d + s.items.length) % s.items.length });
            return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            const item = s.items[s.index];
            const tr = view.state.tr.insertText(item + s.suffix, s.from, s.to);
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, s.from + item.length + s.suffix.length)));
            setSuggest(null);
            return true;
          }
          if (event.key === 'Escape') {
            setSuggest(null);
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor }) => {
        const next = docToBlocks(editor.getJSON());
        setBlocks(next);
        save({ blocks: next });
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [element.id],
  );
  const editor = useEditor(options);
  useEffect(
    () =>
      onFlushEditors(() => {
        if (!timer.current) return;
        clearTimeout(timer.current);
        timer.current = null;
        actions.setLive(element.id, latest.current);
      }),
    [element.id],
  );

  // Kind indicator and suggestions follow the cursor.
  useEffect(() => {
    if (!editor) return;
    const update = () => {
      setKindState(currentLine(editor).kind);
      const { from, to } = editor.state.selection;
      setSelText(from === to ? '' : editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 80));
      setSuggest(computeSuggest(editor, docToBlocks(editor.getJSON()), FORMATS[latest.current.format]));
    };
    editor.on('selectionUpdate', update);
    editor.on('update', update);
    return () => {
      editor.off('selectionUpdate', update);
      editor.off('update', update);
    };
  }, [editor]);

  // Focus at the end on open; on close, save and record one undo step.
  useEffect(() => {
    if (!editor) return;
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.view.focus();
    const id = element.id;
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (!useStore.getState().elements[id]) return;
      actions.setLive(id, latest.current);
      actions.recordEdit(id, start.current, latest.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Pagination (debounced) drives the page markers and the statistics.
  const [pages, setPages] = useState(() => paginate(element.blocks, f));
  useEffect(() => {
    const t = setTimeout(() => setPages(paginate(blocks, f)), 150);
    return () => clearTimeout(t);
  }, [blocks, f]);
  useEffect(() => {
    if (!editor) return;
    showPageBreaks(
      editor,
      pages.slice(1).map((p) => ({ block: p.firstBlock ?? -1, page: p.number })),
    );
  }, [editor, pages]);
  const stats = useMemo(() => scriptStats(blocks, f, pages), [blocks, f, pages]);
  const breakdown = live?.breakdown ?? latest.current.breakdown;
  useEffect(() => {
    if (editor) showBreakdown(editor, breakdown);
  }, [editor, breakdown]);
  const counts = useMemo(() => (side === 'breakdown' ? itemSceneCounts({ blocks, format, breakdown }) : new Map<string, number>()), [side, blocks, format, breakdown]);
  const setBreakdown = (next: BreakdownItem[]) => save({ breakdown: next }, true);
  const addToBreakdown = (name: string, cat: BreakdownCategory) => {
    const next = addItem(breakdown, { id: nanoid(8), category: cat, name });
    if (next !== breakdown) setBreakdown(next);
  };

  const close = useCallback(() => useOpenScript.setState({ id: null }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (suggestRef.current) return;
      e.preventDefault();
      if (menu) setMenu(null);
      else if (titleOpen) setTitleOpen(false);
      else close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, titleOpen, close]);

  const current = (): ScriptElement => ({ ...element, ...(live ?? {}), ...latest.current }) as ScriptElement;

  const goToBlock = (index: number) => {
    if (!editor) return;
    let pos = 0;
    for (let i = 0; i < index && i < editor.state.doc.childCount; i++) pos += editor.state.doc.child(i).nodeSize;
    editor.chain().setTextSelection(pos + 1).scrollIntoView().run();
    editor.view.focus();
    editor.view.domAtPos(pos + 1).node.parentElement?.scrollIntoView({ block: 'center' });
  };

  const importFile = async (file: File | undefined) => {
    if (!file || !editor) return;
    try {
      const parsed = parseScriptFile(file.name, await file.text());
      const hasText = blocks.some((b) => b.text.trim());
      if (hasText && !(await confirmDialog({ title: tr('Заменить текст сценария?'), message: tr('Текущий текст будет заменён содержимым «{p0}». Вернуть его можно через ⌘Z после закрытия редактора.', { p0: file.name }), confirm: tr('Заменить'), danger: true }))) return;
      editor.commands.setContent(blocksToDoc(parsed.blocks), { emitUpdate: true });
      const titlePage = { ...latest.current.titlePage, ...Object.fromEntries(Object.entries(parsed.titlePage).filter(([, v]) => v)) } as ScriptTitlePage;
      const name = parsed.titlePage.title || title;
      setTitle(name);
      save({ titlePage, title: name, blocks: parsed.blocks }, true);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : tr('Не удалось прочитать файл'));
    }
  };

  const runExport = async (fmt: ScriptExportFormat) => {
    setMenu(null);
    save({}, true);
    try {
      await exportScript(current(), fmt);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : tr('Не удалось экспортировать'));
    }
  };

  /** Puts something built from the script on its board, after closing the editor (so undo removes just that). */
  const toBoard = (kind: 'scenes' | 'storyboard' | 'breakdown') => {
    setMenu(null);
    if (!stats.scenes.length) return actions.showToast(tr('В сценарии пока нет сцен'));
    save({}, true);
    const snapshot = current();
    close();
    setTimeout(() => {
      const id = kind === 'scenes' ? scenesToBoard(snapshot) : kind === 'storyboard' ? makeStoryboard(snapshot) : makeBreakdownTable(snapshot);
      if (id) actions.select([id]);
      actions.showToast(kind === 'scenes' ? tr('Сцены разложены на доске: {p0}', { p0: stats.scenes.length }) : kind === 'storyboard' ? 'Раскадровка создана — откройте доску рядом со сценарием' : tr('Таблица разбора добавлена на доску'));
    }, 0);
  };

  return (
    <div className="doc-overlay sp-overlay" role="dialog" aria-label={tr('Сценарий {p0}', { p0: title })} onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}>
      <style>{FORMAT_CSS}</style>
      <header className="doc-head sp-head" data-tauri-drag-region>
        <button type="button" className="link-btn" onClick={close}>
          {tr("← К доске")}
        </button>
        <label className="sr-only" htmlFor="sp-title">
          {tr("Название сценария")}
        </label>
        <input
          id="sp-title"
          className="sp-title-input"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            save({ title: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && editor) {
              e.preventDefault();
              editor.view.focus();
            }
          }}
        />
        <span className="doc-count" aria-live="polite">
          {pagesLabel(stats.pages)} · ≈{stats.minutes} {tr('мин')} · {tr('{p0} сц.', { p0: stats.scenes.length })}
        </span>
        <select
          className="sp-select"
          aria-label={tr("Формат страницы")}
          value={format}
          onChange={(e) => {
            const fmt = e.target.value as ScriptFormat;
            save({ format: fmt }, true);
          }}
        >
          {Object.values(FORMATS).map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <label className="sp-check">
          <input
            type="checkbox"
            checked={live?.sceneNumbers ?? element.sceneNumbers}
            onChange={(e) => save({ sceneNumbers: e.target.checked }, true)}
          />
          {tr("Номера сцен")}
        </label>
        <button type="button" className="ibtn wide" onClick={() => setTitleOpen(true)}>
          {tr("Титульный лист")}
        </button>
        <button type="button" className="ibtn wide" title={tr("Открыть Fountain или Final Draft (.fdx)")} onClick={() => fileInput.current?.click()}>
          {tr("Открыть…")}
        </button>
        <input ref={fileInput} type="file" accept=".fountain,.spmd,.fdx,.txt" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
        <ScriptAiMenu
          editor={editor}
          script={current}
          stats={stats}
          getBreakdown={() => latest.current.breakdown}
          setBreakdown={(next) => {
            setBreakdown(next);
            setSide('breakdown');
          }}
          flush={() => save({}, true)}
          open={menu === 'ai'}
          setOpen={(o) => setMenu(o ? 'ai' : null)}
        />
        <div style={{ position: 'relative' }}>
          <button type="button" className="ibtn wide" aria-expanded={menu === 'board'} onClick={() => setMenu(menu ? null : 'board')}>
            {tr("На доску ▾")}
          </button>
          {menu === 'board' && (
            <div className="popover panel" style={{ left: 'auto', right: 0, width: 280 }} role="menu">
              {(
                [
                  ['scenes', tr('Сцены карточками'), tr('Колонка: заголовок, начало действия, объём, персонажи')],
                  ['storyboard', tr('Раскадровка'), tr('Доска с рядом кадров для каждой сцены')],
                  ['breakdown', tr('Разбор по сценам (таблица)'), tr('Режим, объект, время, объём, персонажи и элементы разбора')],
                ] as const
              ).map(([kind, label, hint]) => (
                <button key={kind} type="button" role="menuitem" className="menu-item menu-item-2" onClick={() => toBoard(kind)}>
                  <span>{label}</span>
                  <small>{hint}</small>
                </button>
              ))}
            </div>
          )}
        </div>
        <div style={{ position: 'relative' }}>
          <button type="button" className="btn-accent" aria-expanded={menu === 'export'} onClick={() => setMenu(menu ? null : 'export')}>
            {tr("Экспорт")}
          </button>
          {menu === 'export' && (
            <div className="popover panel" style={{ left: 'auto', right: 0 }} role="menu">
              {(
                [
                  ['pdf', tr('PDF (печать)')],
                  ['fdx', 'Final Draft (.fdx)'],
                  ['fountain', 'Fountain'],
                  ['doc', 'Word'],
                  ['txt', tr('Обычный текст')],
                ] as const
              ).map(([fmt, label]) => (
                <button key={fmt} type="button" role="menuitem" className="menu-item" onClick={() => void runExport(fmt)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      <div className="sp-body">
        <aside className="sp-side" aria-label={tr("Навигатор")}>
          <div className="sp-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={side === 'scenes'} className={side === 'scenes' ? 'on' : ''} onClick={() => setSide('scenes')}>
              {tr("Сцены")}
            </button>
            <button type="button" role="tab" aria-selected={side === 'characters'} className={side === 'characters' ? 'on' : ''} onClick={() => setSide('characters')}>
              {tr("Персонажи")}
            </button>
            <button type="button" role="tab" aria-selected={side === 'breakdown'} className={side === 'breakdown' ? 'on' : ''} onClick={() => setSide('breakdown')}>
              {tr("Разбор")}
            </button>
          </div>
          {side === 'breakdown' ? (
            <div className="sp-bd">
              <form
                className="sp-bd-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  addToBreakdown(newItem, category);
                  setNewItem('');
                }}
              >
                <select aria-label={tr("Категория")} value={category} onChange={(e) => setCategory(e.target.value as BreakdownCategory)}>
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input aria-label={tr("Новый элемент разбора")} placeholder={tr("Например, револьвер")} value={newItem} onChange={(e) => setNewItem(e.target.value)} />
              </form>
              <p className="side-hint" style={{ padding: '0 0 8px' }}>
                {tr("Или выделите слово в тексте и нажмите «В разбор» внизу. Элемент находится во всех сценах, в любой форме слова.")}
              </p>
              {CATEGORIES.filter((c) => breakdown.some((i) => i.category === c.id)).map((c) => (
                <section key={c.id} className="sp-bd-cat">
                  <h3>
                    <span className="bd-dot" style={{ background: c.color }} /> {c.label}
                  </h3>
                  <ul>
                    {breakdown
                      .filter((i) => i.category === c.id)
                      .map((i) => (
                        <li key={i.id}>
                          <input
                            key={`${i.id}:${i.name}`}
                            className="sp-bd-name"
                            aria-label={tr('Название «{p0}»', { p0: i.name })}
                            title={tr("Можно переименовать, например в начальную форму слова")}
                            defaultValue={i.name}
                            onBlur={(e) => e.target.value.trim() !== i.name && setBreakdown(renameItem(breakdown, i.id, e.target.value))}
                            onKeyDown={(e) => {
                              // Enter saves and Escape restores the name, without relying on losing focus.
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const value = e.currentTarget.value;
                                e.currentTarget.blur();
                                if (value.trim() !== i.name) setBreakdown(renameItem(breakdown, i.id, value));
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                e.currentTarget.value = i.name;
                                e.currentTarget.blur();
                              }
                            }}
                          />
                          <span className="sp-bd-count">{tr('{p0} сц.', { p0: counts.get(i.name) ?? 0 })}</span>
                          <button type="button" className="ibtn sp-bd-del" aria-label={tr('Убрать «{p0}» из разбора', { p0: i.name })} onClick={() => setBreakdown(breakdown.filter((x) => x.id !== i.id))}>
                            ✕
                          </button>
                        </li>
                      ))}
                  </ul>
                </section>
              ))}
              {!breakdown.length && <p className="col-empty">{tr("Разбор пуст")}</p>}
            </div>
          ) : side === 'scenes' ? (
            <ol className="sp-scenes">
              {stats.scenes.map((s) => (
                <li key={s.block}>
                  <button type="button" onClick={() => goToBlock(s.block)}>
                    <span className="sp-scene-no">{s.number}</span>
                    <span className="sp-scene-h">{s.heading || tr('Без заголовка')}</span>
                    <span className="sp-scene-meta">
                      {tr('стр. {p0}', { p0: s.page })} · {eighthsLabel(s.eighths)}
                    </span>
                  </button>
                </li>
              ))}
              {!stats.scenes.length && <li className="col-empty">{tr("Сцен пока нет")}</li>}
            </ol>
          ) : (
            <div className="sp-chars">
              <table>
                <tbody>
                  {stats.characters.map((c) => (
                    <tr key={c.name}>
                      <td>{c.name}</td>
                      <td title={tr("Реплик")}>{c.speeches}</td>
                      <td title={tr("Сцен")}>{c.scenes} сц.</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!stats.characters.length && <p className="col-empty">{tr("Персонажей пока нет")}</p>}
              {stats.locations.length > 0 && (
                <>
                  <h3>{tr("Локации")}</h3>
                  <ul>
                    {stats.locations.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </aside>
        <div className="sp-scroll">
          <div className={`sp-paper${(live?.sceneNumbers ?? element.sceneNumbers) ? ` sp-numbers sp-numbers-${f.sceneNumbers}` : ''}`} data-format={format}>
            {editor && <EditorContent editor={editor} />}
          </div>
        </div>
      </div>
      <footer className="sp-foot">
        <label className="sp-kind">
          <span className="sr-only">{tr("Элемент")}</span>
          <select
            value={kind}
            onChange={(e) => {
              if (!editor) return;
              setKind(editor, e.target.value as ScriptBlockType);
              editor.view.focus();
            }}
          >
            {KIND_ORDER.map((k, i) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]} (⌘{i + 1})
              </option>
            ))}
          </select>
        </label>
        <span className="sp-hint">
          Enter → {KIND_LABELS[NEXT_ON_ENTER[kind]]} · Tab → {KIND_LABELS[kind === 'dialogue' ? 'parenthetical' : TAB_NEXT[kind]]}
        </span>
        {selText && (
          <span className="sp-bd-quick">
            <select aria-label={tr("Категория разбора")} value={category} onChange={(e) => setCategory(e.target.value as BreakdownCategory)}>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => addToBreakdown(selText, category)}>
              {tr('В разбор: «{p0}»', { p0: selText.length > 24 ? `${selText.slice(0, 24)}…` : selText })}
            </button>
          </span>
        )}
        {kind === 'character' && editor && (
          <button type="button" className="link-btn" onClick={() => (toggleDual(editor), editor.view.focus())}>
            {currentLine(editor).node.attrs.dual ? 'Убрать двойной диалог' : tr('Двойной диалог (рядом с предыдущей репликой)')}
          </button>
        )}
      </footer>
      {suggest && (
        <ul className="sp-suggest panel" role="listbox" style={{ left: suggest.x, top: suggest.y }}>
          {suggest.items.map((item, i) => (
            <li
              key={item}
              role="option"
              aria-selected={i === suggest.index}
              className={i === suggest.index ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                if (!editor) return;
                const tr = editor.state.tr.insertText(item + suggest.suffix, suggest.from, suggest.to);
                editor.view.dispatch(tr);
                setSuggest(null);
              }}
            >
              {item}
            </li>
          ))}
        </ul>
      )}
      {titleOpen && (
        <TitlePageDialog
          value={latest.current.titlePage}
          fallbackTitle={title}
          onClose={() => setTitleOpen(false)}
          onSave={(tp) => {
            save({ titlePage: tp }, true);
            setTitleOpen(false);
          }}
        />
      )}
    </div>
  );
}

function TitlePageDialog({ value, fallbackTitle, onSave, onClose }: { value: ScriptTitlePage; fallbackTitle: string; onSave: (v: ScriptTitlePage) => void; onClose: () => void }) {
  const [tp, setTp] = useState({ ...value, title: value.title || fallbackTitle });
  const field = (key: keyof ScriptTitlePage, label: string, multiline = false) => (
    <label className="sp-field">
      <span>{label}</span>
      {multiline ? <textarea rows={3} value={tp[key]} onChange={(e) => setTp({ ...tp, [key]: e.target.value })} /> : <input value={tp[key]} onChange={(e) => setTp({ ...tp, [key]: e.target.value })} />}
    </label>
  );
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal panel" role="dialog" aria-modal="true" aria-label={tr("Титульный лист")}>
        <header className="modal-head">
          <h2>{tr("Титульный лист")}</h2>
          <button type="button" className="ibtn" aria-label={tr("Закрыть")} onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="modal-body">
          {field('title', tr('Название'))}
          {field('credit', tr('Строка авторства (например, «Автор сценария»)'))}
          {field('authors', tr('Авторы'))}
          {field('source', tr('Основано на'))}
          {field('draftDate', tr('Дата или версия черновика'))}
          {field('contact', tr('Контакты'), true)}
          <footer className="modal-foot">
            <button type="button" className="ibtn wide" onClick={onClose}>
              {tr("Отмена")}
            </button>
            <button type="button" className="btn-accent" onClick={() => onSave(tp)}>
              {tr("Сохранить")}
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}

/** Full-screen editor of the open screenplay, if any. */
export function ScriptOverlay() {
  const id = useOpenScript((s) => s.id);
  const element = useStore((s) => (id ? s.elements[id] : undefined));
  if (!element || element.type !== 'SCRIPT') return null;
  return <ScriptEditorView key={element.id} element={element} />;
}
