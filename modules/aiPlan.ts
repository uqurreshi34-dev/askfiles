/**
 * Ask AI plans, checked on the phone before anyone sees them.
 *
 * The backend already checks every plan (api/plan.py). This checks it again,
 * because the phone is the one that touches files and must never trust a
 * network answer: a plan can only shrink here, never grow or be "fixed".
 *
 *   - Only files the app itself offered can appear, by the short id the app
 *     gave them ('f1', 'f2'...). The model never sees or returns a path.
 *   - Only 'move' and 'trash'. There is no permanent delete.
 *   - Each file at most once, at most MAX_ACTIONS actions.
 *   - A move folder must be a readable path the app understands
 *     ('Internal storage/...' or 'SD card/...'), made of plain folder names:
 *     no '..', no hidden folders, nothing under Android/.
 *   - Files in the Vault, Trash, app storage, Android/ or hidden folders are
 *     never offered in the first place.
 *
 * Pure functions with no app imports, so they run under plain Node for the
 * tests in tests/aiPlan.test.mjs. Every step is one pass with Map/Set
 * lookups: no loop inside a loop, whatever the plan or file count.
 */

export const MAX_ACTIONS = 100;
export const MAX_FILES = 300;
const MAX_SEGMENT_CHARS = 64;
const MAX_SEGMENTS = 6;

export const INTERNAL_ROOT = '/storage/emulated/0';
const INTERNAL_LABEL = 'Internal storage';
const SD_LABEL = 'SD card';

