import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as ReportView from './report.ts';

let V: typeof ReportView;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  V = await import('./report.ts');
});

describe('rapport envoyé au clinicien', () => {
  it('garde les amplitudes et les questionnaires du résumé partagé (le document distant est remplacé)', async () => {
    const ts = Date.now() - 86400000;
    const p = {
      name: 'X',
      romLog: [{ test: 'sh_flex', side: 'L', deg: 100, ts }],
      promLog: [{ id: 'nprs', ts, score: 0 }],
      reportLog: [{ ts, fields: { pain: 0 }, pdfName: 'a.pdf' }],
    };
    const s = await V.reportShareSummary(p as never, []);
    expect(s['rom']).toMatchObject([{ t: 'sh_flex', s: 'L', l: 100 }]);
    expect(s['prom']).toMatchObject([{ id: 'nprs', last: 0 }]);
    expect(s['report']).toMatchObject({ fields: { pain: 0 }, n: 1 });
  });
});
