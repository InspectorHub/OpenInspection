import React from "react";

export type TableAlign = "left" | "right" | "center";

export interface TableColumn<T> {
  /** Header content. */
  label: React.ReactNode;
  /** Text alignment for this column's header and cells. Defaults to "left". */
  align?: TableAlign;
  /** Custom cell renderer. Falls back to `row[key]` when omitted. */
  cell?: (row: T, index: number) => React.ReactNode;
  /** Key into the row for the default cell renderer and as a stable column id. */
  key?: string;
  /**
   * Extra classes for this column's `<th>` AND every `<td>` in it — they have
   * to move together or the header and its cells drift apart by one column.
   *
   * What it exists for: dropping a secondary column when the table is too
   * narrow to hold every column at once. Express that with the CONTAINER
   * variants (`hidden @5xl:table-cell`), never with a viewport breakpoint: the
   * width that decides whether a column fits is the table's, and a table in a
   * content area beside a 256px sidebar has nothing like the viewport's width.
   * `Table` makes its scroll wrapper the query container for exactly this.
   */
  className?: string;
}

export interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  /** Rendered in place of the tbody rows when `rows` is empty. */
  empty?: React.ReactNode;
  getRowKey?: (row: T, index: number) => string | number;
  onRowClick?: (row: T, index: number) => void;
  className?: string;
}

const alignClass: Record<TableAlign, string> = {
  left: "text-left",
  right: "text-right",
  center: "text-center",
};

// `text-ih-fg-3`, not fg-4: at 10px this is normal-size text for WCAG (the
// large-text exemption starts at 18.66px bold), and fg-4 measures 2.56:1 on a
// light card and 3.07:1 on a dark one against a 4.5:1 requirement. fg-3 is
// 4.76:1 / 5.71:1. This is the column header of every table in the product, so
// the token is pinned by Table.test.tsx as well as by `npm run gate -- contrast`.
const HEADER_CLASS =
  "py-3 px-4 text-[10px] font-bold uppercase tracking-widest text-ih-fg-3";

export function Table<T>({
  columns,
  rows,
  empty,
  getRowKey,
  onRowClick,
  className,
}: TableProps<T>) {
  const isEmpty = rows.length === 0;

  return (
    // The table scrolls INSIDE this wrapper rather than overflowing its card.
    //
    // Without it, a table wider than its container has two bad outcomes and no
    // good one: the card's `overflow-hidden` (there for the rounded corners)
    // silently CLIPS the excess, or the page itself grows a horizontal
    // scrollbar. Contacts hit the first — its Actions column was cut off by
    // 47px, so Edit and Archive were on screen but unreachable, with nothing
    // to indicate anything was missing.
    //
    // `min-w-full` rather than `w-full` on the table: inside a scroll
    // container `w-full` pins the table to the container width and forces
    // columns to compress until their content wraps or clips, which is the
    // failure we are removing. `min-w-full` lets it take the width it needs
    // and hands the overflow to the wrapper.
    //
    // `relative` is load-bearing, not decoration. `overflow-x-auto` clips
    // painting but does NOT establish a containing block, so an absolutely
    // positioned descendant resolves against the initial containing block and
    // keeps contributing to the DOCUMENT's scroll width — escaping the very
    // container meant to hold it. Tables here label their action column with
    // Tailwind's `sr-only`, which is `position: absolute`, so once a table grew
    // wider than the viewport that 1px label sat off-screen and dragged a
    // horizontal scrollbar onto the whole page. The table scrolled correctly
    // the entire time; the page scrolled because of a screen-reader label.
    // `relative` makes the wrapper the containing block, so it stays inside.
    //
    // `@container` makes this wrapper the query container for the columns
    // inside it. A table's columns fit or do not fit in the WRAPPER's width,
    // which on a desktop page is the viewport minus a 256px sidebar and the
    // page gutters — so `hidden lg:table-cell` on a column asks a question
    // whose answer is about a different box. Contacts overflowed at 1232px
    // (nine columns needing ~1038px in a ~928px content area) while every
    // viewport breakpoint said there was plenty of room.
    <div className="relative overflow-x-auto @container">
      <table
        className={`min-w-full text-left${className ? ` ${className}` : ""}`}
      >
        <thead>
          <tr className="border-b border-ih-border">
            {columns.map((col, ci) => (
              <th
                key={col.key ?? ci}
                className={`${HEADER_CLASS} ${alignClass[col.align ?? "left"]}${col.className ? ` ${col.className}` : ""}`}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {isEmpty ? (
            empty != null ? (
              <tr>
                <td colSpan={columns.length}>{empty}</td>
              </tr>
            ) : null
          ) : (
            rows.map((row, ri) => (
              <tr
                key={getRowKey ? getRowKey(row, ri) : ri}
                className={`group border-b border-ih-border hover:bg-ih-bg-muted/50${
                  onRowClick ? " cursor-pointer" : ""
                }`}
                onClick={onRowClick ? () => onRowClick(row, ri) : undefined}
              >
                {columns.map((col, ci) => (
                  <td
                    key={col.key ?? ci}
                    className={`py-3 px-4 text-[13px] ${alignClass[col.align ?? "left"]}${col.className ? ` ${col.className}` : ""}`}
                  >
                    {col.cell
                      ? col.cell(row, ri)
                      : col.key
                        ? ((row as Record<string, React.ReactNode>)[col.key] ??
                          null)
                        : null}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
