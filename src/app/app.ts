import { Component, HostListener, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ScrollManager } from './core/services/scroll-manager';
import { ViewportService } from './core/services/viewport.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  private readonly scrollManager = inject(ScrollManager);
  private readonly viewportService = inject(ViewportService);

  constructor() {
    this.viewportService.init();
    this.scrollManager.init();
  }

  @HostListener('window:resize')
  private onResize(): void {
    this.viewportService.updateDimensions();
  }
}
