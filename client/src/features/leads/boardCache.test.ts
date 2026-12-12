import { describe, expect, it } from 'vitest';
import { addToColumn, removeFromColumn, type BoardData } from './boardCache';
import { makeLead } from '../../test/leadFixtures';

const column = (...ids: string[]): BoardData => ({
  pageParams: [1],
  pages: [
    {
      data: ids.map((id) => makeLead({ id })),
      meta: { page: 1, limit: 10, total: ids.length + 5, totalPages: 1 },
    },
  ],
});

describe('board cache helpers', () => {
  it('removing takes the card out and lowers the count by one', () => {
    const out = removeFromColumn(column('a', 'b'), 'a')!;
    expect(out.pages[0]!.data.map((l) => l.id)).toEqual(['b']);
    expect(out.pages[0]!.meta.total).toBe(6);
  });
  it('removing a card that is not loaded changes nothing (same object)', () => {
    const data = column('a');
    expect(removeFromColumn(data, 'zzz')).toBe(data);
    expect(removeFromColumn(undefined, 'a')).toBeUndefined();
  });
  it('adding puts the card on top with the new status and version, no allowed moves yet, and raises the count', () => {
    const lead = makeLead({
      id: 'm',
      status: 'new',
      version: 3,
      allowedTransitions: ['contacted', 'lost'],
    });
    const out = addToColumn(column('x'), lead, 'contacted')!;
    expect(out.pages[0]!.data[0]).toMatchObject({
      id: 'm',
      status: 'contacted',
      version: 4,
      allowedTransitions: [],
    });
    expect(out.pages[0]!.meta.total).toBe(7);
    expect(lead.status).toBe('new'); // the original object is untouched
  });
  it('does not mutate its input', () => {
    const data = column('a');
    const before = JSON.stringify(data);
    removeFromColumn(data, 'a');
    addToColumn(data, makeLead({ id: 'n' }), 'won');
    expect(JSON.stringify(data)).toBe(before);
  });
});
