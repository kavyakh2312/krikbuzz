import { memo, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { Icon } from './icons.jsx';
import { AiTag, Button, IconButton, Problem } from './ui.jsx';

const IDEAS = ['Who is the top scorer?', 'Who has the most wickets?', 'What happened last ball?', 'How big is this partnership?', 'Which was the most expensive over?'];
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

function speak(text) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-IN';
  speechSynthesis.speak(u);
}

/** Figures stand out, so an answer can be read at a glance. */
const Figures = ({ text }) => text.split(/(\d+(?:[./]\d+)*%?)(?!\d|st|nd|rd|th)/).map((part, i) => (i % 2 ? <b className="num" key={i}>{part}</b> : part));

function Answer({ x, onRetry }) {
  if (x.error) return <Problem action={<Button size="sm" onClick={() => onRetry(x)}>Try again</Button>}>{x.error}</Problem>;
  if (!x.answer) return <p className="checking"><span className="spinner" aria-hidden="true" />Checking the scorebook</p>;
  return (
    <div className={x.answered ? 'answer' : 'answer refused'}>
      <p className="answer-text">{x.answered ? <Figures text={x.answer} /> : x.answer}</p>
      <div className="answer-foot">
        {/* Only claim AI when the AI really wrote the sentence. The figures always come from the stored balls. */}
        {x.answered && <span className="muted small">{x.wordedBy === 'ai' ? <>Worded by <AiTag what="The AI wrote this sentence. The figures come from the stored balls." /></> : 'Straight from the scorebook'}{x.at && <span className="num">, after {x.at}</span>}</span>}
        {window.speechSynthesis && <IconButton icon="sound" label="Read the answer aloud" tip="Read aloud" onClick={() => speak(x.answer)} />}
      </div>
    </div>
  );
}

/** `thread` lives in the page, so answers are still here after a look at another tab. */
export const Ask = memo(function Ask({ matchId, thread, setThread, labelOf }) {
  const { user, askToLogin } = useAuth();
  const [question, setQuestion] = useState('');
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState('');
  const mic = useRef(null);
  const busy = thread.some((x) => x.pending);
  useEffect(() => () => { mic.current?.abort(); window.speechSynthesis?.cancel(); }, []);

  async function ask(q, { aloud = false, id = Date.now() } = {}) {
    const text = q.trim();
    if (!text || busy) return;
    if (!user) { askToLogin('Create an account to ask the match.'); return; }
    setQuestion('');
    setThread((t) => [{ id, q: text, pending: true }, ...t.filter((x) => x.id !== id)].slice(0, 20));
    let patch;
    try {
      patch = await api(`/matches/${matchId}/ask`, { method: 'POST', body: { question: text } });
      patch.at = labelOf(patch.asOfSeq);
      if (aloud) speak(patch.answer);
    } catch (e) { patch = { error: e.message }; }
    setThread((t) => t.map((x) => (x.id === id ? { ...x, ...patch, pending: false } : x)));
  }

  function listen() {
    if (listening) { mic.current.stop(); return; }
    if (!user) { askToLogin('Create an account to ask the match.'); return; }
    setMicError('');
    const r = new Recognition();
    mic.current = r;
    r.lang = 'en-IN';
    r.interimResults = true;
    r.onresult = (e) => {
      const said = [...e.results].map((x) => x[0].transcript).join('');
      setQuestion(said);
      if (e.results[e.results.length - 1].isFinal) ask(said, { aloud: true });
    };
    r.onerror = (e) => e.error !== 'aborted' && setMicError(e.error === 'not-allowed' ? 'Allow the microphone in your browser to ask by voice.' : "Didn't catch that. Try again, or type it.");
    r.onend = () => setListening(false);
    r.start();
    setListening(true);
  }

  return (
    <section className="ask" aria-labelledby="ask-title">
      <div>
        <h2 id="ask-title">Ask the match</h2>
        <p className="muted">Answers use this match&rsquo;s stored balls. If the data doesn&rsquo;t say, neither will we.</p>
      </div>
      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <div className="ask-box">
          <label className="sr" htmlFor="ask-text">Your question</label>
          <input id="ask-text" value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} placeholder={listening ? 'Listening' : 'Who is the top scorer?'} autoComplete="off" enterKeyHint="go" />
          {Recognition && <button type="button" className={`icon-btn mic${listening ? ' on' : ''}`} aria-pressed={listening} aria-label="Ask by voice" data-tip={listening ? 'Stop' : 'Ask by voice'} onClick={listen}><Icon name="mic" /></button>}
        </div>
        <Button type="submit" variant="primary" size="lg" disabled={busy} busy={busy}>Ask</Button>
      </form>
      {micError && <Problem>{micError}</Problem>}
      <div className="ideas" role="group" aria-label="Suggested questions">{IDEAS.map((q) => <button type="button" className="chip" key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}</div>
      <ol className="answers" aria-live="polite">
        {thread.map((x) => <li key={x.id}><p className="question">{x.q}</p><Answer x={x} onRetry={({ q, id }) => ask(q, { id })} /></li>)}
      </ol>
    </section>
  );
});
