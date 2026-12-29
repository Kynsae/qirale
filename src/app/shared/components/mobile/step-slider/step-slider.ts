import {
    Component,
    computed,
    input,
    model,
    OnChanges,
    OnDestroy,
    output,
    signal,
    SimpleChanges
} from "@angular/core";

@Component({
    imports: [],
    selector: "app-step-slider",
    styleUrl: "./step-slider.scss",
    templateUrl: "./step-slider.html"
})
export class StepSlider implements OnChanges, OnDestroy {
    public readonly max = input(59);
    public readonly labelStep = input(10);
    public readonly resetKey = input<unknown>();
    protected readonly valueCount = computed(() => Math.max(1, Math.floor(this.max()) + 1));
    protected readonly VALUES = computed(() => {
        const count = this.valueCount();
        return Array.from({ length: count * 3 }, (_, index) => index % count);
    });
    protected readonly STEP_SIZE = 10;
    protected readonly isDragging = signal(false);
    public readonly value = model<number>(0);
    public readonly wrapChange = output<number>();
    protected readonly selectedValue = computed(() => this.clampValue(this.value()));
    protected readonly trackPosition = computed(() => {
        const position = this.motionPosition();
        const count = this.valueCount();
        return count + this.modulo(position ?? this.selectedValue(), count);
    });

    private dragStartX = 0;
    private dragStartPosition = 0;
    private activePointerId: number | null = null;
    private activeSlider: HTMLElement | null = null;
    private readonly motionPosition = signal<number | null>(null);
    private dragTargetPosition = 0;
    private lastPointerX = 0;
    private lastPointerTime = 0;
    private pointerVelocity = 0;
    private inertiaVelocity = 0;
    private releaseRemainder = 0;
    private inertiaActive = false;
    private settleTarget: number | null = null;
    private animationFrameId: number | null = null;
    private lastFrameTime = 0;
    private lastCycle: number | null = null;

    ngOnChanges(changes: SimpleChanges): void {
        if (changes["max"] || changes["resetKey"]) this.resetMotion();
    }

