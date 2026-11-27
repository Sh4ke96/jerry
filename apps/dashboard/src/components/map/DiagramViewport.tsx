import { Maximize2, ZoomIn, ZoomOut } from '@lucide/vue';
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, type PropType, type VNodeChild } from 'vue';
import { clampZoom, fitZoom, scrollAfterZoom, ZOOM_MAX, ZOOM_MIN, zoomIn, zoomOut, zoomPercent } from '../../lib/diagram-zoom';
import { fill } from '../../lib/human-text';
import type { MapText } from '../../lib/map-text';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';

/** A mouse move shorter than this stays a click, so items in the diagram still open. */
const DRAG_THRESHOLD = 4;
/** How far one arrow key moves the area. */
const KEY_PAN = 40;

/**
 * A diagram's viewport: a toolbar to zoom out, zoom in, fit and go back to 100%, and a scrollable
 * area that holds the drawing at the chosen zoom. The drawing is scaled by its width and height (its
 * viewBox stays), so it stays sharp and the focus and keys inside keep working. The area moves both
 * ways by its scrollbars, the wheel (Shift + wheel sideways), dragging with the mouse, and the arrow
 * keys while the area itself has the focus; Ctrl or ⌘ + wheel zooms around the pointer, and + − 0 F
 * zoom on the focused area. Nothing animates.
 */
