import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold, Eraser, Heading2, Heading3, Italic, List, Minus, Pilcrow, Quote, Redo2, Replace, Search,
  Undo2, MessageSquareQuote, X,
} from 'lucide-react';

/**
 * The writer studio's manuscript editor.
 *
 * Formatting lives in a deliberately small HTML vocabulary (paragraphs,
 * headings, bold/italic, blockquote, lists, scene breaks and `span.dialogue`)
 * so chapter text survives saves, exports, the reader and AI round-trips. The
 * editor sanitises on every change, keeps the caret where the author left it,
 * and offers real undo/redo, search & replace, word count and shortcuts:
 *
 *   ⌘/Ctrl+B bold · I italic · Z undo · ⇧Z redo · F find/replace · S save
 */

const ALLOWED = new Set(['P', 'BR', 'H2', 'H3', 'STRONG', 'B', 'EM', 'I', 'U', 'BLOCKQUOTE', 'HR', 'UL', 'OL', 'LI', 'SPAN']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT']);
const hasMarkup = (value: string) => /<\/?(?:p|div|br|b|strong|i|em|u|ul|ol|li|h[1-6]|blockquote|hr|span)\b/i.test(value);

const escapeText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Rebuild an HTML fragment from the editor's allowlist (mirrors the server). */
export function sanitizeRich(value: string): string {
  if (!value) return '';
  const doc = new DOMParser().parseFromString(value, 'text/html');
  const clean = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeText(node.textContent || '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    if (DROP.has(el.tagName)) return '';
    const inner = Array.from(el.childNodes).map(clean).join('');
    if (el.tagName === 'BR') return '<br>';
    if (el.tagName === 'HR') return '<hr>';
    if (el.tagName === 'SPAN') {
      return el.classList.contains('dialogue') ? `<span class="dialogue">${inner}</span>` : inner;
    }
    if (el.tagName === 'DIV') return `<p>${inner}</p>`;
    // Normalise the browser's inline tags so saved prose is predictable.
    const tag = el.tagName === 'B' ? 'strong' : el.tagName === 'I' ? 'em' : el.tagName.toLowerCase();
    return ALLOWED.has(el.tagName) ? `<${tag}>${inner}</${tag}>` : inner;
  };
  return Array.from(doc.body.childNodes).map(clean).join('');
}

/** Plain text for counting, prompts and fallbacks (scene breaks become `* * *`). */
export function plainText(value: string): string {
  if (!value) return '';
  if (!hasMarkup(value)) return value;
  return value
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<hr\s*\/?\s*>/gi, '\n* * *\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

export const countWords = (value: string) => plainText(value).split(/\s+/).filter(Boolean).length;

/** HTML→editor content, keeping plain text safe (escaped, paragraphs preserved). */
const toEditorHtml = (value: string) => hasMarkup(value)
  ? sanitizeRich(value)
  : (value || '').split(/\n{2,}/).map(block => `<p>${escapeText(block).replace(/\n/g, '<br>')}</p>`).join('');

interface RichEditorProps {
  value: string;
  onChange: (value: string) => void;
  rich: boolean;
  onSave?: () => void;
  placeholder?: string;
  label?: string;
}

export default function RichEditor({ value, onChange, rich, onSave, placeholder = 'Every story begins with a single sentence…', label = 'Chapter manuscript' }: RichEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [find, setFind] = useState('');
  const [replaceWith, setReplaceWith] = useState('');
  const [notice, setNotice] = useState('');
  const [words, setWords] = useState(() => countWords(value));

  const safe = useMemo(() => toEditorHtml(value), [value]);

  useEffect(() => { setWords(countWords(value)); }, [value]);

  // Only touch the DOM when the external value differs, so typing never loses the caret.
  useEffect(() => {
    const element = ref.current;
    if (!element || !rich) return;
    if (element.innerHTML !== safe) element.innerHTML = safe;
  }, [safe, rich]);

  const emit = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const cleaned = sanitizeRich(element.innerHTML);
    setWords(countWords(cleaned));
    onChange(cleaned);
  }, [onChange]);

  const rememberSelection = () => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount && ref.current?.contains(selection.anchorNode)) savedRange.current = selection.getRangeAt(0).cloneRange();
  };

  // Selections made by keyboard, mouse *or* script (tests, command palette) all
  // need to survive a toolbar click, which moves focus to the button.
  useEffect(() => {
    if (!rich) return;
    const onSelectionChange = () => rememberSelection();
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [rich]);

  const restoreSelection = () => {
    const selection = window.getSelection();
    if (!selection || !savedRange.current) return;
    selection.removeAllRanges();
    selection.addRange(savedRange.current);
  };

  /** A live selection inside the editor beats a stale saved one. */
  const liveRange = (): Range | null => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount) {
      const range = selection.getRangeAt(0);
      if (ref.current?.contains(range.commonAncestorContainer)) return range;
    }
    return savedRange.current;
  };

  /** Collapse a text selection to its end so the next insert does not replace it. */
  const collapseToEnd = () => {
    const range = liveRange();
    if (!range) return;
    const collapsed = range.cloneRange();
    collapsed.collapse(false);
    const selection = window.getSelection();
    if (selection) { selection.removeAllRanges(); selection.addRange(collapsed); }
    savedRange.current = collapsed.cloneRange();
  };

  const command = (name: string, arg?: string, collapse = false) => {
    rememberSelection();
    ref.current?.focus();
    if (!liveRange()) restoreSelection();
    document.execCommand(name, false, arg);
    if (collapse) collapseToEnd();
    rememberSelection();
    emit();
  };

  const block = (tag: 'p' | 'h2' | 'h3' | 'blockquote') => command('formatBlock', `<${tag}>`, true);

  const sceneBreak = () => {
    rememberSelection();
    ref.current?.focus();
    if (!liveRange()) restoreSelection();
    // A scene break goes *after* the current passage: never swallow a selection.
    collapseToEnd();
    document.execCommand('insertHTML', false, '<hr><p><br></p>');
    rememberSelection();
    emit();
  };

  /** Dialogue formatting: wrap the selection in <span class="dialogue">. */
  const dialogue = () => {
    rememberSelection();
    ref.current?.focus();
    if (!liveRange()) restoreSelection();
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (range.collapsed) {
      document.execCommand('insertHTML', false, '<span class="dialogue">“ ”</span>');
    } else {
      const span = document.createElement('span');
      span.className = 'dialogue';
      span.appendChild(range.extractContents());
      range.insertNode(span);
      selection.removeAllRanges();
      const next = document.createRange();
      next.selectNodeContents(span);
      selection.addRange(next);
    }
    rememberSelection();
    emit();
  };

  const matches = useMemo(() => {
    if (!find) return 0;
    const haystack = plainText(value).toLowerCase();
    const needle = find.toLowerCase();
    let index = 0;
    let total = 0;
    while ((index = haystack.indexOf(needle, index)) !== -1) { total += 1; index += needle.length; }
    return total;
  }, [find, value]);

  const applyReplace = (all: boolean) => {
    if (!find) return;
    const plain = plainText(value);
    const next = all
      ? plain.split(find).join(replaceWith)
      : plain.replace(find, replaceWith);
    onChange(toEditorHtml(next));
    setWords(countWords(next));
    setNotice(all ? `Replaced ${matches} occurrence${matches === 1 ? '' : 's'}.` : next === plain ? 'No match found.' : 'Replaced the first match.');
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const meta = event.metaKey || event.ctrlKey;
    if (!meta) return;
    const key = event.key.toLowerCase();
    if (key === 's' && onSave) { event.preventDefault(); onSave(); return; }
    if (key === 'f') { event.preventDefault(); setSearchOpen(true); return; }
    if (!rich) return;
    if (key === 'b') { event.preventDefault(); command('bold', undefined, true); }
    if (key === 'i') { event.preventDefault(); command('italic', undefined, true); }
    if (key === 'u') { event.preventDefault(); command('underline', undefined, true); }
  };

  const toolbarButton = (label: string, icon: React.ReactNode, run: () => void, extra = '') => (
    <button type="button" className={`rich-btn ${extra}`} title={label} aria-label={label} onMouseDown={event => event.preventDefault()} onClick={run}>{icon}</button>
  );

  return (
    <div className="rich-editor-shell">
      {rich && (
        <div className="rich-toolbar" role="toolbar" aria-label="Formatting">
          {toolbarButton('Undo', <Undo2 size={15} />, () => command('undo'))}
          {toolbarButton('Redo', <Redo2 size={15} />, () => command('redo'))}
          <span className="rich-divider" />
          {toolbarButton('Paragraph', <Pilcrow size={15} />, () => block('p'))}
          {toolbarButton('Heading 2', <Heading2 size={15} />, () => block('h2'))}
          {toolbarButton('Heading 3', <Heading3 size={15} />, () => block('h3'))}
          {toolbarButton('Bold', <Bold size={15} />, () => command('bold', undefined, true))}
          {toolbarButton('Italic', <Italic size={15} />, () => command('italic', undefined, true))}
          {toolbarButton('Dialogue', <MessageSquareQuote size={15} />, dialogue)}
          {toolbarButton('Blockquote', <Quote size={15} />, () => block('blockquote'))}
          {toolbarButton('Scene break', <Minus size={15} />, sceneBreak)}
          {toolbarButton('Bulleted list', <List size={15} />, () => command('insertUnorderedList'))}
          {toolbarButton('Clear formatting', <Eraser size={15} />, () => command('removeFormat'))}
          <span className="rich-divider" />
          {toolbarButton('Find and replace', <Search size={15} />, () => setSearchOpen(open => !open), searchOpen ? 'active' : '')}
          <span className="rich-words" aria-live="polite">{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
        </div>
      )}

      {searchOpen && (
        <div className="rich-search" role="search" aria-label="Find and replace">
          <input aria-label="Find text" placeholder="Find" value={find} onChange={event => { setFind(event.target.value); setNotice(''); }} />
          <input aria-label="Replace with" placeholder="Replace with" value={replaceWith} onChange={event => setReplaceWith(event.target.value)} />
          <span className="rich-matches">{find ? `${matches} match${matches === 1 ? '' : 'es'}` : ''}</span>
          <button type="button" className="rich-btn" onClick={() => applyReplace(false)} aria-label="Replace first match" title="Replace first"><Replace size={15} /></button>
          <button type="button" className="rich-btn" onClick={() => applyReplace(true)} aria-label="Replace all matches" title="Replace all">All</button>
          <button type="button" className="rich-btn" onClick={() => { setSearchOpen(false); setNotice(''); }} aria-label="Close find and replace"><X size={15} /></button>
        </div>
      )}
      {notice && <p className="rich-notice" role="status">{notice}</p>}

      {rich ? (
        <div
          ref={ref}
          className="manuscript-editor rich-editor"
          role="textbox"
          aria-label={label}
          aria-multiline="true"
          contentEditable
          suppressContentEditableWarning
          data-placeholder={placeholder}
          onInput={emit}
          onKeyDown={onKeyDown}
          onKeyUp={rememberSelection}
          onMouseUp={rememberSelection}
          onBlur={rememberSelection}
        />
      ) : (
        <textarea
          className="manuscript-editor"
          aria-label={label}
          placeholder={placeholder}
          value={plainText(value)}
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && onSave) { event.preventDefault(); onSave(); } }}
        />
      )}
    </div>
  );
}
