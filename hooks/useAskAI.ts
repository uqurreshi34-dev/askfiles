import { useState, useRef } from 'react';
import { getLanguage } from '@/modules/appLanguage';
import { searchText } from '@/modules/i18n/searchText';
import type { PlanFile } from '@/modules/aiPlan';

const BACKEND_URL = 'https://askfiles-backend.onrender.com';
const API_KEY = process.env.EXPO_PUBLIC_ASKFILES_API_KEY ?? '';

export function useAskAI() {
  const [answer, setAnswer] = useState('');
  const [thinking, setThinking] = useState(false);
  const askingRef = useRef(false);
  const lastAskTime = useRef(0);
  const [cooldown, setCooldown] = useState(0);

  function reset() {
    setAnswer('');
    setThinking(false);
    askingRef.current = false;
  }

  async function ask(question: string, context: string) {
    if (askingRef.current) return;
    const now = Date.now();
    if (now - lastAskTime.current < 10000) return;
    lastAskTime.current = now;
    askingRef.current = true;
    setThinking(true);
    setAnswer('');
    setCooldown(10);
    const interval = setInterval(() => {
      setCooldown(prev => {
        if (prev <= 1) { clearInterval(interval); return 0; }
        return prev - 1;
      });
    }, 1000);
    // The reply comes back in the app's language (the backend checks the value).
    const language = getLanguage();
    const t = searchText(language);
    try {
      const response = await fetch(`${BACKEND_URL}/api/ask-ai/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': API_KEY,
        },
        body: JSON.stringify({ question, context, language }),
      });

      const data = await response.json();

      if (data.error) {
        // The server's wording is English: shown as before in English,
        // and in the app's language otherwise.
        setAnswer(language === 'en' ? `Error: ${data.error}` : response.status === 429 ? t.aiBusy : t.aiUnavailable);
        return;
      }

      setAnswer(data.answer ?? t.aiNoAnswer);
    } catch (e) {
      setAnswer(t.aiOffline);
    } finally {
      setThinking(false);
      askingRef.current = false;
    }
  }

  /**
   * Ask for a plan of file actions. Shares ask()'s one-at-a-time guard and
   * 10-second cooldown. The plan's summary becomes the answer text; the plan
   * itself is returned unchecked -- the caller must pass it through
   * checkPlan (modules/aiPlan) before showing or running anything.
   */
  async function askPlan(instruction: string, files: PlanFile[]): Promise<unknown | null> {
    if (askingRef.current) return null;
    const now = Date.now();
    if (now - lastAskTime.current < 10000) return null;
    lastAskTime.current = now;
    askingRef.current = true;
    setThinking(true);
    setAnswer('');
    setCooldown(10);
    const interval = setInterval(() => {
      setCooldown(prev => {
        if (prev <= 1) { clearInterval(interval); return 0; }
        return prev - 1;
      });
    }, 1000);
    const language = getLanguage();
    const t = searchText(language);
    try {
      const response = await fetch(`${BACKEND_URL}/api/ask-ai/plan/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': API_KEY },
        body: JSON.stringify({ instruction, files, language }),
      });
      const data = await response.json();
      if (data.error || !data.plan) {
        setAnswer(language === 'en' && data.error ? `Error: ${data.error}` : response.status === 429 ? t.aiBusy : t.aiUnavailable);
        return null;
      }
      const summary = typeof data.plan.summary === 'string' ? data.plan.summary : '';
      setAnswer(summary || t.aiNoAnswer);
      // The server's own folder and action checks: checkPlan refuses a plan
      // the server flagged.
      return { ...data.plan, guessed: data.guessed, mismatched: data.mismatched };
    } catch {
      setAnswer(t.aiOffline);
      return null;
    } finally {
      setThinking(false);
      askingRef.current = false;
    }
  }

  return { answer, thinking, cooldown, ask, askPlan, reset };
}
