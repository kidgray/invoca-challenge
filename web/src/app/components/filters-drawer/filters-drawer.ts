import { AsyncPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { convertToParamMap } from '@angular/router';
import type { MetaDto } from '@contracts/api.js';
import { BehaviorSubject } from 'rxjs';
import { parseDashboardQuery, type DashboardQuery } from '../../services/dashboard-query';
import { FiltersPanel } from '../filters-panel/filters-panel';

export interface FiltersDrawerData {
  query: DashboardQuery;
  meta: MetaDto | null;
  browserTz: string;
}

/**
 * Narrow-screen filter drawer (design §2.1). A dialog supplies focus trapping, Escape to close and focus
 * return. Edits go to a draft and reach the page only when Apply closes the dialog with it.
 */
@Component({
  selector: 'app-filters-drawer',
  imports: [AsyncPipe, FiltersPanel, MatButtonModule, MatDialogModule, MatIconModule],
  templateUrl: './filters-drawer.html',
  styleUrl: './filters-drawer.scss',
})
export class FiltersDrawer {
  private readonly dialogRef = inject<MatDialogRef<FiltersDrawer, DashboardQuery>>(MatDialogRef);
  private readonly data = inject<FiltersDrawerData>(MAT_DIALOG_DATA);

  protected readonly meta = this.data.meta;
  protected readonly browserTz = this.data.browserTz;
  protected readonly draft$ = new BehaviorSubject<DashboardQuery>(this.data.query);

  protected clear(): void {
    this.draft$.next(parseDashboardQuery(convertToParamMap({}), this.browserTz));
  }

  // Not the mat-dialog-close attribute: with no value it closes with '' rather than undefined.
  protected dismiss(): void {
    this.dialogRef.close();
  }

  protected apply(): void {
    this.dialogRef.close(this.draft$.value);
  }
}
