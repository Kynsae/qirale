import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MapAssetsService } from './services/map-assets';
import { MapRenderer } from './engine/webgl/map-renderer';
import type { MapViewMode } from './models/map-view-mode';
import { SatellitesManager } from '../../core/services/satellites-manager';
import { SatellitePositionService } from './services/satellite-position';

@Component({
  selector: 'app-map-view',
  styleUrl: './map-view.scss',
  templateUrl: './map-view.html',
})
export class MapView implements AfterViewInit, OnDestroy {
  private readonly mapAssets = inject(MapAssetsService);
  private readonly satellitesManager = inject(SatellitesManager);
  private readonly satellitePositions = inject(SatellitePositionService);
  protected readonly mode = signal<MapViewMode>('globe');
  protected readonly dayNightEnabled = signal(false);
  protected readonly status = signal('Loading map data…');

  private readonly mapCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('mapCanvas');
  private renderer?: MapRenderer;

  constructor() {
    effect(() => this.satellitePositions.setCatalog(this.satellitesManager.satellites()));
    effect(() => this.satellitePositions.setSelection(this.satellitesManager.searchResults()));
    effect(() => {
      const positions = this.satellitePositions.positions();
      this.renderer?.setSatellitePositions(positions);
    });
    effect(() => {
      const selectedOrbit = this.satellitePositions.selectedOrbit();
      this.renderer?.setSelectedOrbit(selectedOrbit);
    });
    effect(() => {
      const activeCatalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();
      this.renderer?.setActiveSatelliteCatalogIndex(activeCatalogIndex);
    });
  }

  ngAfterViewInit(): void {
    try {
      this.renderer = new MapRenderer(
        this.mapCanvas().nativeElement,
        (message) => {
          this.status.set(message);
        },
        (catalogIndex) => {
          if (catalogIndex === null) {
            this.satellitePositions.clearSelectedSatellite();
            return;
          }

          const satellite = this.satellitesManager.satellites()[catalogIndex];
          this.satellitePositions.selectSatellite(catalogIndex);
          if (satellite) console.log('Satellite clicked:', satellite);
        },
      );
      this.renderer.setSatellitePositions(this.satellitePositions.positions());
      this.renderer.setSelectedOrbit(this.satellitePositions.selectedOrbit());
      this.renderer.setActiveSatelliteCatalogIndex(
        this.satellitePositions.selectedSatelliteCatalogIndex(),
      );
      void this.mapAssets
        .load()
        .then((assets) => {
          this.renderer?.loadAssets(assets);
          this.status.set('');
        })
        .catch((error: unknown) => {
          console.error('Could not load the local map assets.', error);
          this.status.set('Map data or shaders could not be loaded.');
        });
    } catch (error) {
      console.error('Could not start the WebGL2 map viewer.', error);
      this.status.set('WebGL2 is unavailable.');
    }
  }

  ngOnDestroy(): void {
    this.renderer?.destroy();
  }

  protected toggleMode(): void {
    const nextMode = this.mode() === 'globe' ? 'mercator' : 'globe';
    this.mode.set(nextMode);
    this.renderer?.setMode(nextMode);
  }

  protected toggleDayNight(): void {
    const enabled = !this.dayNightEnabled();
    this.dayNightEnabled.set(enabled);
    this.renderer?.setDayNightEnabled(enabled);
  }

  protected zoomIn(): void {
    this.renderer?.zoomIn();
  }

  protected zoomOut(): void {
    this.renderer?.zoomOut();
  }
}
