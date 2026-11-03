import { Component } from '@angular/core';
import { MapView } from '../map-view/map-view';
import { SVGViewer } from '../../shared/components/svg-viewer/svg-viewer';
import { Checkbox } from '../../shared/components/checkbox/checkbox';

@Component({
  imports: [
    MapView,
    SVGViewer,
    Checkbox
  ],
  selector: 'app-dashboard',
  styleUrl: './dashboard.scss',
  templateUrl: './dashboard.html',
})
export class Dashboard {
  public FILTERS = [
    {
      label: "network",
      checked: 0,
      childs: [
        {
          label: "gps",
          checked: false
        },
        {
          label: "starlink",
          checked: false
        },
      ]
    },
    {
      label: "object type",
      checked: 0,
      childs: [
        {
          label: "payload",
          checked: false
        },
        {
          label: "debris",
          checked: false
        },
        {
          label: "unknown",
          checked: false
        },
      ]
    },
    {
      label: "altitude",
      checked: 0,
      childs: []
    },
  ]
}
