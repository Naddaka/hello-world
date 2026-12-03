import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { nanoid } from 'nanoid';
import { actions, useStore } from '../model/store';
import type { FileElement, MarkerColor, VideoMarker } from '../model/types';
import { media, useMediaSrc } from '../storage/media';
import { fileName, saveFile } from '../storage/files';
import { isTauri } from '../storage/repo';
import { DEFAULT_FPS, FRAME_RATES, canDropFrame, chooseFps, clock, frameMiddle, frameOf, sortMarkers, timecode, toFcpxml, toMarkersCsv, toPremiereXml, toResolveEdl, toYoutubeChapters, youtubeChapterProblems } from './markers';
import { shortcutKey } from '../ui/keys';
import { freeSpot } from '../canvas/placement';
import { confirmDialog } from '../ui/Confirm';
import { setPosterFromFrame } from './posters';
import { reviewTasksAsIs, reviewTasksWithAi } from '../ai/reviewAi';
import { tr } from '../i18n';

/** Which video or audio file is open for review. */
export const useReview = create<{ id: string | null }>(() => ({ id: null }));
export const openReview = (id: string) => useReview.setState({ id });

export const isReviewable = (e: { type: string; mime?: string }) => e.type === 'FILE' && /^(video|audio)\//.test(e.mime ?? '');

const COLORS: MarkerColor[] = ['blue', 'red', 'green', 'yellow', 'purple'];
const COLOR_LABELS: Record<MarkerColor, string> = { blue: tr('Синий'), red: tr('Красный'), green: tr('Зелёный'), yellow: tr('Жёлтый'), purple: tr('Фиолетовый') };

/** Path editing software should open: the original file if it was imported from disk, else the library copy (desktop only). */
async function mediaPath(file: FileElement): Promise<string | undefined> {
  if (file.sourcePath) return file.sourcePath;
  if (!isTauri()) return undefined;
  const { invoke } = await import('@tauri-apps/api/core');
  const dir = await invoke<string>('media_location');
  return `${dir}/${file.media.id}.${file.media.ext}`;
}

type ExportKind = 'edl' | 'premiere' | 'fcpxml' | 'csv' | 'youtube';

async function exportMarkers(file: FileElement, kind: ExportKind, duration: number, size: { w: number; h: number }) {
  const fps = file.fps ?? DEFAULT_FPS;
  const df = !!file.dropFrame && canDropFrame(fps);
  const markers = file.markers ?? [];
  const base = file.name.replace(/\.[^.]+$/, '') || tr('Видео');
  const clip = { name: file.name, duration, path: await mediaPath(file), width: size.w || undefined, height: size.h || undefined };
  switch (kind) {
    case 'edl':
      return saveFile(fileName(tr('{p0} — маркеры', { p0: base }), 'edl'), toResolveEdl(markers, fps, base, 1, df), 'text/plain', { name: 'EDL', extensions: ['edl'] });
    case 'premiere':
      return saveFile(fileName(tr('{p0} — ревью', { p0: base }), 'xml'), toPremiereXml(markers, fps, clip, df), 'application/xml', { name: 'XML', extensions: ['xml'] });
    case 'fcpxml':
      return saveFile(fileName(tr('{p0} — ревью', { p0: base }), 'fcpxml'), toFcpxml(markers, fps, clip, df), 'application/xml', { name: 'FCPXML', extensions: ['fcpxml'] });
    case 'csv':
      return saveFile(fileName(tr('{p0} — комментарии', { p0: base }), 'csv'), toMarkersCsv(markers, fps, df), 'text/csv', { name: 'CSV', extensions: ['csv'] });
    case 'youtube': {
      const problems = youtubeChapterProblems(markers, duration);
      if (problems.length && !(await confirmDialog({ title: tr('YouTube не покажет эти главы'), message: tr('Причина: {p0}. Нужно не меньше трёх глав, первая — с 0:00, каждая не короче 10 секунд.', { p0: problems.join('; ') }), confirm: tr('Сохранить всё равно') }))) return false;
      return saveFile(fileName(tr('{p0} — главы', { p0: base }), 'txt'), toYoutubeChapters(markers), 'text/plain', { name: tr('Текст'), extensions: ['txt'] });
    }
  }
}

