// APK : les rappels sont replanifiés dès que la séance du jour est enregistrée.
import { beforeAll, expect, it, vi } from 'vitest';
import { state } from '../app-state.ts';
import type * as CalendarView from './calendar.ts';

const native = vi.hoisted(() => ({ plans: [] as { schedule: { at: Date } }[][] }));
vi.mock('../../platform/files.ts', async (orig) => ({
  ...(await orig<object>()),
  isNative: () => true,
  cap: async () => ({
    LocalNotifications: {
      getPending: async () => ({ notifications: [] }),
      cancel: async () => undefined,
      requestPermissions: async () => ({ display: 'granted' }),
      schedule: async (o: { notifications: { schedule: { at: Date } }[] }) => void native.plans.push(o.notifications),
    },
  }),
}));

const mem = new Map<string, string>();
let C: typeof CalendarView;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  C = await import('./calendar.ts');
});

it('séance enregistrée : le rappel du soir est annulé, une seule replanification', async () => {
  vi.useFakeTimers({ now: new Date(2026, 10, 16, 10), toFake: ['Date'] });
  try {
    const prof = { days: [1, 3], remind: { on: true, time: '18:00' } };
    state.data = { profile: prof as never, sessions: [], journal: [] };
    const first = (): number => native.plans.at(-1)![0]!.schedule.at.getDate();
    const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
    C.refreshReminders(prof);
    await flush();
    expect(first()).toBe(16);
    state.data.sessions.push({ id: 's', date: Date.now(), items: [{ id: 'squat', sets: [] }] });
    C.refreshReminders(prof);
    C.refreshReminders(prof);
    await flush();
    expect(first()).toBe(18);
    expect(native.plans).toHaveLength(2);
  } finally {
    vi.useRealTimers();
    state.data = null;
  }
});
