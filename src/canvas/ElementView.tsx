import { useLayoutEffect, useRef, useState } from 'react';
import { actions, countChildren, useStore } from '../model/store';
import { GRID, type ZElement } from '../model/types';
import { BoardTile } from './BoardTile';
import { NoteCard } from './NoteCard';
import { ColumnView } from './ColumnView';
import { TaskListCard } from './TaskListCard';
import { FileCard, ImageCard, LinkCard } from './MediaCards';
import { media } from '../storage/media';
import { loadLinkPreview } from '../model/importing';
import { currentCamera, setSize, sizes } from './runtime';
import { startElementDrag, useDrag } from './dnd';
import { openMenu, type MenuEntry } from '../ui/ContextMenu';
import { copySelection } from '../ui/clipboard';
import { startLineFrom } from './LinesLayer';
import { SwatchCard } from './SwatchCard';
import { TableCard } from '../table/TableCard';
import { convertNoteToDocument, DocumentTile, exportDocument, openDocument } from '../doc/DocumentView';
import { LabelChips, openLabelPicker } from '../ui/Labels';
import { DrawingView } from '../draw/BoardDraw';
import { ASPECTS, openSketchEditor, SketchCard } from '../draw/SketchEditor';
import { focusOn, usePresent } from '../ui/Presentation';
import { CommentCard, CommentMarkers } from './Comments';
import { ScriptTile, openScript, scenesToBoard } from '../script/ScriptEditor';
import { exportScript } from '../script/print';
import { addFrameAfter, emptyShot, framesOn, makeShotList } from '../script/storyboard';
import { openShotDialog } from '../draw/ShotDialog';
import { exportTableCsv } from '../table/csv';
import { isReviewable, openReview } from '../video/VideoReview';
import { descendants } from '../model/store';
import { useFrameDrop } from '../draw/frameDrop';
import { describeImages } from '../ai/boardAi';
import { openFrameImage } from '../ai/FrameImage';
import { isPinned, togglePin } from '../ui/pins';
import { tr } from '../i18n';

/**
 * Where an element is drawn: absolutely positioned on the canvas, or in the
 * flow of a list (a column, the Unsorted panel, the trash).
 */
export type ViewMode = 'canvas' | 'list';

