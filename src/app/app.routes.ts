import { Routes } from '@angular/router';

// Application route table: load the map at the root path and redirect unknown paths there.
export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./features/map-view/map-view').then(({ MapView }) => MapView),
  },
  { path: '**', redirectTo: '' },
];
