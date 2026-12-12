import { forwardRef, useState } from 'react';
import { TextField, type TextFieldProps } from './TextField';

// A password input with an accessible show/hide button (a real <button type="button">, so it
// never submits the form and is reachable by keyboard).
export const PasswordField = forwardRef<
  HTMLInputElement,
  Omit<TextFieldProps, 'type' | 'trailing'>
>(function PasswordField(props, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      ref={ref}
      type={visible ? 'text' : 'password'}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="rounded px-2 py-1 text-sm font-medium text-orange-800"
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      }
    />
  );
});
