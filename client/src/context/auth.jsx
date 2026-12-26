import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, session } from '../services/api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => session.get()?.user ?? null);
  const [prompt, setPrompt] = useState(null); // { why, mode } while the login dialog is open

  const save = useCallback((s) => {
    session.set(s);
    setUser(s?.user ?? null);
  }, []);

  useEffect(() => {
    const expired = () => { save(null); setPrompt({ why: 'Your session ended. Log in again to carry on.', mode: 'login' }); };
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, [save]);

  const value = useMemo(() => ({
    user, prompt,
    askToLogin: (why = '', mode = 'signup') => setPrompt({ why, mode }),
    closeLogin: () => setPrompt(null),
    logout: () => save(null),
    async submit(mode, body) {
      save(await api(`/auth/${mode}`, { method: 'POST', body }));
      setPrompt(null);
    },
  }), [user, prompt, save]);
  return <AuthContext value={value}>{children}</AuthContext>;
}
