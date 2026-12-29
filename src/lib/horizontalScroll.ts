import type { WheelEvent } from 'react';

/*
    Translate vertical mouse-wheel scrolling into smooth horizontal scrolling
    on compact tab bars and pill strips whenever content overflows horizontally.
*/
export function handleHorizontalWheel(ev: WheelEvent<HTMLElement>) {
  const el = ev.currentTarget;
  if (el.scrollWidth <= el.clientWidth + 1) return;
  if (ev.deltaY !== 0 && ev.deltaX === 0) {
    el.scrollLeft += ev.deltaY;
  }
}