export const DiagramViewport = defineComponent({
  name: 'DiagramViewport',
  props: {
    /** The drawing's natural size. */
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    /** The diagram's name, for the area's and the toolbar's accessible names. */
    label: { type: String, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    /** Draws the diagram at the given size. */
    draw: { type: Function as PropType<(size: { width: number; height: number }) => VNodeChild>, required: true },
  },
  setup(props) {
    const area = ref<HTMLDivElement | null>(null);
    const zoom = ref(1);
    const dragging = ref(false);
    let press: { x: number; y: number; left: number; top: number; id: number } | null = null;
    let swallowClick = false;

    const size = computed(() => ({ width: Math.round(props.width * zoom.value), height: Math.round(props.height * zoom.value) }));

    /** Zooms to `next`, keeping the drawing's point under `point` (default: the area's centre) in place. */
    const setZoom = (next: number, point?: { x: number; y: number }): void => {
      const target = clampZoom(next);
      const element = area.value;
      const previous = zoom.value;
      if (target === previous) return;
      zoom.value = target;
      if (element === null) return;
      const at = point ?? { x: element.clientWidth / 2, y: element.clientHeight / 2 };
      const scroll = scrollAfterZoom({ left: element.scrollLeft, top: element.scrollTop }, at, previous, target);
      void nextTick(() => {
        element.scrollLeft = scroll.left;
        element.scrollTop = scroll.top;
      });
    };

    const fit = (): void => {
      const element = area.value;
      const target = fitZoom({ width: props.width, height: props.height }, { width: element?.clientWidth ?? 0, height: element?.clientHeight ?? 0 });
      zoom.value = target;
      void nextTick(() => {
        if (element === null) return;
        element.scrollLeft = 0;
        element.scrollTop = 0;
      });
    };

    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const element = area.value;
      const box = element?.getBoundingClientRect();
      const point = box === undefined ? undefined : { x: event.clientX - box.left, y: event.clientY - box.top };
      setZoom(event.deltaY < 0 ? zoomIn(zoom.value) : zoomOut(zoom.value), point);
    };

    const onKeydown = (event: KeyboardEvent): void => {
      const element = area.value;
      // Keys on an item inside the diagram (its own focus moves) are left alone.
      if (element === null || event.target !== element || event.altKey || event.ctrlKey || event.metaKey) return;
      const actions: Record<string, () => void> = {
        '+': () => setZoom(zoomIn(zoom.value)),
        '=': () => setZoom(zoomIn(zoom.value)),
        '-': () => setZoom(zoomOut(zoom.value)),
        _: () => setZoom(zoomOut(zoom.value)),
        '0': () => setZoom(1),
        f: fit,
        F: fit,
        ArrowLeft: () => (element.scrollLeft -= KEY_PAN),
        ArrowRight: () => (element.scrollLeft += KEY_PAN),
        ArrowUp: () => (element.scrollTop -= KEY_PAN),
        ArrowDown: () => (element.scrollTop += KEY_PAN),
      };
      const action = actions[event.key];
      if (action === undefined) return;
      event.preventDefault();
      action();
    };

    const onPointerdown = (event: PointerEvent): void => {
      // Mouse only: touch scrolls the area natively.
      if (event.pointerType !== 'mouse' || event.button !== 0 || area.value === null) return;
      press = { x: event.clientX, y: event.clientY, left: area.value.scrollLeft, top: area.value.scrollTop, id: event.pointerId };
    };

    const onPointermove = (event: PointerEvent): void => {
      const element = area.value;
      if (press === null || element === null || event.pointerId !== press.id) return;
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      if (!dragging.value && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!dragging.value) {
        dragging.value = true;
        element.setPointerCapture?.(event.pointerId);
      }
      element.scrollLeft = press.left - dx;
      element.scrollTop = press.top - dy;
    };

    const onPointerup = (event: PointerEvent): void => {
      if (press === null || event.pointerId !== press.id) return;
      if (dragging.value) {
        swallowClick = true;
        area.value?.releasePointerCapture?.(event.pointerId);
      }
      dragging.value = false;
      press = null;
    };

    /** A drag ends with a click on whatever is under the pointer: it must not open an item. */
    const onClickCapture = (event: MouseEvent): void => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };
    // Capture phase, before the item's own click handler; Vue's JSX types have no capture variant.
    onMounted(() => area.value?.addEventListener('click', onClickCapture, true));
    onBeforeUnmount(() => area.value?.removeEventListener('click', onClickCapture, true));

    return () => {
      const { text } = props;
      const percent = zoomPercent(zoom.value);
      return (
        <div class="grid gap-1.5" data-diagram-viewport>
          <div class="flex flex-wrap items-center gap-1" role="toolbar" aria-label={`${text.zoom.toolbar}: ${props.label}`} data-zoom-toolbar>
            <Button variant="outline" size="icon-sm" aria-label={text.zoom.zoomOut} title={text.zoom.zoomOut} disabled={zoom.value <= ZOOM_MIN} data-zoom-out onClick={() => setZoom(zoomOut(zoom.value))}>
              <ZoomOut aria-hidden="true" />
            </Button>
            <Button variant="outline" size="icon-sm" aria-label={text.zoom.zoomIn} title={text.zoom.zoomIn} disabled={zoom.value >= ZOOM_MAX} data-zoom-in onClick={() => setZoom(zoomIn(zoom.value))}>
              <ZoomIn aria-hidden="true" />
            </Button>
            <Button variant="outline" size="sm" aria-label={text.zoom.fit} title={text.zoom.fit} data-zoom-fit onClick={fit}>
              <Maximize2 aria-hidden="true" />
              {text.zoom.fit}
            </Button>
            <Button variant="ghost" size="sm" disabled={zoom.value === 1} data-zoom-reset onClick={() => setZoom(1)}>
              {text.zoom.actual}
            </Button>
            <output class="text-muted-foreground ml-1 text-xs tabular-nums" aria-live="polite" data-zoom-value={percent}>
              {fill(text.zoom.value, { percent })}
            </output>
          </div>
          <p class="text-muted-foreground text-xs" data-zoom-hint>
            {text.zoom.hint}
          </p>
          <div
            ref={area}
            class={cn('max-h-[70vh] min-h-24 overflow-auto rounded-lg border outline-none focus-visible:ring-3 focus-visible:ring-ring/50', dragging.value ? 'cursor-grabbing select-none' : 'cursor-grab')}
            tabindex="0"
            role="region"
            aria-label={fill(text.zoom.region, { name: props.label })}
            data-zoom-area
            data-dragging={dragging.value ? 'true' : undefined}
            onWheel={onWheel}
            onKeydown={onKeydown}
            onPointerdown={onPointerdown}
            onPointermove={onPointermove}
            onPointerup={onPointerup}
            onPointercancel={onPointerup}
          >
            {props.draw(size.value)}
          </div>
        </div>
      );
    };
  },
});
