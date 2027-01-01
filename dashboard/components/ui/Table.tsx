import {
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type MouseEvent,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
  forwardRef,
} from "react";
import { cn } from "@/lib/cn";

export interface TableProps extends HTMLAttributes<HTMLTableElement> {
  /** Rows become two lines on a phone, see `.table-stack` in globals.css. */
  stack?: boolean;
}

// The roles are spelled out because a phone's CSS turns the table into blocks,
// and browsers then stop telling screen readers that it is one.
export const Table = forwardRef<HTMLTableElement, TableProps>(
  ({ className, stack = false, ...props }, ref) => (
    <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
      <table
        ref={ref}
        role="table"
        className={cn(
          "w-full border-collapse text-left tabular-nums",
          stack && "table-stack",
          className
        )}
        {...props}
      />
    </div>
  )
);
Table.displayName = "Table";

export const TableHeader = forwardRef<
  HTMLTableSectionElement,
  HTMLAttributes<HTMLTableSectionElement>
>((props, ref) => <thead ref={ref} role="rowgroup" {...props} />);
TableHeader.displayName = "TableHeader";

export const TableBody = forwardRef<
  HTMLTableSectionElement,
  HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody
    ref={ref}
    role="rowgroup"
    className={cn("[&>tr:last-child]:border-0", className)}
    {...props}
  />
));
TableBody.displayName = "TableBody";

export interface TableRowProps extends HTMLAttributes<HTMLTableRowElement> {
  /**
   * Called on a click anywhere in the row. Put a <RowButton> in the first
   * cell: it is the way in for a keyboard, and its click ends up here too.
   */
  onOpen?: () => void;
}

export const TableRow = forwardRef<HTMLTableRowElement, TableRowProps>(
  ({ className, onOpen, ...props }, ref) => (
    <tr
      ref={ref}
      role="row"
      className={cn(
        "border-b border-[var(--color-border)]",
        onOpen &&
          "cursor-pointer transition-colors hover:bg-[var(--color-surface-hover)]",
        className
      )}
      onClick={
        onOpen &&
        ((e: MouseEvent) => {
          // Selecting an email to copy it ends with a click as well. A press
          // on the button itself always counts.
          const onButton = (e.target as Element).closest("button");
          if (!onButton && window.getSelection()?.toString()) return;
          onOpen();
        })
      }
      {...props}
    />
  )
);
TableRow.displayName = "TableRow";

/** The first cell's text as a button. Its click is the row's `onOpen`. */
export const RowButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-haspopup="dialog"
    className={cn(
      "max-w-full truncate text-left align-middle text-[var(--color-text-primary)]",
      className
    )}
    {...props}
  />
));
RowButton.displayName = "RowButton";

export const TableHead = forwardRef<
  HTMLTableCellElement,
  ThHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <th
    ref={ref}
    role="columnheader"
    scope="col"
    className={cn(
      "text-caption h-10 whitespace-nowrap px-4 font-medium",
      className
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

export const TableCell = forwardRef<
  HTMLTableCellElement,
  TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    role="cell"
    className={cn(
      "text-body h-11 px-4 py-2 text-[var(--color-text-primary)]",
      className
    )}
    {...props}
  />
));
TableCell.displayName = "TableCell";
