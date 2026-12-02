import { beforeEach, describe, expect, it } from 'vitest';
import type { ZElement } from '../model/types';
import { MAX_PINS, inTrash, movePin, normalize, pin, togglePin, unpin, usePins, visiblePins } from './pins';
import { destination } from './PinBar';

const board = (id: string, parentId: string | null, title: string, section = 'CANVAS') =>
  ({ id, type: 'BOARD', parentId, section, title, color: 'blue', x: 0, y: 0, z: 0, width: 8, createdAt: 0, updatedAt: 0 }) as unknown as ZElement;

beforeEach(() => {
  localStorage.clear();
  usePins.setState({ ids: [] });
});

describe('pinned boards', () => {
  it('keeps text ids only, each once, and no more than the limit', () => {
    expect(normalize(['a', 'a', 3, '', 'b', null])).toEqual(['a', 'b']);
    expect(normalize('nope')).toEqual([]);
    expect(normalize(Array.from({ length: MAX_PINS + 5 }, (_, i) => `x${i}`))).toHaveLength(MAX_PINS);
  });

  it('never pins the home board: it is always in the breadcrumbs', () => {
    pin('home');
    togglePin('home');
    expect(usePins.getState().ids).toEqual([]);
  });

  it('pins, unpins and toggles, and remembers on this device', () => {
    pin('a');
    pin('b');
    pin('a');
    expect(usePins.getState().ids).toEqual(['a', 'b']);
    expect(JSON.parse(localStorage.getItem('zadum.pins')!)).toEqual(['a', 'b']);
    unpin('a');
    togglePin('c');
    togglePin('c');
    expect(usePins.getState().ids).toEqual(['b']);
  });

  it('moves a pin to another place in the list', () => {
    for (const id of ['a', 'b', 'c', 'd']) pin(id);
    movePin(3, 0);
    expect(usePins.getState().ids).toEqual(['d', 'a', 'b', 'c']);
    movePin(0, 0);
    movePin(0, 9);
    expect(usePins.getState().ids).toEqual(['d', 'a', 'b', 'c']);
  });

  it('shows only boards that exist and are not in the trash, in order', () => {
    const elements: Record<string, ZElement> = {
      home: board('home', null, 'Главная'),
      p: board('p', 'home', 'Проект'),
      t: board('t', 'home', 'В корзине', 'TRASH'),
      inner: board('inner', 't', 'Внутри корзины'),
      note: { id: 'note', type: 'CARD', parentId: 'home', section: 'CANVAS' } as unknown as ZElement,
    };
    expect(visiblePins(elements, ['p', 't', 'gone', 'note', 'inner', 'home']).map((b) => b.id)).toEqual(['p']);
    expect(inTrash(elements, 'inner')).toBe(true);
    expect(inTrash(elements, 'p')).toBe(false);
  });
});

describe('dropping a chip', () => {
  it('lands before or after the chip under the pointer, whichever way it moves', () => {
    const ids = ['A', 'B', 'C'];
    // Forward: A after C.
    expect(destination(ids, 0, 'C', true)).toBe(2);
    // Forward: A before B stays where it is.
    expect(destination(ids, 0, 'B', false)).toBe(0);
    // Backward: C before A.
    expect(destination(ids, 2, 'A', false)).toBe(0);
    // Backward: C after A.
    expect(destination(ids, 2, 'A', true)).toBe(1);
  });
});
