import { memo, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { Icon } from './icons.jsx';
import { Button, Notice, Problem, Skeleton } from './ui.jsx';

const LONGEST = 280;
const GAP = 3 * 60_000; // messages closer than this from one fan share a name
const time = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const Message = memo(function Message({ m, own, follows }) {
  return (
    <li className={`message${own ? ' own' : ''}${follows ? ' follows' : ''}`}>
      {!follows && <p className="from"><b>{own ? 'You' : m.name}</b> <time dateTime={m.at}>{time(m.at)}</time></p>}
      <p className="text">{m.text}</p>
    </li>
  );
});

export const Chat = memo(function Chat({ matchId, messages, state, addChat, onRetry, live }) {
  const { user, askToLogin } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(''); // the message being checked and sent
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);
  const [below, setBelow] = useState(false); // new messages the reader hasn't scrolled down to
  const list = useRef(null);
  const stick = useRef(true);
  const seen = useRef(0);

  const toEnd = () => { stick.current = true; setBelow(false); list.current.scrollTop = list.current.scrollHeight; };
  useEffect(() => {
    if (stick.current) toEnd();
    else if (messages.length > seen.current) setBelow(true);
    seen.current = messages.length;
  }, [messages, sending]);
  useEffect(() => {
    if (!wait) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send(event) {
    event.preventDefault();
    if (!user) { askToLogin('Create an account to join the chat.'); return; }
    const body = text.trim();
    if (!body || sending || wait || !live) return;
    stick.current = true;
    setSending(body);
    setText('');
    setError('');
    try {
      addChat((await api(`/matches/${matchId}/chat`, { method: 'POST', body: { text: body } })).message);
    } catch (e) {
      setError(e.message);
      setText((now) => now || body); // give it back, to change or send again
      if (e.status === 429) setWait(e.retryAfter ?? 5);
    } finally { setSending(''); }
  }
  const left = LONGEST - text.length;
  return (
    <section className="chat" aria-label="Fan chat">
      <h2>Fan chat</h2>
      <div className="messages" ref={list} role="log" aria-label="Messages" tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (stick.current) setBelow(false); }}>
        {state === 'loading' && <Skeleton lines={4} label="Loading messages" />}
        {state === 'failed' && <Notice title="The chat didn’t load" action={<Button onClick={onRetry}>Try again</Button>}>Check your connection. The live score isn&rsquo;t affected.</Notice>}
        {state === 'ready' && !messages.length && !sending && <Notice title="Quiet in the stands">Say something about the match to start the chat.</Notice>}
        <ol>
          {messages.map((m, i) => {
            const before = messages[i - 1];
            return <Message key={m.id} m={m} own={m.userId === user?.id} follows={before?.userId === m.userId && new Date(m.at) - new Date(before.at) < GAP} />;
          })}
          {sending && <li className="message own sending"><p className="from"><b>You</b> <span role="status">Sending</span></p><p className="text">{sending}</p></li>}
        </ol>
      </div>
      {below && <Button size="sm" className="below" icon="down" onClick={toEnd}>New messages</Button>}
      {error && <Problem>{error}</Problem>}
      <form className="composer" onSubmit={send}>
        <label className="sr" htmlFor="chat-text">Message</label>
        <input id="chat-text" value={text} maxLength={LONGEST} onChange={(e) => { setText(e.target.value); if (error) setError(''); }} placeholder={user ? 'Say something' : 'Log in to chat'} autoComplete="off" enterKeyHint="send" />
        {left <= 40 && <span className="left num" aria-hidden="true">{left}</span>}
        <button type="submit" className="send" aria-label="Send" disabled={wait > 0 || !live || Boolean(sending)}>{wait > 0 ? <span className="num">{wait}</span> : sending ? <span className="spinner" aria-hidden="true" /> : <Icon name="up" />}</button>
      </form>
      {!live ? <p className="muted small">You can send again when the connection is back.</p> : wait > 0 && !error && <p className="muted small" role="status">You can send again in a few seconds.</p>}
    </section>
  );
});