/** Saves the current video frame as an image card next to the video. */
export async function grabFrame(file: FileElement, video: HTMLVideoElement): Promise<string | null> {
  if (!video.videoWidth) return null;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')!.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const tc = timecode(video.currentTime, file.fps ?? DEFAULT_FPS, !!file.dropFrame);
  const name = `${file.name.replace(/\.[^.]+$/, '')} ${tc.replace(/:/g, '-')}.png`;
  const info = await (await media()).importFile(new File([blob], name, { type: 'image/png' }));
  const width = 26;
  const spot = freeSpot(file.parentId!, file.x + file.width + 3, file.y, width, Math.ceil((width * video.videoHeight) / video.videoWidth) + 5);
  return actions.insert(
    { type: 'IMAGE', media: { id: info.id, ext: info.ext }, name, naturalWidth: video.videoWidth, naturalHeight: video.videoHeight, caption: `${file.name} · ${tc}`, showCaption: true },
    file.parentId!,
    spot.x,
    spot.y,
    width,
  );
}

function Review({ file }: { file: FileElement }) {
  const src = useMediaSrc(file.media);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [draft, setDraft] = useState('');
  const [color, setColor] = useState<MarkerColor>('blue');
  const [menu, setMenu] = useState(false);
  const [tasksMenu, setTasksMenu] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  const fps = file.fps ?? DEFAULT_FPS;
  const df = !!file.dropFrame && canDropFrame(fps);
  const tc = (seconds: number) => timecode(seconds, fps, df);
  const markers = sortMarkers(file.markers ?? []);
  const isVideo = file.mime.startsWith('video/');

  const setMarkers = (next: VideoMarker[]) => actions.update(file.id, { markers: next });

  // Frame rate: read from the file's container; if it does not say, measured from frames while playing.
  useEffect(() => {
    if (file.fps != null || !isVideo) return;
    let cancelled = false;
    const found = (raw: number, variable: boolean) => {
      if (cancelled || !Number.isFinite(raw) || raw < 1 || raw > 240) return;
      if (useStore.getState().elements[file.id]?.type === 'FILE' && (useStore.getState().elements[file.id] as FileElement).fps == null) {
        // Editing software works with standard rates: near ones are rounded to them.
        const { fps: chosen, rounded } = chooseFps(raw, variable);
        actions.setLive(file.id, { fps: chosen, fpsDetected: true, fpsVariable: variable, fpsRounded: rounded });
      }
    };
    const measure = () => {
      const v = video.current as (HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number }) | null;
      if (!v?.requestVideoFrameCallback) return;
      const times: number[] = [];
      const onFrame = (_now: number, meta: { mediaTime: number }) => {
        if (cancelled) return;
        if (!v.paused) times.push(meta.mediaTime);
        if (times.length < 16) v.requestVideoFrameCallback!(onFrame);
        else {
          // The shortest steady gap between presented frames is one frame.
          const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0).sort((a, b) => a - b);
          if (gaps.length) found(1 / gaps[Math.floor(gaps.length / 3)], gaps[gaps.length - 1] > gaps[0] * 1.5);
        }
      };
      v.requestVideoFrameCallback(onFrame);
    };
    if (isTauri()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<{ fps: number; variable: boolean } | null>('media_frame_rate', { file: `${file.media.id}.${file.media.ext}` }))
        .then((rate) => (rate ? found(rate.fps, rate.variable) : measure()))
        .catch(measure);
    } else measure();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, file.fps == null, src]);
  const seek = useCallback(
    (t: number) => {
      const v = video.current;
      if (!v) return;
      v.currentTime = Math.max(0, Math.min(t, v.duration || t));
      setTime(v.currentTime);
    },
    [],
  );
  const step = (frames: number) => {
    video.current?.pause();
    seek(frameMiddle(frameOf(video.current?.currentTime ?? 0, fps) + frames, fps));
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };
  const addMarker = () => {
    const v = video.current;
    const text = draft.trim();
    if (!v || !text) return;
    setMarkers([...(file.markers ?? []), { id: nanoid(8), time: Math.round(v.currentTime * 1000) / 1000, text, color, done: false }]);
    setDraft('');
  };
  const close = () => useReview.setState({ id: null });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('textarea, input, select');
      if (e.key === 'Escape') {
        e.preventDefault();
        if (menu || tasksMenu) {
          setMenu(false);
          setTasksMenu(false);
        } else if (typing) (e.target as HTMLElement).blur();
        else close();
        return;
      }
      if (typing) return;
      const t = video.current?.currentTime ?? 0;
      const k = shortcutKey(e);
      if (e.key === ' ') toggle();
      else if (e.key === 'ArrowLeft') step(e.shiftKey ? -Math.round(fps) : -1);
      else if (e.key === 'ArrowRight') step(e.shiftKey ? Math.round(fps) : 1);
      else if (k === 'm') {
        video.current?.pause();
        input.current?.focus();
      } else if (k === '[') {
        const prev = [...markers].reverse().find((m) => m.time < t - 0.01);
        if (prev) seek(prev.time);
      } else if (k === ']') {
        const next = markers.find((m) => m.time > t + 0.01);
        if (next) seek(next.time);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const shown = hideDone ? markers.filter((m) => !m.done) : markers;
  const open = markers.filter((m) => !m.done).length;
  const size = { w: video.current?.videoWidth ?? 0, h: video.current?.videoHeight ?? 0 };

  return (
    <div className="doc-overlay vr-overlay" role="dialog" aria-label={tr('Ревью: {p0}', { p0: file.name })}>
      <header className="doc-head" data-tauri-drag-region>
        <button type="button" className="link-btn" onClick={close}>
          {tr("← К доске")}
        </button>
        <span className="vr-title">{file.name}</span>
        <span className="doc-count" style={{ marginLeft: 'auto' }}>
          {markers.length ? tr('{p0} комм. · открыто {p1}', { p0: markers.length, p1: open }) : tr('Комментариев пока нет')}
        </span>
        <label className="sp-check">
          {tr("Кадров/с")}
          <select
            className="sp-select"
            value={fps}
            title={
              file.fpsVariable
                ? tr('У файла переменная частота кадров: взята ближайшая стандартная, с которой работают монтажные программы')
                : file.fpsRounded
                  ? tr('Частота файла чуть отличается от стандартной (например, у записи экрана) — взята стандартная')
                  : file.fpsDetected
                  ? tr('Определено по файлу')
                  : file.fps == null
                    ? tr('Не определено — выберите частоту')
                    : tr('Выбрано вручную')
            }
            onChange={(e) => actions.update(file.id, { fps: Number(e.target.value), fpsDetected: false, fpsVariable: false, fpsRounded: false })}
          >
            {[...new Set([...FRAME_RATES, fps])]
              .sort((a, b) => a - b)
              .map((r) => (
                <option key={r} value={r}>
                  {r}
                  {file.fpsDetected && r === fps ? (file.fpsVariable ? ' — переменная частота' : file.fpsRounded ? ' (≈ по файлу)' : tr(' (по файлу)')) : ''}
                </option>
              ))}
          </select>
        </label>
        {canDropFrame(fps) && (
          <label className="sp-check" title={tr("Drop-frame: таймкод с «;», идёт вровень с часами")}>
            <input type="checkbox" checked={df} onChange={(e) => actions.update(file.id, { dropFrame: e.target.checked })} />
            DF
          </label>
        )}
        {isVideo && (
          <button
            type="button"
            className="ibtn wide"
            title={tr("Показывать этот кадр на карточке видео, пока оно не запущено")}
            onClick={async () => {
              if (!video.current) return;
              video.current.pause();
              const ok = await setPosterFromFrame(file, video.current);
              actions.showToast(ok ? tr('Обложка — кадр {p0}', { p0: tc(video.current.currentTime) }) : tr('Не удалось взять кадр'));
            }}
          >
            {tr("Кадр на обложку")}
          </button>
        )}
        {isVideo && (
          <button
            type="button"
            className="ibtn wide"
            title={tr("Сохранить текущий кадр картинкой на доске")}
            onClick={async () => {
              if (!video.current) return;
              video.current.pause();
              const id = await grabFrame(file, video.current);
              actions.showToast(id ? tr('Стоп-кадр {p0} добавлен на доску', { p0: tc(video.current.currentTime) }) : tr('Не удалось взять кадр'));
            }}
          >
            {tr("Стоп-кадр в карточку")}
          </button>
        )}
        <div style={{ position: 'relative' }}>
          <button type="button" className="ibtn wide" aria-expanded={tasksMenu} disabled={!markers.length} onClick={() => { setMenu(false); setTasksMenu(!tasksMenu); }}>
            {tr("В задачи ▾")}
          </button>
          {tasksMenu && (
            <div className="popover panel" style={{ left: 'auto', right: 0, width: 290 }} role="menu">
              <button
                type="button"
                role="menuitem"
                className="menu-item menu-item-2"
                onClick={() => {
                  setTasksMenu(false);
                  reviewTasksAsIs(file, markers, tc);
                }}
              >
                <span>{tr("Список задач как есть")}</span>
                <small>{tr("Каждый комментарий — задача с таймкодом, на доске рядом с видео")}</small>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item menu-item-2"
                onClick={() => {
                  setTasksMenu(false);
                  video.current?.pause();
                  reviewTasksWithAi(file, markers, tc);
                }}
              >
                <span>{tr("Список правок с ИИ")}</span>
                <small>{tr("Объединит комментарии об одном и том же и сформулирует как действия")}</small>
              </button>
            </div>
          )}
        </div>
        <div style={{ position: 'relative' }}>
          <button type="button" className="btn-accent" aria-expanded={menu} disabled={!markers.length} onClick={() => { setTasksMenu(false); setMenu(!menu); }}>
            {tr("Экспорт маркеров")}
          </button>
          {menu && (
            <div className="popover panel" style={{ left: 'auto', right: 0, width: 270 }} role="menu">
              {(
                [
                  ['edl', 'DaVinci Resolve (EDL)', 'Timeline → Import → Timeline Markers from EDL'],
                  ['premiere', 'Premiere Pro (XML)', tr('Файл → Импорт: секвенция с маркерами')],
                  ['fcpxml', 'Final Cut Pro (FCPXML)', tr('Проект с маркерами; открытые — как задачи')],
                  ['csv', tr('Таблица (CSV)'), tr('Таймкод, комментарий, отметка')],
                  ['youtube', tr('Главы YouTube'), tr('Для описания ролика')],
                ] as const
              ).map(([kind, label, hint]) => (
                <button
                  key={kind}
                  type="button"
                  role="menuitem"
                  className="menu-item menu-item-2"
                  onClick={() => {
                    setMenu(false);
                    void exportMarkers(file, kind, duration, size);
                  }}
                >
                  <span>{label}</span>
                  <small>
                    {hint}
                    {(kind === 'premiere' || kind === 'fcpxml') && !file.sourcePath ? tr('. Ссылается на копию в медиатеке Zadum — в монтажке перелинкуйте на оригинал') : ''}
                  </small>
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      <div className="vr-body">
        <div className="vr-main">
          <div className="vr-stage">
            {src &&
              (isVideo ? (
                <video
                  ref={video}
                  className="vr-video"
                  src={src}
                  crossOrigin="anonymous"
                  preload="auto"
                  onClick={toggle}
                  onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                  onSeeked={(e) => setTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                />
              ) : (
                <audio
                  ref={video as unknown as React.RefObject<HTMLAudioElement>}
                  src={src}
                  preload="auto"
                  onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                  onSeeked={(e) => setTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                />
              ))}
          </div>
          <div className="vr-controls">
            <button type="button" className="ibtn" aria-label={tr("Кадр назад (←)")} title={tr("Кадр назад (←)")} onClick={() => step(-1)}>
              ⏮
            </button>
            <button type="button" className="ibtn vr-play" aria-label={playing ? 'Пауза (пробел)' : tr('Воспроизвести (пробел)')} onClick={toggle}>
              {playing ? '❚❚' : '▶'}
            </button>
            <button type="button" className="ibtn" aria-label={tr("Кадр вперёд (→)")} title={tr("Кадр вперёд (→)")} onClick={() => step(1)}>
              ⏭
            </button>
            <span className="vr-tc" aria-live="off">
              {tc(time)}
            </span>
            <div
              className="vr-timeline"
              role="slider"
              aria-label={tr("Позиция")}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(time)}
              tabIndex={0}
              onPointerDown={(e) => {
                const bar = e.currentTarget;
                const at = (x: number) => {
                  const r = bar.getBoundingClientRect();
                  seek(((x - r.left) / r.width) * duration);
                };
                at(e.clientX);
                const move = (ev: PointerEvent) => at(ev.clientX);
                const up = () => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
              }}
            >
              <div className="vr-progress" style={{ width: duration ? `${(time / duration) * 100}%` : 0 }} />
              {duration > 0 &&
                markers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`vr-pin c-${m.color}${m.done ? ' done' : ''}`}
                    style={{ left: `${(m.time / duration) * 100}%` }}
                    title={`${tc(m.time)} — ${m.text}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      seek(m.time);
                    }}
                  />
                ))}
            </div>
            <span className="vr-tc muted">{tc(duration)}</span>
          </div>
          <p className="vr-keys">{tr("Пробел — пуск/пауза · ← → — кадр (с Shift — секунда) · M — комментарий · [ ] — к соседнему комментарию")}</p>
        </div>
        <aside className="vr-side" aria-label={tr("Комментарии")}>
          <form
            className="vr-new"
            onSubmit={(e) => {
              e.preventDefault();
              addMarker();
            }}
          >
            <div className="vr-new-head">
              <span>{tr('Комментарий на {p0}', { p0: tc(time) })}</span>
              <span className="vr-colors" role="radiogroup" aria-label={tr("Цвет маркера")}>
                {COLORS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={COLOR_LABELS[c]} className={`vr-dot c-${c}${c === color ? ' on' : ''}`} onClick={() => setColor(c)} />
                ))}
              </span>
            </div>
            <textarea
              ref={input}
              rows={2}
              value={draft}
              placeholder={tr("Что поправить в этом месте… (Enter — добавить)")}
              onFocus={() => video.current?.pause()}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  addMarker();
                }
              }}
            />
          </form>
          <label className="vr-filter">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> {tr('Скрыть исправленные')}
          </label>
          <ol className="vr-list">
            {shown.map((m) => (
              <li key={m.id} className={`vr-item${m.done ? ' done' : ''}${Math.abs(m.time - time) < 0.5 / fps + 0.02 ? ' current' : ''}`}>
                <button type="button" className={`vr-time c-${m.color}`} onClick={() => seek(m.time)} title={tr("Перейти")}>
                  {clock(m.time)}
                  <small>{tc(m.time)}</small>
                </button>
                <textarea
                  key={`${m.id}:${m.text}`}
                  className="vr-text"
                  aria-label={tr('Комментарий на {p0}', { p0: tc(m.time) })}
                  defaultValue={m.text}
                  rows={Math.min(4, m.text.split('\n').length + Math.floor(m.text.length / 40))}
                  onBlur={(e) => e.target.value.trim() !== m.text && setMarkers((file.markers ?? []).map((x) => (x.id === m.id ? { ...x, text: e.target.value.trim() } : x)))}
                />
                <span className="vr-item-actions">
                  <label title={tr("Исправлено")}>
                    <input type="checkbox" checked={m.done} onChange={(e) => setMarkers((file.markers ?? []).map((x) => (x.id === m.id ? { ...x, done: e.target.checked } : x)))} />
                    <span className="sr-only">{tr("Исправлено")}</span>
                  </label>
                  <button type="button" className="ibtn sp-bd-del" aria-label={tr("Удалить комментарий")} onClick={() => setMarkers((file.markers ?? []).filter((x) => x.id !== m.id))}>
                    ✕
                  </button>
                </span>
              </li>
            ))}
            {!shown.length && <li className="col-empty">{markers.length ? 'Всё исправлено' : tr('Поставьте видео на паузу в нужном месте и напишите комментарий')}</li>}
          </ol>
        </aside>
      </div>
    </div>
  );
}

export function VideoReviewOverlay() {
  const id = useReview((s) => s.id);
  const file = useStore((s) => (id ? s.elements[id] : undefined));
  if (!file || file.type !== 'FILE') return null;
  return <Review key={file.id} file={file} />;
}
