// Form controls with visible labels, linked help and error text (aria-describedby / aria-invalid).
import { useId, type ReactNode } from 'react';

interface FieldShell {
  readonly label: string;
  readonly help?: string | undefined;
  readonly error?: string | undefined;
  readonly required?: boolean | undefined;
}

function describedBy(helpId: string, errorId: string, help?: string, error?: string): string | undefined {
  const ids = [help ? helpId : '', error ? errorId : ''].filter(Boolean).join(' ');
  return ids.length > 0 ? ids : undefined;
}

function Shell({ id, label, help, error, required, children }: FieldShell & { readonly id: string; readonly children: ReactNode }) {
  return (
    <div className={`field${error ? ' field--invalid' : ''}`}>
      <label className="field__label" htmlFor={id}>
        {label}
        {required ? (
          <span className="field__required">
            <span aria-hidden="true"> *</span>
            <span className="visually-hidden"> (required)</span>
          </span>
        ) : null}
      </label>
      {children}
      {help ? (
        <p className="field__help" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={`${id}-error`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({ label, help, error, required, value, onChange, placeholder, mono, maxLength }: FieldShell & { readonly value: string; readonly onChange: (v: string) => void; readonly placeholder?: string | undefined; readonly mono?: boolean | undefined; readonly maxLength?: number }) {
  const id = useId();
  return (
    <Shell id={id} label={label} help={help} error={error} required={required}>
      <input
        id={id}
        className={`input${mono ? ' mono' : ''}`}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
        aria-describedby={describedBy(`${id}-help`, `${id}-error`, help, error)}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        autoComplete="off"
      />
    </Shell>
  );
}

export function TextArea({ label, help, error, required, value, onChange, rows = 3, maxLength }: FieldShell & { readonly value: string; readonly onChange: (v: string) => void; readonly rows?: number | undefined; readonly maxLength?: number }) {
  const id = useId();
  return (
    <Shell id={id} label={label} help={help} error={error} required={required}>
      <textarea
        id={id}
        className="input textarea"
        value={value}
        rows={rows}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
        aria-describedby={describedBy(`${id}-help`, `${id}-error`, help, error)}
        onChange={(e) => onChange(e.target.value)}
      />
    </Shell>
  );
}

export function NumberField({ label, help, error, required, value, onChange, min, max }: FieldShell & { readonly value: number; readonly onChange: (v: number) => void; readonly min: number; readonly max: number }) {
  const id = useId();
  return (
    <Shell id={id} label={label} help={help} error={error} required={required}>
      <input
        id={id}
        className="input input--number"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={Number.isFinite(value) ? value : ''}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(`${id}-help`, `${id}-error`, help, error)}
        onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
      />
    </Shell>
  );
}

export function SelectField<T extends string>({ label, help, error, required, value, onChange, options }: FieldShell & { readonly value: T; readonly onChange: (v: T) => void; readonly options: readonly { readonly value: T; readonly label: string }[] }) {
  const id = useId();
  return (
    <Shell id={id} label={label} help={help} error={error} required={required}>
      <select
        id={id}
        className="input select"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(`${id}-help`, `${id}-error`, help, error)}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Shell>
  );
}

export function Toggle({ label, help, checked, onChange }: { readonly label: string; readonly help?: string | undefined; readonly checked: boolean; readonly onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="toggle-row">
      <div>
        <span className="field__label" id={`${id}-label`}>
          {label}
        </span>
        {help ? (
          <p className="field__help" id={`${id}-help`}>
            {help}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={help ? `${id}-help` : undefined}
        className={`toggle${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle__thumb" aria-hidden="true" />
        <span className="toggle__text">{checked ? 'On' : 'Off'}</span>
      </button>
    </div>
  );
}

export function RadioGroup<T extends string>({ label, value, onChange, options, name }: { readonly label: string; readonly value: T; readonly onChange: (v: T) => void; readonly name: string; readonly options: readonly { readonly value: T; readonly label: string; readonly description?: string }[] }) {
  return (
    <fieldset className="radio-group">
      <legend className="field__label">{label}</legend>
      <div className="radio-group__options">
        {options.map((o) => (
          <label key={o.value} className={`radio-card${value === o.value ? ' is-selected' : ''}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="radio-card__label">{o.label}</span>
            {o.description ? <span className="radio-card__description">{o.description}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