/** Top-level folders owned by the system or other apps. */
const BLOCKED_TOP = new Set(['android', 'lost.dir', '.thumbnails']);
/** Characters Android, FAT and exFAT refuse, plus control characters. */
const BAD_SEGMENT = /[\\/:*?"<>|\u0000-\u001f\u007f]/;
const ID = /^f\d{1,4}$/;

export type Candidate = {
  /** file:// URI or absolute path. */
  uri: string;
  name: string;
  /** Readable size, e.g. '3.2 MB'. Optional. */
  size?: string;
};

/** One line of the list sent to the backend. */
export type PlanFile = { id: string; name: string; folder: string; size: string };

export type SafeAction =
  | { action: 'move'; id: string; uri: string; name: string; from: string; destinationDir: string; folder: string }
  | { action: 'trash'; id: string; uri: string; name: string; from: string };

export type CheckedPlan = { summary: string; actions: SafeAction[]; dropped: number };

function toPlainPath(uri: string): string {
  const raw = uri.startsWith('file://') ? uri.slice(7) : uri;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** '/storage/emulated/0' or '/storage/ABCD-1234', or null for anything else. */
function volumeRoot(path: string): string | null {
  if (path === INTERNAL_ROOT || path.startsWith(INTERNAL_ROOT + '/')) return INTERNAL_ROOT;
  const match = /^\/storage\/([^/]+)(?:\/|$)/.exec(path);
  if (!match || match[1] === 'emulated' || match[1] === 'self') return null;
  return `/storage/${match[1]}`;
}

function cleanSegment(segment: string): string | null {
  const s = segment.trim();
  if (!s || s === '.' || s === '..' || s.startsWith('.')) return null;
  if (s.length > MAX_SEGMENT_CHARS || BAD_SEGMENT.test(s)) return null;
  return s;
}

/**
 * The only places under Android/ a file may be offered FROM: the WhatsApp,
 * WhatsApp Business and Telegram media folders the Cleaner scans. Since
 * Android 11 that is where their photos and videos live. Nothing may ever be
 * moved INTO Android/ (see destinationFor), and the rest of it stays off.
 */
const OFFERABLE_UNDER_ANDROID = [
  'android/media/com.whatsapp/whatsapp/media/',
  'android/media/com.whatsapp.w4b/whatsapp business/media/',
  'android/media/org.telegram.messenger/telegram/',
];

/** True for a path the AI may act on: on shared storage, not system or hidden. */
export function isOfferable(path: string): boolean {
  const root = volumeRoot(path);
  if (!root) return false;
  const rel = path.slice(root.length).replace(/^\/+/, '');
  const parts = rel.split('/').filter(Boolean);
  if (parts.length === 0) return false;
  if (BLOCKED_TOP.has(parts[0].toLowerCase())) {
    const lower = rel.toLowerCase();
    if (!OFFERABLE_UNDER_ANDROID.some(prefix => lower.startsWith(prefix))) return false;
  }
  // Hidden folders and the file itself if hidden (.nomedia, .thumbnails...).
  return parts.every(p => !p.startsWith('.'));
}

/** The readable folder a file sits in, the same words the Activity log uses. */
export function readableFolderOf(path: string): string {
  const root = volumeRoot(path);
  const parent = path.slice(0, path.lastIndexOf('/'));
  if (!root) return parent;
  const label = root === INTERNAL_ROOT ? INTERNAL_LABEL : SD_LABEL;
  const rest = parent.slice(root.length).replace(/^\/+/, '');
  return rest ? `${label}/${rest}` : label;
}

/**
 * A readable destination turned into an absolute folder, or null.
 * 'SD card/...' is only accepted for a file already on an SD card, and maps
 * to that same card: the readable name does not say which card it is.
 */
export function destinationFor(folder: unknown, sourcePath: string): string | null {
  if (typeof folder !== 'string' || folder.length > 512) return null;
  const text = folder.trim().replace(/^\/+|\/+$/g, '');
  let root: string | null = null;
  let rest = '';
  if (text === INTERNAL_LABEL || text.startsWith(INTERNAL_LABEL + '/')) {
    root = INTERNAL_ROOT;
    rest = text.slice(INTERNAL_LABEL.length);
  } else if (text === SD_LABEL || text.startsWith(SD_LABEL + '/')) {
    const sourceRoot = volumeRoot(sourcePath);
    if (!sourceRoot || sourceRoot === INTERNAL_ROOT) return null;
    root = sourceRoot;
    rest = text.slice(SD_LABEL.length);
  }
  if (!root) return null;

  const parts = rest.split('/').filter(p => p.length > 0);
  if (parts.length > MAX_SEGMENTS) return null;
  const cleaned: string[] = [];
  for (const part of parts) {
    const c = cleanSegment(part);
    if (c === null) return null;
    cleaned.push(c);
  }
  if (cleaned.length && BLOCKED_TOP.has(cleaned[0].toLowerCase())) return null;
  return cleaned.length ? `${root}/${cleaned.join('/')}` : root;
}

/**
 * The files offered to the AI, numbered. Anything not offerable is left out
 * here, so the model never even hears of it. Duplicates (same path) once.
 */
export function buildPlanFiles(candidates: Candidate[]): {
  files: PlanFile[];
  byId: Map<string, Candidate & { path: string }>;
} {
  const files: PlanFile[] = [];
  const byId = new Map<string, Candidate & { path: string }>();
  const seen = new Set<string>();
  for (const c of candidates) {
    if (files.length >= MAX_FILES) break;
    if (!c || typeof c.uri !== 'string' || typeof c.name !== 'string' || !c.name.trim()) continue;
    const path = toPlainPath(c.uri);
    if (seen.has(path) || !isOfferable(path)) continue;
    seen.add(path);
    const id = `f${files.length + 1}`;
    files.push({ id, name: c.name, folder: readableFolderOf(path), size: c.size ?? '' });
    byId.set(id, { ...c, path });
  }
  return { files, byId };
}

/** The backend's plan, checked again against what this phone offered. */
export function checkPlan(
  plan: unknown,
  byId: Map<string, Candidate & { path: string }>,
): CheckedPlan {
  const data = plan && typeof plan === 'object' ? (plan as Record<string, unknown>) : {};
  const summary = typeof data.summary === 'string' ? data.summary.slice(0, 500) : '';
  const list = Array.isArray(data.actions) ? data.actions : [];

  const actions: SafeAction[] = [];
  const used = new Set<string>();
  let dropped = 0;

  for (const raw of list) {
    const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    const id = a && typeof a.id === 'string' ? a.id : '';
    const file = ID.test(id) ? byId.get(id) : undefined;
    if (actions.length >= MAX_ACTIONS || !a || !file || used.has(id)) {
      dropped++;
      continue;
    }
    if (a.action === 'trash') {
      actions.push({ action: 'trash', id, uri: file.uri, name: file.name, from: readableFolderOf(file.path) });
    } else if (a.action === 'move') {
      const dir = destinationFor(a.folder, file.path);
      const current = file.path.slice(0, file.path.lastIndexOf('/'));
      if (!dir || dir === current) {
        dropped++;
        continue;
      }
      actions.push({
        action: 'move', id, uri: file.uri, name: file.name, from: readableFolderOf(file.path),
        destinationDir: dir, folder: readableFolderOf(`${dir}/${file.name}`),
      });
    } else {
      dropped++;
      continue;
    }
    used.add(id);
  }

  return { summary, actions, dropped };
}

// ── Telling an instruction from a question ─────────────────────────────────

const ACTION_EN = /\b(move|put|bin|trash|delete|remove|get rid of|send)\b/i;
const ACTION_WORDS = [
  // Arabic: move, put, delete, wipe, remove, get rid of, throw, (to the) trash
  'انقل', 'ضع', 'احذف', 'امسح', 'أزل', 'تخلص', 'ارم', 'المهملات',
  // Hindi: move, take to, put, delete, remove, erase, trash
  'मूव', 'ले जा', 'डाल', 'डिलीट', 'हटा', 'मिटा', 'ट्रैश',
];
const QUESTION_EN = /^\s*(what|which|how|why|should|where|when|is|are|does|did|do i)\b/i;
const QUESTION_WORDS = [
  'ما ', 'ماذا', 'كم ', 'كيف', 'لماذا', 'هل يجب', 'أين', 'متى', 'أي ',
  'क्या मुझे', 'कितन', 'कौन', 'कैसे', 'क्यों', 'कहाँ',
];

/**
 * True when the user is asking AskFiles to DO something to files ("move my
 * old screenshots into Old"), not asking about them ("should I delete my
 * APKs?"). A question still gets a normal answer; only an instruction asks
 * for a plan, and a plan still needs the user's approval.
 */
export function isActionRequest(text: string): boolean {
  const q = text.trim();
  if (!q) return false;
  const lower = q.toLowerCase();
  if (QUESTION_EN.test(q) || QUESTION_WORDS.some(w => lower.startsWith(w))) return false;
  return ACTION_EN.test(q) || ACTION_WORDS.some(w => lower.includes(w));
}