    protected onPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || this.isDragging()) return;

        const position = this.motionPosition() ?? this.valueCount() + this.selectedValue();
        this.stopAnimation();
        this.inertiaActive = false;
        this.inertiaVelocity = 0;
        this.releaseRemainder = 0;
        this.settleTarget = null;

        const slider = event.currentTarget as HTMLElement;
        this.activePointerId = event.pointerId;
        this.activeSlider = slider;
        this.dragStartX = event.clientX;
        this.lastPointerX = event.clientX;
        this.lastPointerTime = event.timeStamp;
        this.dragStartPosition = position;
        this.dragTargetPosition = position;
        this.pointerVelocity = 0;
        this.lastCycle = Math.floor(Math.round(position) / this.valueCount());
        this.motionPosition.set(position);
        this.isDragging.set(true);

        slider.setPointerCapture(event.pointerId);
        event.preventDefault();
    }

    protected onPointerMove(event: PointerEvent): void {
        if (!this.isActivePointer(event)) return;

        this.updateDrag(event);
        this.scheduleAnimation();
    }

    protected onPointerEnd(event: PointerEvent): void {
        this.endPointer(event, false);
    }

    protected onPointerCancel(event: PointerEvent): void {
        this.endPointer(event, true);
    }

    ngOnDestroy(): void {
        this.stopAnimation();
    }

    private isActivePointer(event: PointerEvent): boolean {
        return this.isDragging() && event.pointerId === this.activePointerId;
    }

    private endPointer(event: PointerEvent, cancelled: boolean): void {
        if (!this.isActivePointer(event)) return;

        if (!cancelled) this.updateDrag(event);

        const slider = event.currentTarget as HTMLElement;
        if (slider.hasPointerCapture(event.pointerId)) slider.releasePointerCapture(event.pointerId);
        this.activePointerId = null;
        this.activeSlider = null;
        this.isDragging.set(false);

        const position = this.motionPosition() ?? this.dragStartPosition;
        this.releaseRemainder = this.dragTargetPosition - position;
        this.inertiaVelocity = cancelled ? 0 : this.pointerVelocity;
        this.inertiaActive = Math.abs(this.inertiaVelocity) >= 0.015;
        this.settleTarget = null;
        this.scheduleAnimation();
    }

    private clampValue(value: number): number {
        return Math.max(0, Math.min(this.valueCount() - 1, Math.round(value)));
    }

    private updateDrag(event: PointerEvent): void {
        const elapsed = event.timeStamp - this.lastPointerTime;
        const deltaX = event.clientX - this.lastPointerX;

        if (elapsed > 0) {
            const sampleVelocity = -deltaX / this.STEP_SIZE / elapsed;
            this.pointerVelocity = this.clampVelocity(this.pointerVelocity * 0.65 + sampleVelocity * 0.35);
        }

        this.lastPointerX = event.clientX;
        this.lastPointerTime = event.timeStamp;
        this.dragTargetPosition = this.dragStartPosition - (event.clientX - this.dragStartX) / this.STEP_SIZE;
    }

    private scheduleAnimation(): void {
        if (this.animationFrameId !== null) return;
        this.animationFrameId = requestAnimationFrame((time) => this.animate(time));
    }

    private animate(time: number): void {
        this.animationFrameId = null;
        const elapsed = this.lastFrameTime === 0 ? 16 : Math.min(time - this.lastFrameTime, 40);
        this.lastFrameTime = time;

        let position = this.motionPosition() ?? this.valueCount() + this.selectedValue();
        if (this.isDragging()) {
            const difference = this.dragTargetPosition - position;
            position += difference * (1 - Math.exp(-elapsed / 35));
            if (Math.abs(difference) < 0.001) position = this.dragTargetPosition;
        } else if (this.settleTarget !== null) {
            const difference = this.settleTarget - position;
            position += difference * (1 - Math.exp(-elapsed / 55));
            if (Math.abs(difference) < 0.005) position = this.settleTarget;
        } else {
            const remainderStep = this.releaseRemainder * (1 - Math.exp(-elapsed / 45));
            position += remainderStep;
            this.releaseRemainder -= remainderStep;

            if (this.inertiaActive) {
                position += this.inertiaVelocity * elapsed;
                this.inertiaVelocity *= Math.exp(-elapsed / 220);
                if (Math.abs(this.inertiaVelocity) < 0.002) {
                    this.inertiaVelocity = 0;
                    this.inertiaActive = false;
                }
            }

            if (!this.inertiaActive && Math.abs(this.releaseRemainder) < 0.01) {
                this.settleTarget = Math.round(position);
            }
        }

        this.motionPosition.set(position);
        this.updateValue(position);

        if (
            this.isDragging() ||
            this.inertiaActive ||
            Math.abs(this.releaseRemainder) >= 0.01 ||
            (this.settleTarget !== null && Math.abs(this.settleTarget - position) >= 0.005)
        ) {
            this.scheduleAnimation();
        } else {
            this.finishSettle(position);
        }
    }

    private finishSettle(position: number): void {
        const settledPosition = Math.round(position);
        this.updateValue(settledPosition);
        this.motionPosition.set(null);
        this.releaseRemainder = 0;
        this.settleTarget = null;
        this.lastFrameTime = 0;
    }

    private updateValue(position: number): void {
        const count = this.valueCount();
        const roundedPosition = Math.round(position);
        const cycle = Math.floor(roundedPosition / count);
        if (this.lastCycle !== null && cycle !== this.lastCycle) {
            this.wrapChange.emit(cycle - this.lastCycle);
        }
        this.lastCycle = cycle;

        const value = this.modulo(roundedPosition, count);
        if (this.value() !== value) this.value.set(value);
    }

    private modulo(value: number, divisor: number): number {
        return ((value % divisor) + divisor) % divisor;
    }

    private clampVelocity(velocity: number): number {
        return Math.max(-0.35, Math.min(0.35, velocity));
    }

    private stopAnimation(): void {
        if (this.animationFrameId !== null) cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = null;
        this.lastFrameTime = 0;
    }

    private resetMotion(): void {
        this.stopAnimation();
        if (this.activePointerId !== null && this.activeSlider?.hasPointerCapture(this.activePointerId)) {
            this.activeSlider.releasePointerCapture(this.activePointerId);
        }
        this.activePointerId = null;
        this.activeSlider = null;
        this.isDragging.set(false);
        this.motionPosition.set(null);
        this.inertiaVelocity = 0;
        this.releaseRemainder = 0;
        this.inertiaActive = false;
        this.settleTarget = null;
        this.lastCycle = null;
    }
}
