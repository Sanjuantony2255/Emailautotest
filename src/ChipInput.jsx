import { useState } from 'react';
import { X } from 'lucide-react';

/**
 * A text box that turns what you type or paste into removable chips.
 * `parse(text, items)` returns { items, invalid, note }: the new full list, rejected parts, and an optional message.
 * Enter, Tab or a separator (`separators`, by default comma, semicolon, space or new line) adds what is typed;
 * pasting a list adds all of it; Backspace in an empty box removes the last chip. Separators are handled as the
 * text changes rather than on key presses, because phone keyboards do not report which key was pressed.
 */
export default function ChipInput({
  id, items, onChange, parse, placeholder, disabled, chipState = () => null, label, separators = /[\s,;]/,
}) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');

  /** Adds the chips in `value`. Returns the rejected text, left in the box to be corrected. */
  const commit = (value) => {
    if (!value.trim()) {
      setText('');
      return '';
    }
    const result = parse(value, items);
    if (result.items.length !== items.length) onChange(result.items);
    const notes = [];
    if (result.invalid.length > 0) notes.push(`Not added: ${result.invalid.join(', ')}`);
    if (result.note) notes.push(result.note);
    // A clean add leaves an earlier warning in place, so it is not gone before it is read.
    if (notes.length > 0) setMessage(notes.join('. '));
    const rejected = result.invalid.join(' ');
    setText(rejected);
    return rejected;
  };

  const onInput = (event) => {
    const value = event.target.value;
    // Everything up to the last separator is complete; the rest is still being typed.
    const last = Math.max(...[...value].map((char, index) => (separators.test(char) ? index : -1)));
    if (last < 0) {
      setText(value);
      return;
    }
    // Rejected parts are named in the message and dropped, so they are not re-checked on every key press.
    commit(value.slice(0, last));
    setText(value.slice(last + 1));
  };

  const onKeyDown = (event) => {
    const value = event.currentTarget.value;
    if (event.key === 'Enter' || (event.key === 'Tab' && value.trim())) {
      event.preventDefault();
      commit(value);
    } else if (event.key === 'Backspace' && !value && items.length > 0) {
      onChange(items.slice(0, -1));
    }
  };

  const remove = (item) => {
    onChange(items.filter((other) => other !== item));
    setMessage('');
  };

  return (
    <div>
      <div className={`chip-input ${disabled ? 'is-disabled' : ''}`} onClick={(event) => event.currentTarget.querySelector('input')?.focus()}>
        {items.map((item) => {
          const state = chipState(item);
          return (
            <span key={item} className={`chip ${state?.className ?? ''}`} title={state?.title}>
              <span className="chip-text">{item}</span>
              {state?.label && <span className="chip-state">{state.label}</span>}
              <button type="button" aria-label={`Remove ${item}`} onClick={() => remove(item)} disabled={disabled}>
                <X size={14} />
              </button>
            </span>
          );
        })}
        <input
          id={id}
          type="text"
          aria-label={label}
          autoComplete="off"
          spellCheck="false"
          value={text}
          disabled={disabled}
          placeholder={items.length === 0 ? placeholder : ''}
          onChange={onInput}
          onKeyDown={onKeyDown}
          onBlur={(event) => commit(event.target.value)}
        />
      </div>
      {message && <p className="chip-message text-error" role="alert">{message}</p>}
    </div>
  );
}