function elementMenu(element: ZElement, ids: string[], mode: ViewMode, at: { x: number; y: number }): MenuEntry[] {
  const { elements, boardId } = useStore.getState();
  const many = ids.length > 1;
  const items: MenuEntry[] = [];
  if (!many && element.type === 'BOARD') {
    items.push({ label: tr('Открыть'), hint: '↵', run: () => actions.openBoard(element.id) });
    items.push({ label: isPinned(element.id) ? 'Открепить от панели' : tr('Закрепить на панели'), run: () => togglePin(element.id) });
    items.push({ label: tr('Переименовать'), run: () => actions.setEditing(element.id) });
    items.push({ label: tr('Создать ярлык на доску'), run: () => actions.createAlias(element.id, element.parentId ?? boardId, element.x + 16, element.y) });
    items.push(element.isTemplate ? { label: tr('Вернуть шаблон в доску'), run: () => actions.setTemplate(element.id, false) } : { label: tr('Сделать шаблоном'), run: () => actions.setTemplate(element.id, true) });
  }
  if (!many && element.type === 'ALIAS') {
    const target = elements[element.targetId];
    items.push({ label: tr('Открыть доску'), hint: '↵', disabled: target?.type !== 'BOARD', run: () => actions.openBoard(element.targetId) });
    if (target?.type === 'BOARD') {
      items.push({
        label: tr('Дублировать доску, на которую ведёт ярлык'),
        run: () => actions.paste([target], [target, ...descendants(elements, target.id).map((id) => elements[id])], { x: element.x + 16, y: element.y }),
      });
    }
  }
  if (!many && element.type === 'CARD') {
    items.push({ label: tr('Создать синхронную копию'), run: () => actions.createSyncedCopy(element.id) });
    if (element.syncGroup) items.push({ label: tr('Отвязать от копий'), run: () => actions.unsync(element.id) });
  }
  if (!many && ['CARD', 'COLUMN', 'TASK_LIST', 'LINK'].includes(element.type)) {
    items.push({ label: element.type === 'COLUMN' ? 'Переименовать' : element.type === 'LINK' ? 'Изменить ссылку' : tr('Редактировать'), hint: '↵', run: () => actions.setEditing(element.id) });
  }
  if (!many && element.type === 'CARD') items.push({ label: tr('Преобразовать в документ'), run: () => convertNoteToDocument(element) });
  if (!many && element.type === 'DOCUMENT') {
    items.push(
      { label: tr('Открыть'), hint: '↵', run: () => openDocument(element.id) },
      { label: element.preview ? 'Показывать значком' : tr('Показывать начало текста'), run: () => actions.update(element.id, { preview: !element.preview }) },
      { label: tr('Экспорт в PDF'), run: () => void exportDocument(element, 'pdf') },
      { label: tr('Экспорт в Word'), run: () => void exportDocument(element, 'doc') },
      { label: tr('Экспорт в Markdown'), run: () => void exportDocument(element, 'md') },
    );
  }
  if (!many && element.type === 'SCRIPT') {
    items.push(
      { label: tr('Открыть'), hint: '↵', run: () => openScript(element.id) },
      { label: tr('Сцены на доску'), run: () => (scenesToBoard(element) ? undefined : actions.showToast(tr('В сценарии пока нет сцен'))) },
      { label: tr('Экспорт в PDF'), run: () => void exportScript(element, 'pdf') },
      { label: tr('Экспорт в Final Draft (.fdx)'), run: () => void exportScript(element, 'fdx') },
      { label: tr('Экспорт в Fountain'), run: () => void exportScript(element, 'fountain') },
    );
  }
  if (!many && element.type === 'TABLE') {
    items.push({ label: tr('Редактировать таблицу'), hint: '↵', run: () => actions.setEditing(element.id) });
    items.push({ label: tr('Экспорт в CSV'), run: () => void exportTableCsv(element, element.cells[0]?.[0] === 'Сцена' ? 'Shot list' : tr('Таблица')) });
  }
  if (!many && element.type === 'COLOR_SWATCH') {
    items.push({ label: tr('Изменить цвет'), hint: tr('двойной клик'), run: () => document.querySelector<HTMLInputElement>(`[data-element-id="${element.id}"] input[type="color"]`)?.click() });
    for (const [display, label] of [['hex', 'HEX'], ['rgb', 'RGB'], ['hsl', 'HSL'], ['none', tr('Без подписи')]] as const) {
      items.push({ label: tr('{p0}Показывать: {p1}', { p0: element.display === display ? '● ' : '', p1: label }), run: () => actions.update(element.id, { display }) });
    }
  }
  if (!many && element.type === 'SKETCH') {
    items.push({ label: tr('Рисовать'), hint: tr('двойной клик'), run: () => openSketchEditor(element.id) });
    if (element.shot) {
      items.push({ label: tr('Параметры кадра…'), run: () => openShotDialog(element.id) });
      items.push({ label: tr('Добавить кадр после'), run: () => actions.select([addFrameAfter(element)]) });
    } else {
      items.push({ label: tr('Сделать кадром раскадровки'), run: () => (actions.update(element.id, { shot: emptyShot() }), openShotDialog(element.id)) });
    }
    items.push({
      label: element.backdrop ? 'Заменить изображение…' : tr('Изображение в кадр…'),
      hint: tr('или перетащите'),
      run: async () => {
        const lib = await media();
        const [file] = await lib.pickFiles();
        if (!file) return;
        const info = typeof file === 'string' ? await lib.importPath(file) : await lib.importFile(file);
        actions.update(element.id, { backdrop: { id: info.id, ext: info.ext } });
      },
    });
    items.push({ label: tr('ИИ: сгенерировать кадр…'), hint: tr('по описанию'), run: () => openFrameImage(element.id) });
    if (element.backdrop) items.push({ label: tr('Убрать изображение'), run: () => actions.update(element.id, { backdrop: null }) });
    if (element.strokes.length) items.push({ label: tr('Стереть рисунок'), run: () => actions.update(element.id, { strokes: [] }) });
    if (framesOn(boardId).length) items.push({ label: tr('Shot list по кадрам доски'), run: () => { const id = makeShotList(boardId); if (id) actions.select([id]); } });
    for (const a of ASPECTS) items.push({ label: tr('{p0}Формат {p1}', { p0: Math.abs(element.aspect - a.value) < 0.01 ? '● ' : '', p1: a.label }), run: () => actions.update(element.id, { aspect: a.value }) });
  }
  if (!many && element.type === 'IMAGE') {
    items.push({ label: tr('Рисовать на изображении'), run: () => openSketchEditor(element.id) });
    if (element.annotations?.length) items.push({ label: tr('Убрать рисунок'), run: () => actions.update(element.id, { annotations: [] }) });
    items.push({ label: element.showCaption ? 'Скрыть подпись' : tr('Подпись'), run: () => (element.showCaption ? actions.update(element.id, { showCaption: false }) : actions.setEditing(element.id)) });
    items.push({ label: element.aiText ? 'ИИ: описать заново' : tr('ИИ: описать картинку'), hint: tr('для поиска'), run: () => describeImages([element]) });
    items.push({ label: tr('Открыть файл'), run: async () => (await media()).openMedia(element.media) });
    items.push({ label: tr('Показать в Finder'), run: async () => (await media()).revealMedia(element.media) });
  }
  if (!many && element.type === 'FILE' && isReviewable(element)) {
    items.push({ label: tr('Ревью: комментарии по таймкоду'), hint: tr('двойной клик'), run: () => openReview(element.id) });
    items.push({ label: element.autoplay ? 'Выключить автозапуск' : tr('Автозапуск'), run: () => actions.update(element.id, { autoplay: !element.autoplay }) });
    items.push({ label: element.loop ? 'Выключить повтор' : tr('Повтор'), run: () => actions.update(element.id, { loop: !element.loop }) });
  }
  if (!many && element.type === 'LINK' && element.url) {
    items.push(
      { label: tr('Открыть в браузере'), run: async () => (await media()).openUrl(element.url) },
      { label: element.showImage ? 'Скрыть картинку' : tr('Показать картинку'), run: () => actions.update(element.id, { showImage: !element.showImage }) },
      { label: element.showDescription ? 'Скрыть описание' : tr('Показать описание'), run: () => actions.update(element.id, { showDescription: !element.showDescription }) },
      { label: tr('Обновить превью'), run: () => void loadLinkPreview(element.id, element.url) },
    );
  }
  items.push({ label: tr('Метки…'), run: () => openLabelPicker(at.x, at.y, ids) });
  items.push(
    { label: tr('Копировать'), hint: '⌘C', run: () => copySelection(false) },
    { label: tr('Вырезать'), hint: '⌘X', run: () => copySelection(true) },
    { label: tr('Дублировать'), hint: tr('⌥ + перетащить'), run: () => actions.duplicate(ids) },
  );
  const groupable = ids.filter((id) => elements[id] && elements[id].type !== 'COLUMN' && elements[id].parentId === boardId);
  if (groupable.length > 0 && mode === 'canvas') items.push({ label: tr('Сгруппировать в колонку'), run: () => actions.groupIntoColumn(groupable) });
  items.push({ label: tr('В «Неразобранное»'), run: () => actions.moveToInbox(ids, boardId) });
  if (mode === 'canvas') {
    items.push(
      'sep',
      { label: tr('На передний план'), hint: '⌘⇧↑', run: () => actions.bringToFront() },
      { label: tr('На задний план'), hint: '⌘⇧↓', run: () => actions.sendToBack() },
      element.locked ? { label: tr('Открепить'), run: () => actions.setLocked(ids, false) } : { label: tr('Закрепить на месте'), run: () => actions.setLocked(ids, true) },
    );
  }
  items.push('sep', { label: tr('Удалить'), hint: navigator.platform.includes('Mac') ? '⌘⌫' : 'Ctrl+⌫', danger: true, disabled: Boolean(element.locked), run: () => actions.trash(ids) });
  return items;
}

