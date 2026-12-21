import { TestBed } from '@angular/core/testing';
import { DashboardPage } from './dashboard-page';

describe('DashboardPage', () => {
  it('renders the page heading', async () => {
    const fixture = TestBed.createComponent(DashboardPage);
    await fixture.whenStable();
    const h1: HTMLElement = fixture.nativeElement.querySelector('h1');
    expect(h1.textContent).toContain('Call insights dashboard');
  });
});
