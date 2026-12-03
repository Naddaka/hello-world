import { confirmDialog } from './Confirm';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { actions, allLabels, labelUsage, useStore } from '../model/store';
import type { LabelColor } from '../model/types';
import { isHexColor, labelTint, textOn } from './colors';

/** A solid tag: the label's strong colour, with text that reads on it. */
const labelTag = (color: string): React.CSSProperties =>
  isHexColor(color) ? { background: color, color: textOn(color) } : { background: `var(--label-${color}-fg)`, color: 'var(--label-on)' };
import { CustomColors } from './CustomColor';
import { tr } from '../i18n';

const COLORS: LabelColor[] = ['blue', 'orange', 'green', 'purple', 'pink', 'yellow', 'red', 'gray'];

/** Coloured chips of an element's labels; on a note they sit at its top as solid tags. */
export function LabelChips({ ids, onCard = false }: { ids: string[]; onCard?: boolean }) {
  const elements = useStore((s) => s.elements);
  const labels = ids.map((id) => elements[id]).filter((l) => l?.type === 'LABEL');
  if (labels.length === 0) return null;
  return (
    <div className={`label-chips${onCard ? ' on-card' : ''}`}>
      {labels.map((l) => l.type === 'LABEL' && (
        <span key={l.id} className="label-chip" style={onCard ? labelTag(l.color) : { background: labelTint(l.color).bg, color: labelTint(l.color).fg }}>
          {l.name}
        </span>
      ))}
    </div>
  );
}

export const useLabelPicker = create<{ x: number; y: number; ids: string[] | null }>(() => ({ x: 0, y: 0, ids: null }));

export function openLabelPicker(x: number, y: number, ids: string[]) {
  useLabelPicker.setState({ x, y, ids });
}

/** Picker to add, remove, create, rename, recolour and delete labels. */
export function LabelPicker() {
  const { x, y, ids } = useLabelPicker();
  const elements = useStore((s) => s.elements);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [coloring, setColoring] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const labels = useMemo(() => allLabels(elements), [elements]);
  const usage = useMemo(() => labelUsage(elements), [elements]);

  useEffect(() => {
    if (!ids) return;
    setQuery('');
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) useLabelPicker.setState({ ids: null });
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [ids]);

  if (!ids) return null;
  const close = () => useLabelPicker.setState({ ids: null });
  const q = query.trim().toLowerCase();
  const shown = labels.filter((l) => !q || l.name.toLowerCase().includes(q));
  const exact = labels.find((l) => l.name.toLowerCase() === q);
  const has = (labelId: string) => ids.every((id) => elements[id]?.labels?.includes(labelId));

  const submit = () => {
    if (!q) return;
    if (exact) actions.toggleLabel(ids, exact.id);
    else actions.createLabel(query, ids);
    setQuery('');
  };

  return (
    <div ref={ref} className="label-picker panel" role="dialog" aria-label={tr("Метки")} style={{ left: Math.min(x, window.innerWidth - 300), top: Math.min(y, window.innerHeight - 380) }}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="sr-only" htmlFor="label-query">{tr("Найти или создать метку")}</label>
        <input id="label-query" className="label-query" autoFocus value={query} placeholder={tr("Найти или создать метку")} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }} />
      </form>
      <ul className="label-list">
        {shown.map((l) => (
          <li key={l.id} className="label-row">
            <input type="checkbox" checked={has(l.id)} aria-label={tr('Метка {p0}', { p0: l.name })} onChange={() => actions.toggleLabel(ids, l.id)} />
            <button
              type="button"
              className="label-dot"
              aria-label={tr("Сменить цвет")}
              title={tr("Сменить цвет")}
              aria-expanded={coloring === l.id}
              style={{ background: labelTint(l.color).dot }}
              onClick={() => setColoring(coloring === l.id ? null : l.id)}
            />
            {renaming === l.id ? (
              <input
                className="label-rename"
                aria-label={tr("Новое название")}
                autoFocus
                defaultValue={l.name}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    actions.updateLabel(l.id, { name: e.currentTarget.value });
                    setRenaming(null);
                  }
                  if (e.key === 'Escape') setRenaming(null);
                }}
                onBlur={(e) => {
                  actions.updateLabel(l.id, { name: e.currentTarget.value });
                  setRenaming(null);
                }}
              />
            ) : (
              <span className="label-name" onDoubleClick={() => setRenaming(l.id)} title={tr("Двойной клик — переименовать")}>{l.name}</span>
            )}
            <span className="label-usage">{usage[l.id] ?? 0}</span>
            <button
              type="button"
              className="task-del"
              aria-label={tr('Удалить метку {p0}', { p0: l.name })}
              title={tr("Удалить метку отовсюду")}
              onClick={async () => {
                const ok = await confirmDialog({ title: tr('Удалить метку «{p0}»?', { p0: l.name }), message: tr('Она исчезнет со всех карточек ({p0}).', { p0: usage[l.id] ?? 0 }), confirm: tr('Удалить'), danger: true });
                if (ok) actions.deleteLabel(l.id);
              }}
            >
              ✕
            </button>
            {coloring === l.id && (
              <span className="label-colors" role="group" aria-label={tr('Цвет метки {p0}', { p0: l.name })}>
                {COLORS.map((c) => (
                  <button key={c} type="button" className={`pb-swatch${l.color === c ? ' on' : ''}`} style={{ background: `var(--label-${c}-fg)` }} aria-label={c} aria-pressed={l.color === c} onClick={() => actions.updateLabel(l.id, { color: c })} />
                ))}
                <CustomColors value={l.color} swatchClass="pb-swatch" onPreview={(hex) => actions.previewMany([l.id], { color: hex })} onPick={(hex) => actions.updateMany([l.id], { color: hex })} />
              </span>
            )}
          </li>
        ))}
        {q && !exact && (
          <li>
            <button type="button" className="menu-item" onClick={submit}>
              {tr('Создать метку «{p0}»', { p0: query.trim() })}
            </button>
          </li>
        )}
        {shown.length === 0 && !q && <li className="col-empty">{tr("Меток пока нет — введите название")}</li>}
      </ul>
    </div>
  );
}
