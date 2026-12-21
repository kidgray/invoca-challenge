import { BreakpointObserver } from '@angular/cdk/layout';
import { AsyncPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { map } from 'rxjs';
import { KpiHeader } from '../../components/kpi-header/kpi-header';
import { SourceTable } from '../../components/source-table/source-table';
import { DashboardDataService } from '../../services/dashboard-data.service';

@Component({
  selector: 'app-dashboard-page',
  imports: [AsyncPipe, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, KpiHeader, SourceTable],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
})
export class DashboardPage {
  protected readonly data = inject(DashboardDataService);
  protected readonly outcomes$ = this.data.outcomes$;

  // design §2.1: the filter sidebar exists only from 1024 px; below that it becomes a drawer.
  protected readonly isDesktop$ = inject(BreakpointObserver)
    .observe('(min-width: 1024px)')
    .pipe(map((state) => state.matches));
}
