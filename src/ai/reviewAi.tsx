import { useState } from 'react';
import { nanoid } from 'nanoid';
import { actions, useStore } from '../model/store';
import { DEFAULT_WIDTH, type FileElement, type TaskItem, type VideoMarker } from '../model/types';
import { freeSpot } from '../canvas/placement';
import { openAiJob } from './AiDialog';
import { checkTasks, tasksRequest, type TaskProposal } from './boardPrompts';
import { tr } from '../i18n';

/**
 * Video review comments as a to-do list on the board: either as they are
 * (one task per comment, with its timecode), or rewritten by AI into a list
 * of edits for the editor, with comments about the same thing merged.
 */

const item = (text: string, done = false): TaskItem => ({ id: nanoid(8), text, done, due: null, indent: 0 });

/** Puts a task list next to the video's card; returns its id. */
export function placeTasks(file: FileElement, title: string, items: TaskItem[]): string {
  const parentId = file.parentId ?? useStore.getState().boardId;
  const inColumn = useStore.getState().elements[parentId]?.type === 'COLUMN';
  if (inColumn) return actions.insert({ type: 'TASK_LIST', title, showTitle: true, items }, parentId, 0, 0);
  const spot = freeSpot(parentId, file.x + file.width + 3, file.y, DEFAULT_WIDTH.TASK_LIST, items.length * 4 + 6);
  return actions.insert({ type: 'TASK_LIST', title, showTitle: true, items }, parentId, spot.x, spot.y);
}

/** One task per comment: "00:01:23:10 — text"; comments marked as done stay ticked. */
export function markersAsTasks(markers: VideoMarker[], tc: (seconds: number) => string): TaskItem[] {
  return markers.filter((m) => m.text.trim()).map((m) => item(`${tc(m.time)} — ${m.text.trim().replace(/\s+/g, ' ')}`, m.done));
}

/** The comments as the model reads them, one per line. */
export function markersForModel(markers: VideoMarker[], tc: (seconds: number) => string): string {
  return markers
    .filter((m) => m.text.trim())
    .map((m) => tr('{p0}{p1} — {p2}', { p0: tc(m.time), p1: m.done ? ' (уже сделано)' : '', p2: m.text.trim().replace(/\s+/g, ' ') }))
    .join('\n');
}

export function reviewTasksAsIs(file: FileElement, markers: VideoMarker[], tc: (seconds: number) => string) {
  const items = markersAsTasks(markers, tc);
  if (!items.length) return actions.showToast(tr('В комментариях нет текста'));
  placeTasks(file, tr('Правки: {p0}', { p0: file.name }), items);
  actions.showToast(tr('Список задач ({p0}) добавлен на доску рядом с видео', { p0: items.length }));
}

export function reviewTasksWithAi(file: FileElement, markers: VideoMarker[], tc: (seconds: number) => string) {
  const open = markers.filter((m) => m.text.trim());
  if (!open.length) return actions.showToast(tr('В комментариях нет текста'));
  const known = new Set(open.map((m) => tc(m.time)));
  openAiJob<{ tasks: TaskProposal[] }>({
    title: tr('Комментарии → список правок'),
    sends: tr('комментарии к «{p0}» с таймкодами ({p1}); само видео не отправляется', { p0: file.name, p1: open.length }),
    request: tasksRequest(file.name, markersForModel(markers, tc)),
    wide: true,
    Result: ({ answer, close }) => <TasksResult file={file} tasks={checkTasks(answer.data?.tasks, known)} close={close} />,
  });
}

function TasksResult({ file, tasks, close }: { file: FileElement; tasks: TaskProposal[]; close: () => void }) {
  const [picked, setPicked] = useState(() => new Set(tasks.map((_, i) => i)));
  if (!tasks.length) {
    return (
      <>
        <p>{tr("Модель не нашла в комментариях того, что нужно сделать.")}</p>
        <footer className="modal-foot"><button type="button" className="btn-accent" onClick={close}>{tr("Закрыть")}</button></footer>
      </>
    );
  }
  return (
    <>
      <p>{tr('Правок: {p0}. Отметьте, что взять в список задач. Он появится на доске рядом с видео.', { p0: tasks.length })}</p>
      <ul className="ai-check-list" aria-label={tr("Предложенные правки")}>
        {tasks.map((t, i) => (
          <li key={i}>
            <input
              type="checkbox"
              id={`ai-task-${i}`}
              checked={picked.has(i)}
              onChange={() => setPicked((prev) => {
                const next = new Set(prev);
                if (next.has(i)) next.delete(i);
                else next.add(i);
                return next;
              })}
            />
            <label htmlFor={`ai-task-${i}`} className="grow">
              {t.text}
              {t.timecodes.length > 0 && <span className="sub"> · {t.timecodes.join(', ')}</span>}
            </label>
          </li>
        ))}
      </ul>
      <footer className="modal-foot">
        <button type="button" className="ibtn wide" onClick={close}>{tr("Не создавать")}</button>
        <button
          type="button"
          className="btn-accent"
          disabled={!picked.size}
          onClick={() => {
            const live = useStore.getState().elements[file.id];
            const items = tasks.filter((_, i) => picked.has(i)).map((t) => item(t.timecodes.length ? `${t.timecodes.join(', ')} — ${t.text}` : t.text));
            placeTasks(live?.type === 'FILE' ? live : file, tr('Правки: {p0}', { p0: file.name }), items);
            actions.showToast(tr('Список правок ({p0}) добавлен на доску рядом с видео', { p0: items.length }));
            close();
          }}
        >
          {tr('Создать список задач ({p0})', { p0: picked.size })}
        </button>
      </footer>
    </>
  );
}
