import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

// Keep the override on the panel so tab switches preserve it without re-rendering
// every subtitle row on every pointer move.
function resize(list: HTMLElement, height?: number) {
  const style = list.closest<HTMLElement>('.sl-root')?.style;
  if (height === undefined) style?.removeProperty('--sl-cue-height');
  else style?.setProperty('--sl-cue-height', `${Math.max(0, Math.round(height))}px`);
}

export function TranscriptResize({ listRef }: { listRef: RefObject<HTMLDivElement> }) {
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  return (
    <button
      type="button"
      class="sl-cue-resize"
      aria-label="调整字幕列表高度"
      title="按住上下拖动调整高度，双击恢复默认"
      onDblClick={() => listRef.current && resize(listRef.current)}
      onKeyDown={e => {
        const list = listRef.current;
        if (!list || !['ArrowUp', 'ArrowDown', 'Enter', ' '].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'ArrowUp') resize(list, list.offsetHeight - 24);
        else if (e.key === 'ArrowDown') resize(list, list.offsetHeight + 24);
        else resize(list);
      }}
      onPointerDown={e => {
        const list = listRef.current;
        if (!list || !e.isPrimary || e.button !== 0 || cleanup.current) return;
        const handle = e.currentTarget;
        const id = e.pointerId;
        const start = e.clientY;
        const grip = start - list.getBoundingClientRect().bottom;
        let y = start;
        let frame = 0;
        handle.setPointerCapture(id);

        function draw() {
          frame = 0;
          if (!list) return;
          const height = y - list.getBoundingClientRect().top - grip;
          resize(list, height);
          // At either viewport edge, keep the grip within reach on long pages.
          const step = y > innerHeight - 24 ? 10 : y < 24 && height > 0 ? -10 : 0;
          if (step) {
            const before = scrollY;
            window.scrollBy({ top: step, behavior: 'instant' });
            if (scrollY !== before) frame = requestAnimationFrame(draw);
          }
        }

        function move(event: PointerEvent) {
          if (event.pointerId !== id) return;
          y = event.clientY;
          if (!frame) frame = requestAnimationFrame(draw);
        }

        function release(event: PointerEvent) {
          if (event.pointerId !== id) return;
          // A quick release can arrive before the last animation frame.
          if (frame && list) resize(list, event.clientY - list.getBoundingClientRect().top - grip);
          finish();
        }

        function finish() {
          cancelAnimationFrame(frame);
          handle.removeEventListener('pointerup', release);
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('lostpointercapture', finish);
          window.removeEventListener('blur', finish);
          if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
          cleanup.current = null;
        }

        cleanup.current = finish;
        handle.addEventListener('pointerup', release);
        handle.addEventListener('pointermove', move);
        handle.addEventListener('lostpointercapture', finish);
        window.addEventListener('blur', finish);
      }}
    />
  );
}
