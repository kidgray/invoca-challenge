import { TestBed } from '@angular/core/testing';
import type { ResponseMeta } from '@contracts/api.js';
import { ReplayControl } from './replay-control';

const meta = (over: Partial<ResponseMeta> = {}): ResponseMeta => ({
  asOf: '2026-10-29T18:03:00.000Z', dataNow: '2026-10-29T18:03:00.000Z', replayEpoch: 3, seq: 10,
  provisionalFrom: '2026-10-26T18:03:00.000Z', replayState: 'replaying', ...over,
});

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(ReplayControl);
  fixture.componentRef.setInput('tz', 'America/New_York');
  fixture.componentRef.setInput('connection', 'live');
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return fixture;
}
const text = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent!.replace(/\s+/g, ' ');

describe('ReplayControl', () => {
  it('shows the replaying status in the selected timezone', () => {
    expect(text(render({ meta: meta() }))).toContain('Replaying · as of Oct 29, 14:03 · 60×');
  });

  it('uses the speed input', () => {
    expect(text(render({ meta: meta(), speed: 30 }))).toContain('· 30×');
  });

  it('shows late outcomes once asOf runs past the last call', () => {
    const m = meta({ asOf: '2026-10-31T18:03:00.000Z', dataNow: '2026-10-30T02:22:51.000Z' });
    expect(text(render({ meta: m }))).toContain('Replaying late outcomes · calls through Oct 29, 22:22');
  });

  it('shows the finished status', () => {
    const m = meta({ replayState: 'finished', asOf: '2026-11-01T13:33:15.000Z', dataNow: '2026-10-30T02:22:51.000Z' });
    expect(text(render({ meta: m }))).toContain('Replay finished · calls through Oct 29, 22:22');
  });

  it('exposes the test id and the epoch on the host', () => {
    const el: HTMLElement = render({ meta: meta() }).nativeElement;
    expect(el.getAttribute('data-testid')).toBe('replay-control');
    expect(el.getAttribute('data-replay-epoch')).toBe('3');
  });

  it('has no epoch attribute before the first meta', () => {
    expect(render({ meta: null }).nativeElement.hasAttribute('data-replay-epoch')).toBe(false);
  });

  it.each([['live', 'Live'], ['reconnecting', 'Reconnecting'], ['offline', 'Offline']])('connection %s reads %s', (c, label) => {
    expect(text(render({ meta: meta(), connection: c }))).toContain(label);
  });

  it('emits reload on click and disables the button while busy', () => {
    const fixture = render({ meta: meta() });
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.textContent).toContain('RELOAD DATA SET');
    let emitted = 0;
    fixture.componentInstance.reload.subscribe(() => emitted++);
    button.click();
    expect(emitted).toBe(1);
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
  });
});
