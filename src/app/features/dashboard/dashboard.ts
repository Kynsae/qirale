import { Component, inject } from '@angular/core';
import { MapView } from '../map-view/map-view';
import { SVGViewer } from '../../shared/components/svg-viewer/svg-viewer';
import { Checkbox } from '../../shared/components/checkbox/checkbox';
import { SearchPanel } from '../search-panel/search-panel';

@Component({
  imports: [
    MapView,
    SVGViewer,
    Checkbox,
    SearchPanel
  ],
  selector: 'app-dashboard',
  styleUrl: './dashboard.scss',
  templateUrl: './dashboard.html',
})
export class Dashboard {
  
}
