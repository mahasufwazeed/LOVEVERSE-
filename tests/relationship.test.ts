import { localDay, milestone, timeline, validDay } from '../lib/story';

describe('Our Story', () => {
  it('uses the calendar date on the device', () => {
    expect(localDay(new Date(2026, 0, 1, 0, 1))).toBe('2026-01-01');
  });

  it.each(['2026-02-29', '2026-04-31', '2026-13-10', '2026-1-1', '2030-01-01', ''])(
    'rejects invalid or future dates like %s',
    (value) => {
      expect(validDay(value, '2026-12-31')).toBe(false);
      expect(milestone(value, '2026-12-31')).toBeNull();
    }
  );

  it('counts days from zero and celebrates the next year', () => {
    expect(milestone('2024-01-01', '2024-01-01')).toEqual({ days: 0, remaining: 366 });
    expect(milestone('2024-01-01', '2025-01-01')).toEqual({ days: 366, remaining: 0 });
    expect(milestone('2024-01-01', '2025-01-02')?.remaining).toBe(364);
  });

  it('observes February 29 on February 28 only in non-leap years', () => {
    expect(milestone('2024-02-29', '2025-02-28')?.remaining).toBe(0);
    expect(milestone('2024-02-29', '2028-02-28')?.remaining).toBe(1);
  });

  it('orders by event date then creation time without modifying the source', () => {
    const first = {
      id: 'a',
      title: 'Beach',
      memoryDate: '2025-01-01',
      createdAt: '2026-01-01',
      creatorId: 'me',
      coupleId: 'us',
    };
    const second = {
      ...first,
      id: 'b',
      title: 'Trip',
      description: 'In Chennai',
      createdAt: '2026-02-01',
    };
    const third = { ...first, id: 'c', title: 'Home', memoryDate: '2025-12-31' };
    const rows = [first, second, third];
    expect(timeline(rows)).toEqual([third, second, first]);
    expect(timeline(rows, ' chENNAI ')).toEqual([second]);
    expect(timeline(rows, 'beach')).toEqual([first]);
    expect(timeline(rows, '2025-12')).toEqual([third]);
    expect(rows[0]).toBe(first);
  });
});
