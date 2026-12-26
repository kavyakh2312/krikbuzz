import { useLayoutEffect, useRef } from 'react';

const PAD = 12; // at each side of a tab's name: the line is as wide as the name

/** Tabs that scroll sideways when they don't fit. The line under them slides to the chosen one. */
export function Tabs({ label, tabs, value, onChange, panel }) {
  const list = useRef(null);
  const refs = useRef({});
  useLayoutEffect(() => {
    const [box, tab] = [list.current, refs.current[value]];
    const place = () => {
      box.style.setProperty('--x', `${tab.offsetLeft + PAD}px`);
      box.style.setProperty('--w', tab.offsetWidth - 2 * PAD);
    };
    const fades = () => {
      box.toggleAttribute('data-more-left', box.scrollLeft > 4);
      box.toggleAttribute('data-more-right', box.scrollLeft < box.scrollWidth - box.clientWidth - 4);
    };
    const all = () => { place(); fades(); };
    all();
    // Keep the chosen tab in sight, with a bit of its neighbour showing.
    const [left, right] = [tab.offsetLeft - 48, tab.offsetLeft + tab.offsetWidth + 48];
    if (left < box.scrollLeft) box.scrollLeft = left;
    else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth;
    const size = new ResizeObserver(all);
    size.observe(box);
    size.observe(tab);
    box.addEventListener('scroll', fades, { passive: true });
    return () => { size.disconnect(); box.removeEventListener('scroll', fades); };
  }, [value, tabs]);

  function onKey(e) {
    const i = tabs.findIndex(([k]) => k === value);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const [k] = tabs[(to + tabs.length) % tabs.length];
    onChange(k);
    refs.current[k].focus({ preventScroll: true });
  }
  return (
    <div className="tabs-bar">
      <div className="tabs" role="tablist" aria-label={label} ref={list} onKeyDown={onKey}>
        {tabs.map(([k, text]) => (
          <button type="button" key={k} ref={(el) => { refs.current[k] = el; }} role="tab" id={`tab-${k}`} aria-controls={panel} aria-selected={value === k} tabIndex={value === k ? 0 : -1} onClick={() => onChange(k)}>{text}</button>
        ))}
      </div>
    </div>
  );
}