export function ElementView({
  element,
  count = 0,
  mode = 'canvas',
  readOnly = false,
  inLayer = mode === 'canvas',
}: {
  element: ZElement;
  count?: number;
  mode?: ViewMode;
  readOnly?: boolean;
  /** True when drawn inside the zoomed canvas layer (also for items in a column). */
  inLayer?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const selected = useStore((s) => s.selection.includes(element.id));
  const editing = useStore((s) => s.editingId === element.id) && !readOnly;
  const zoom = useStore((s) => (s.cameras[s.boardId] ?? currentCamera()).zoom);
  const drag = useDrag((s) => (s.ids.includes(element.id) ? s : null));
  const dropActive = useDrag((s) => s.drop?.kind === 'board' && s.drop.id === (element.type === 'ALIAS' ? element.targetId : element.id));
  const attachTarget = useDrag((s) => (s.drop?.kind === 'attach' || s.drop?.kind === 'frame') && s.drop.id === element.id);
  const fileTarget = useFrameDrop((s) => s.id === element.id);
  const aliasTarget = useStore((s) => (element.type === 'ALIAS' ? s.elements[element.targetId] : undefined));
  const aliasCount = useStore((s) => (element.type === 'ALIAS' && aliasTarget ? countChildren(s.elements, element.targetId) : 0));
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  // Elements inside the canvas layer are scaled by the zoom; panels are not.
  const scale = inLayer ? zoom : 1;

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || mode !== 'canvas') return;
    const measure = () => setSize(element.id, node.offsetWidth, node.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => {
      ro.disconnect();
      sizes.delete(element.id);
    };
  }, [element.id, mode]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const present = usePresent.getState();
    if (present.active) {
      // Presenting: a click can enlarge the card; editing is optional.
      if (present.focusOnClick) focusOn(element.id);
      if (present.preventEdit) {
        e.stopPropagation();
        return;
      }
    }
    const state = useStore.getState();
    if (state.editingId === element.id && !readOnly) {
      // The editor handles its own pointer; the canvas must not end editing on this click.
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    if (e.shiftKey || e.metaKey) {
      actions.toggleSelect(element.id);
      return;
    }
    const wasSoleSelection = state.selection.length === 1 && state.selection[0] === element.id;
    let ids = state.selection;
    if (!ids.includes(element.id)) {
      ids = [element.id];
      actions.select(ids);
    } else if (state.editingId) {
      actions.setEditing(null);
    }
    startElementDrag(e, ids, () => {
      // A second click on a selected note or task list starts editing it.
      if (!readOnly && wasSoleSelection && (element.type === 'CARD' || element.type === 'TASK_LIST' || element.type === 'TABLE') && !element.locked) actions.setEditing(element.id);
    });
  };

  const onResizeDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startW = element.width;
    let w = startW;
    const onMove = (ev: PointerEvent) => {
      w = Math.max(12, Math.round(startW + (ev.clientX - startX) / scale / GRID));
      setLiveWidth(w);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setLiveWidth(null);
      actions.resize(element.id, w);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (readOnly || (usePresent.getState().active && usePresent.getState().preventEdit)) return;
    const { selection } = useStore.getState();
    const ids = selection.includes(element.id) ? selection : [element.id];
    if (!selection.includes(element.id)) actions.select(ids);
    openMenu(e.clientX, e.clientY, elementMenu(element, ids, mode, { x: e.clientX, y: e.clientY }));
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (readOnly) return;
    if (element.type === 'BOARD') actions.openBoard(element.id);
    else if (element.type === 'ALIAS') actions.openBoard(element.targetId);
    else if (usePresent.getState().active && usePresent.getState().preventEdit) return;
    else if (element.type === 'SKETCH') openSketchEditor(element.id);
    else if (element.type === 'DOCUMENT') openDocument(element.id);
    else if (element.type === 'SCRIPT') openScript(element.id);
    else if (isReviewable(element)) openReview(element.id);
    else if (element.type === 'LINK' && element.url && !e.altKey) void media().then((m) => m.openUrl(element.url));
    else if (!element.locked && !['COLUMN', 'FILE', 'COLOR_SWATCH'].includes(element.type)) actions.setEditing(element.id);
  };

  const offset = drag ? `translate(${drag.dx / scale}px, ${drag.dy / scale}px)` : '';
  const style: React.CSSProperties =
    mode === 'canvas'
      ? { transform: `translate(${element.x * GRID}px, ${element.y * GRID}px) ${offset}`, width: (liveWidth ?? element.width) * GRID, zIndex: editing ? 99999 : element.z }
      : { position: 'relative', transform: offset || undefined, zIndex: drag || editing ? 10 : undefined };
  const resizable = mode === 'canvas' && !['BOARD', 'TABLE', 'DOCUMENT', 'DRAWING', 'SCRIPT'].includes(element.type) && selected && !element.locked && !drag && !readOnly;
  const soleSelected = useStore((s) => s.selection.length === 1 && s.selection[0] === element.id);
  const lineHandle = mode === 'canvas' && soleSelected && !drag && !readOnly && !editing;

  return (
    <div
      ref={ref}
      className={`el${drag ? ' dragging' : ''}${mode === 'list' ? ' in-list' : ''}${attachTarget || fileTarget ? ' attach-target' : ''}`}
      data-element-id={element.id}
      data-col-item={mode === 'list' ? element.id : undefined}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      {element.type === 'CARD' && <NoteCard element={element} selected={selected} editing={editing} zoom={scale} />}
      {element.type === 'BOARD' && <BoardTile element={element} selected={selected} editing={editing} dropActive={dropActive} count={count} compact={mode === 'list'} />}
      {element.type === 'COLUMN' && <ColumnView element={element} selected={selected} editing={editing} />}
      {element.type === 'TASK_LIST' && <TaskListCard element={element} selected={selected} editing={editing} />}
      {element.type === 'IMAGE' && <ImageCard element={element} selected={selected} editing={editing} />}
      {element.type === 'FILE' && <FileCard element={element} selected={selected} />}
      {element.type === 'LINK' && <LinkCard element={element} selected={selected} editing={editing} />}
      {element.type === 'COLOR_SWATCH' && <SwatchCard element={element} selected={selected} />}
      {element.type === 'TABLE' && <TableCard element={element} selected={selected} editing={editing} />}
      {element.type === 'DOCUMENT' && <DocumentTile element={element} selected={selected} />}
      {element.type === 'SCRIPT' && <ScriptTile element={element} selected={selected} />}
      {element.type === 'DRAWING' && <DrawingView element={element} selected={selected} />}
      {element.type === 'SKETCH' && <SketchCard element={element} selected={selected} />}
      {element.type === 'COMMENT' && <CommentCard element={element} selected={selected} editing={editing} />}
      {element.type === 'ALIAS' &&
        (aliasTarget?.type === 'BOARD' && aliasTarget.section !== 'TRASH' ? (
          <BoardTile element={aliasTarget} selected={selected} editing={false} dropActive={dropActive} count={aliasCount} compact={mode === 'list'} shortcut />
        ) : (
          <div className="tile broken"><div className="tile-icon" /><div className="tile-title">{tr("Доска удалена")}</div></div>
        ))}
      {element.type !== 'COMMENT' && <CommentMarkers elementId={element.id} />}
      {element.type !== 'CARD' && element.labels && element.labels.length > 0 && <LabelChips ids={element.labels} />}
      {resizable && <span className="resize" role="presentation" onPointerDown={onResizeDown} />}
      {lineHandle && <span className="line-from" title={tr("Потяните, чтобы провести линию")} role="presentation" onPointerDown={(e) => startLineFrom(element.id, e)} />}
    </div>
  );
}
