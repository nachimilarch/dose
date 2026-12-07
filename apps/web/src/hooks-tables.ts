import { useEffect } from 'react';

/**
 * Phone layout for data tables. On narrow screens CSS turns every row into a small card, which needs each cell to know its
 * column heading (data-l), whether it is an actions cell, and whether it is empty. Explicit ARIA roles keep the table
 * readable to assistive tech once the layout stops being a real table. Runs on the whole app so no page needs changing.
 */
export function useCardTables() {
  useEffect(() => {
    let raf = 0;
    const label = () => {
      document.querySelectorAll<HTMLTableElement>('table.grid').forEach((t) => {
        t.setAttribute('role', 'table');
        const heads = [...t.querySelectorAll<HTMLElement>('thead th')].map((h) => (h.textContent || '').trim());
        t.querySelectorAll('thead tr, tbody tr, tfoot tr').forEach((r) => r.setAttribute('role', 'row'));
        t.querySelectorAll('thead th').forEach((h) => h.setAttribute('role', 'columnheader'));
        t.querySelectorAll<HTMLTableRowElement>('tbody tr').forEach((r) => {
          const cells = [...r.children] as HTMLElement[];
          const single = cells.length === 1 && (cells[0] as HTMLTableCellElement).colSpan > 1;
          cells.forEach((td, i) => {
            td.setAttribute('role', 'cell');
            if (single) return;
            const h = heads[i] || '';
            if (td.dataset.l !== h) td.dataset.l = h;
            const txt = (td.textContent || '').trim();
            td.classList.toggle('act', !h && !!td.querySelector('button, a'));
            td.classList.toggle('nil', i > 0 && (txt === '' || txt === '–' || txt === '-') && !td.querySelector('button, a, input'));
          });
        });
      });
    };
    const queue = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(label); };
    label();
    const mo = new MutationObserver(queue);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);
}
