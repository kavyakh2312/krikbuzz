import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../context/auth.jsx';
import { Icon } from './icons.jsx';
import { Button, IconButton, Problem, Segmented } from './ui.jsx';

/** The browser's own dialog: it traps focus, closes on Escape and gives focus back. */
function Dialog({ open, onClose, title, className = '', children }) {
  const ref = useRef(null);
  const pressed = useRef(false);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (open && !d.open) {
      d.showModal();
      d.querySelector('input, [data-focus]')?.focus();
    } else if (!open && d.open) d.close();
  }, [open]);
  // Only a press that starts outside closes it, so dragging over text to select it doesn't.
  return (
    <dialog ref={ref} className={`dialog ${className}`} aria-labelledby={id} onClose={onClose}
      onPointerDown={(e) => { pressed.current = e.target === ref.current; }} onClick={(e) => { if (pressed.current && e.target === ref.current) onClose(); }}>
      <div className="dialog-head"><h2 id={id}>{title}</h2><IconButton icon="close" label="Close" tip={null} onClick={onClose} /></div>
      {children}
    </dialog>
  );
}

export function Field({ label, hint, error, as: Control = 'input', children, ...rest }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <Control id={id} aria-invalid={error ? true : undefined} aria-describedby={hint || error ? `${id}-note` : undefined} {...rest}>{children}</Control>
      {(hint || error) && <p className={error ? 'field-error' : 'hint'} id={`${id}-note`}>{error && <Icon name="alert" size={16} />}{error || hint}</p>}
    </div>
  );
}

export function ConfirmDialog({ open, title, action, busy, onConfirm, onCancel, children }) {
  return (
    <Dialog open={open} onClose={onCancel} title={title}>
      <div className="dialog-body">{children}</div>
      <div className="dialog-foot">
        <Button onClick={onCancel} data-focus="">Cancel</Button>
        <Button variant="danger" busy={busy} disabled={busy} onClick={onConfirm}>{action}</Button>
      </div>
    </Dialog>
  );
}

const CHECKS = {
  name: (el) => (el.value.trim() ? '' : 'Enter a name. Other fans will see it.'),
  email: (el) => (el.value.trim() && el.validity.valid ? '' : 'Enter an email address, like priya@example.com.'),
  password: (el, mode) => (mode === 'login' ? (el.value ? '' : 'Enter your password.') : el.value.length >= 6 ? '' : 'Use 6 characters or more.'),
};
const MODES = [['signup', 'Create account'], ['login', 'Log in']];

export function LoginDialog() {
  const { prompt, closeLogin, submit } = useAuth();
  const [last, setLast] = useState(null); // keeps the words in place while the dialog fades out
  const [mode, setMode] = useState('signup');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  // Before it opens, not after: the dialog puts the focus in its first field, so the right fields must be there.
  if (prompt && prompt !== last) { setLast(prompt); setMode(prompt.mode); setErrors({}); setShown(false); }

  const swap = (to) => { setMode(to); setErrors({}); };
  const clear = (e) => { const { name } = e.target; if (errors[name] || errors.form) setErrors(({ [name]: _, form: __, ...rest }) => rest); };

  async function onSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const inputs = [...form.querySelectorAll('input[name]')];
    const wrong = Object.fromEntries(inputs.map((el) => [el.name, CHECKS[el.name](el, mode)]).filter(([, text]) => text));
    setErrors(wrong);
    if (Object.keys(wrong).length) { inputs.find((el) => wrong[el.name]).focus(); return; }
    setBusy(true);
    try {
      await submit(mode, Object.fromEntries(new FormData(form)));
      form.reset();
    } catch (e) {
      const [, field, text] = e.message.match(/^(name|email|password): (.+)$/) ?? [];
      if (field) setErrors({ [field]: `${field[0].toUpperCase()}${field.slice(1)} ${text}.` });
      else setErrors(e.code === 'email_taken' ? { email: e.message } : { form: e.message });
    } finally { setBusy(false); }
  }
  const signup = mode === 'signup';
  return (
    <Dialog open={prompt !== null} onClose={closeLogin} title={signup ? 'Create your account' : 'Log in'} className="login">
      <form className="dialog-body form" onSubmit={onSubmit} onInput={clear} noValidate>
        {last?.why && <p className="muted">{last.why}</p>}
        <Segmented label="New or returning" options={MODES} value={mode} onChange={swap} className="even" />
        {signup && <Field label="Name" hint="Other fans see this in the chat." name="name" autoComplete="nickname" maxLength={40} error={errors.name} />}
        <Field label="Email" name="email" type="email" inputMode="email" autoComplete="email" error={errors.email} />
        <div className="with-peek">
          <Field label="Password" hint={signup ? '6 characters or more.' : undefined} name="password" type={shown ? 'text' : 'password'} maxLength={72} autoComplete={signup ? 'new-password' : 'current-password'} error={errors.password} />
          <button type="button" className="icon-btn" aria-label="Show password" aria-pressed={shown} onClick={() => setShown(!shown)}><Icon name="eye" /></button>
        </div>
        {errors.form && <Problem>{errors.form}</Problem>}
        <Button type="submit" variant="primary" size="lg" busy={busy} disabled={busy}>{signup ? 'Create account' : 'Log in'}</Button>
      </form>
    </Dialog>
  );
}
