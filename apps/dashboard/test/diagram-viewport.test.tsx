// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { DiagramViewport } from '../src/components/map/DiagramViewport';
import { MAP_TEXT } from '../src/lib/map-text';

/** A viewport around a 400 x 200 drawing with one clickable, focusable item. */
function viewport(language: 'pl' | 'en' = 'pl', onItem = vi.fn()) {
  const wrapper = mount(DiagramViewport, {
    attachTo: document.body,
    props: {
      width: 400,
      height: 200,
      label: 'Schemat',
      text: MAP_TEXT[language],
      draw: (size: { width: number; height: number }) => (
        <svg width={size.width} height={size.height} viewBox="0 0 400 200" data-drawing>
          <g tabindex="0" data-item onClick={onItem}>
            <rect width="40" height="20" />
          </g>
        </svg>
      ),
    },
  });
  const drawing = () => wrapper.get('[data-drawing]');
  const percent = () => Number(wrapper.get('[data-zoom-value]').attributes('data-zoom-value'));
  return { wrapper, drawing, percent, onItem, area: () => wrapper.get('[data-zoom-area]') };
}

/** A key pressed with the given element as its target; whether the viewport took it. */
function press(element: Element, key: string): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('diagram viewport', () => {
  it('zooms in and out with the buttons, says the zoom, and goes back to 100%', async () => {
    const { wrapper, drawing, percent } = viewport();
    expect([drawing().attributes('width'), drawing().attributes('height')]).toEqual(['400', '200']);
    expect(wrapper.get('[data-zoom-reset]').attributes('disabled')).toBeDefined();

    await wrapper.get('[data-zoom-in]').trigger('click');
    expect([drawing().attributes('width'), drawing().attributes('height')]).toEqual(['500', '250']);
    // The drawing is scaled by its size; its own coordinates stay.
    expect(drawing().attributes('viewBox')).toBe('0 0 400 200');
    expect(percent()).toBe(125);
    expect(wrapper.get('[data-zoom-value]').text()).toBe('Powiększenie: 125%');

    await wrapper.get('[data-zoom-out]').trigger('click');
    await wrapper.get('[data-zoom-out]').trigger('click');
    expect(percent()).toBe(80);
    await wrapper.get('[data-zoom-reset]').trigger('click');
    expect(percent()).toBe(100);
    wrapper.unmount();
  });

  it('stops at 25% and 300%', async () => {
    const { wrapper, percent } = viewport();
    for (let index = 0; index < 12; index += 1) await wrapper.get('[data-zoom-in]').trigger('click');
    expect(percent()).toBe(300);
    expect(wrapper.get('[data-zoom-in]').attributes('disabled')).toBeDefined();
    for (let index = 0; index < 20; index += 1) await wrapper.get('[data-zoom-out]').trigger('click');
    expect(percent()).toBe(25);
    expect(wrapper.get('[data-zoom-out]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('fits the drawing (at most 100%) with the button', async () => {
    const { wrapper, percent } = viewport();
    await wrapper.get('[data-zoom-in]').trigger('click');
    await wrapper.get('[data-zoom-fit]').trigger('click');
    // The test DOM has no layout: an area without a size fits at 100%.
    expect(percent()).toBe(100);
    wrapper.unmount();
  });

  it('zooms with Ctrl or ⌘ + wheel, and leaves the plain wheel to scrolling', async () => {
    const { wrapper, percent, area } = viewport();
    await area().trigger('wheel', { deltaY: -100 });
    expect(percent()).toBe(100);
    await area().trigger('wheel', { deltaY: -100, ctrlKey: true });
    expect(percent()).toBe(125);
    await area().trigger('wheel', { deltaY: 100, metaKey: true });
    expect(percent()).toBe(100);
    // Ctrl + wheel must not also zoom the whole page.
    const prevent = vi.spyOn(Event.prototype, 'preventDefault');
    await area().trigger('wheel', { deltaY: -100, ctrlKey: true });
    expect(prevent).toHaveBeenCalledTimes(1);
    await area().trigger('wheel', { deltaY: -100 });
    expect(prevent).toHaveBeenCalledTimes(1);
    prevent.mockRestore();
    wrapper.unmount();
  });

  it('takes + − 0 F and the arrow keys on the area, and leaves keys on an item inside to the item', async () => {
    const { wrapper, percent, area } = viewport();
    expect(area().attributes('tabindex')).toBe('0');
    expect(press(area().element, '+')).toBe(true);
    await wrapper.vm.$nextTick();
    expect(percent()).toBe(125);
    press(area().element, '0');
    await wrapper.vm.$nextTick();
    expect(percent()).toBe(100);
    press(area().element, '-');
    await wrapper.vm.$nextTick();
    expect(percent()).toBe(80);
    press(area().element, 'F');
    await wrapper.vm.$nextTick();
    expect(percent()).toBe(100);
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) expect(press(area().element, key), key).toBe(true);
    // On an item inside the drawing, arrows and + belong to the item's own keyboard rule.
    const item = wrapper.get('[data-item]').element;
    expect(press(item, 'ArrowDown')).toBe(false);
    expect(press(item, '+')).toBe(false);
    await wrapper.vm.$nextTick();
    expect(percent()).toBe(100);
    expect(press(area().element, 'a')).toBe(false);
    wrapper.unmount();
  });

  it('moves the drawing by dragging with the mouse, and a drag never opens an item while a click still does', async () => {
    const onItem = vi.fn();
    const { wrapper, area } = viewport('pl', onItem);
    const item = wrapper.get('[data-item]');

    await area().trigger('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    await area().trigger('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 102, clientY: 101 });
    expect(area().attributes('data-dragging')).toBeUndefined();
    await area().trigger('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 80, clientY: 70 });
    expect(area().attributes('data-dragging')).toBe('true');
    expect(area().classes()).toContain('cursor-grabbing');
    await area().trigger('pointerup', { pointerType: 'mouse', pointerId: 1, clientX: 80, clientY: 70 });
    expect(area().attributes('data-dragging')).toBeUndefined();
    await item.trigger('click');
    expect(onItem).not.toHaveBeenCalled();

    // A press without a move is a click.
    await area().trigger('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 10, clientY: 10 });
    await area().trigger('pointerup', { pointerType: 'mouse', pointerId: 2, clientX: 10, clientY: 10 });
    await item.trigger('click');
    expect(onItem).toHaveBeenCalledTimes(1);

    // Touch is left to the browser's own scrolling.
    await area().trigger('pointerdown', { pointerType: 'touch', button: 0, pointerId: 3, clientX: 10, clientY: 10 });
    await area().trigger('pointermove', { pointerType: 'touch', pointerId: 3, clientX: 60, clientY: 60 });
    expect(area().attributes('data-dragging')).toBeUndefined();
    wrapper.unmount();
  });

  it('names the toolbar, its buttons and the area in Polish and English', () => {
    for (const language of ['pl', 'en'] as const) {
      const { wrapper, area } = viewport(language);
      const text = MAP_TEXT[language].zoom;
      const toolbar = wrapper.get('[role="toolbar"]');
      expect(toolbar.attributes('aria-label')).toBe(`${text.toolbar}: Schemat`);
      expect([wrapper.get('[data-zoom-out]').attributes('aria-label'), wrapper.get('[data-zoom-in]').attributes('aria-label'), wrapper.get('[data-zoom-fit]').attributes('aria-label')]).toEqual([text.zoomOut, text.zoomIn, text.fit]);
      expect(area().attributes('role')).toBe('region');
      expect(area().attributes('aria-label')).toBe(text.region.replace('{name}', 'Schemat'));
      expect(wrapper.get('[data-zoom-value]').attributes('aria-live')).toBe('polite');
      expect(wrapper.get('[data-zoom-hint]').text()).toBe(text.hint);
      wrapper.unmount();
    }
  });
});
