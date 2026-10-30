import { AfterViewInit, Component, ElementRef, OnDestroy, signal, viewChild } from '@angular/core';
import { MapRenderer, MapViewMode } from './map-renderer';

@Component({
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App implements AfterViewInit, OnDestroy {
  protected readonly mode = signal<MapViewMode>('globe');
  protected readonly status = signal('Loading map data…');

  private readonly mapCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('mapCanvas');
  private renderer?: MapRenderer;

  ngAfterViewInit(): void {
    try {
      this.renderer = new MapRenderer(this.mapCanvas().nativeElement, (message) => {
        this.status.set(message);
      });
      const dataUrl = new URL('data/ne_50m_admin_0_countries.shp', document.baseURI).toString();
      void this.renderer.loadLandData(dataUrl)
        .then(() => this.status.set(''))
        .catch((error: unknown) => {
          console.error('Could not load the local map data.', error);
          this.status.set('Map data could not be loaded.');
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

  protected zoomIn(): void {
    this.renderer?.zoomIn();
  }

  protected zoomOut(): void {
    this.renderer?.zoomOut();
  }
}
