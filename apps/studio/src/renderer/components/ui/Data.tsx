// Technical data views: key/value metadata lists, tables and digests. Monospace for identifiers and hashes.
import { useState, type ReactNode } from 'react';

export interface MetaItem {
  readonly label: string;
  readonly value: ReactNode;
  readonly mono?: boolean | undefined;
}

export function MetaList({ items, className }: { readonly items: readonly MetaItem[]; readonly className?: string }) {
  return (
    <dl className={`meta-list${className ? ` ${className}` : ''}`}>
      {items.map((item) => (
        <div className="meta-list__row" key={item.label}>
          <dt>{item.label}</dt>
          <dd className={item.mono ? 'mono' : undefined}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface Column<T> {
  readonly key: string;
  readonly header: string;
  readonly render: (row: T) => ReactNode;
  readonly mono?: boolean | undefined;
  readonly align?: ('start' | 'end') | undefined;
  // Free text that may wrap; other columns keep their values on one line.
  readonly wrap?: boolean | undefined;
}

export function DataTable<T>({ caption, columns, rows, rowKey, emptyText = 'No rows.' }: { readonly caption: string; readonly columns: readonly Column<T>[]; readonly rows: readonly T[]; readonly rowKey: (row: T) => string; readonly emptyText?: string }) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table className="data-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={c.align === 'end' ? 'align-end' : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="data-table__empty">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((c) => (
                  <td key={c.key} className={[c.mono ? 'mono' : '', c.align === 'end' ? 'align-end' : '', c.wrap ? 'wrap' : ''].filter(Boolean).join(' ') || undefined}>
                    {c.render(row)}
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

// Shortens a sha256:<hex> digest for display. The full value is always available: on hover (title), to assistive
// technology, and on screen through the expand button (keyboard operable).
export function Digest({ value, full = false }: { readonly value: string; readonly full?: boolean | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const hex = value.startsWith('sha256:') ? value.slice(7) : value;
  const shortened = full || hex.length <= 20 ? null : `${value.startsWith('sha256:') ? 'sha256:' : ''}${hex.slice(0, 12)}…${hex.slice(-6)}`;
  if (shortened === null)
    return (
      <code className="digest digest--full" title={value}>
        {value}
      </code>
    );
  return (
    <span className={`digest-wrap${expanded ? ' is-expanded' : ''}`}>
      <code className="digest" title={value}>
        <span aria-hidden={!expanded || undefined}>{expanded ? value : shortened}</span>
        {expanded ? null : <span className="visually-hidden">{value}</span>}
      </code>
      <button type="button" className="digest__toggle" aria-expanded={expanded} aria-label={expanded ? 'Shorten digest' : 'Show full digest'} onClick={() => setExpanded((v) => !v)}>
        {expanded ? '−' : '+'}
      </button>
    </span>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
