import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X, Users, MapPin, Crown, Castle, Trees, Flame, LockKeyhole, Sparkles, ScrollText, GitBranch, Box, CalendarDays, Link2, CircleHelp, Search, ChevronRight, Check, ArrowUpRight, LoaderCircle } from 'lucide-react';
import type { Entity } from './types';

export const typeIcons: Record<string, any> = { Character: Users, Location: MapPin, Event: CalendarDays, Object: Crown, Organization: Sparkles, Relationship: Link2, Secret: LockKeyhole, 'Plot thread': GitBranch, 'Historical event': Flame, 'World rule': ScrollText, Ability: Sparkles, Mystery: CircleHelp };
export const typeColors: Record<string,string> = { Character: '#60dfbd', Location: '#a18cf5', Event: '#e9ad68', Object: '#e9ad68', Organization: '#7bb8f5', Relationship: '#a18cf5', Secret: '#ef839b', 'Plot thread': '#7bb8f5', 'Historical event': '#e9ad68', 'World rule': '#e9ad68', Ability: '#60dfbd', Mystery: '#ef839b' };
export function EntityIcon({ entity, size = 18, ...props }: { entity: Pick<Entity,'type'|'icon'>; size?: number; [key: string]: any }) { const Icon = entity.icon === 'crown' ? Crown : entity.icon === 'castle' ? Castle : entity.icon === 'trees' ? Trees : entity.icon === 'flame' ? Flame : entity.icon === 'lock' ? LockKeyhole : entity.icon === 'scroll' ? ScrollText : entity.icon === 'git' ? GitBranch : typeIcons[entity.type] || Box; return <Icon size={size} {...props} />; }
export function Avatar({ entity, size = 38, className = '' }: { entity?: Entity; size?: number; className?: string }) { return <span className={`avatar ${className}`} aria-hidden="true" style={{ width: size, height: size, background: entity?.avatar ? undefined : `${entity?.color || '#60dfbd'}18`, color: entity?.color || '#60dfbd' }}>{entity?.avatar ? <img src={entity.avatar} alt="" /> : entity ? <EntityIcon entity={entity} size={size * .46} /> : <Users size={size * .46} />}</span>; }
export function Badge({ children, tone = 'neutral', dot = false }: { children: ReactNode; tone?: string; dot?: boolean }) { return <span className={`badge ${tone}`}>{dot && <i />}{children}</span>; }
export function Button({ children, icon: Icon, variant = 'secondary', className = '', loading = false, type = 'button', disabled, ...props }: { children?: ReactNode; icon?: any; variant?: string; className?: string; [key: string]: any }) {
  return <button type={type} className={`button ${variant} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>{loading ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : Icon && <Icon size={16} strokeWidth={1.8} aria-hidden="true" />}{children}</button>;
}
export function IconButton({ icon: Icon, label, className = '', type = 'button', ...props }: { icon: any; label: string; className?: string; [key: string]: any }) {
  return <button type={type} className={`icon-button ${className}`} title={label} data-tooltip={label} aria-label={label} {...props}><Icon size={18} strokeWidth={1.7} aria-hidden="true" /></button>;
}
const modalStack: symbol[] = [];
let previousOverflow = '';
let inertShells: { element: HTMLElement; inert: boolean; hidden: string | null }[] = [];
const focusable = (element: HTMLElement) => [...element.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled):not([type=hidden]), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(item => item.getClientRects().length > 0 && !item.closest('[hidden]'));

export function Modal({ title, subtitle, children, onClose, wide = false, className = '' }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  const id = useId();
  useEffect(() => {
    const token = Symbol('modal'); const prior = document.activeElement as HTMLElement | null;
    modalStack.push(token);
    if (modalStack.length === 1) {
      previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
      inertShells = [...document.querySelectorAll<HTMLElement>('.app-shell, .public-shell, .landing')].map(element => ({ element, inert: element.inert, hidden: element.getAttribute('aria-hidden') }));
      inertShells.forEach(({ element }) => { element.inert = true; element.setAttribute('aria-hidden', 'true'); });
    }
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus], input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled)') || ref.current?.querySelector<HTMLElement>('button');
    first?.focus();
    const handler = (event: KeyboardEvent) => {
      if (modalStack.at(-1) !== token) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(); }
      if (event.key !== 'Tab' || !ref.current) return;
      const items = focusable(ref.current); if (!items.length) { event.preventDefault(); ref.current.focus(); return; }
      const firstItem = items[0], lastItem = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === firstItem || !ref.current.contains(document.activeElement))) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && (document.activeElement === lastItem || !ref.current.contains(document.activeElement))) { event.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
      const index = modalStack.indexOf(token); if (index >= 0) modalStack.splice(index, 1);
      if (!modalStack.length) {
        document.body.style.overflow = previousOverflow;
        inertShells.forEach(({ element, inert, hidden }) => { element.inert = inert; if (hidden === null) element.removeAttribute('aria-hidden'); else element.setAttribute('aria-hidden', hidden); }); inertShells = [];
      }
      if (prior?.isConnected) prior.focus();
    };
  }, []);
  return createPortal(<div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div ref={ref} tabIndex={-1} className={`modal ${wide ? 'wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title} aria-describedby={subtitle ? `${id}-description` : undefined}><div className="modal-heading"><div><h2>{title}</h2>{subtitle && <p id={`${id}-description`}>{subtitle}</p>}</div><IconButton icon={X} label="Close dialog" onClick={onClose} /></div>{children}</div></div>, document.body);
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  const id = useId();
  const control = isValidElement(children) ? children as ReactElement<{ id?: string; 'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }> : null;
  const described = [control?.props['aria-describedby'], hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  const labelled = control?.props['aria-label'] || control?.props['aria-labelledby'] ? control.props['aria-labelledby'] : `${id}-label`;
  return <label className={`field ${error ? 'invalid' : ''}`} htmlFor={control?.props.id || `${id}-control`}><span id={`${id}-label`}>{label}</span>{control ? cloneElement(control, { id: control.props.id || `${id}-control`, 'aria-labelledby': labelled, 'aria-describedby': described, 'aria-invalid': error ? true : control.props['aria-invalid'] }) : children}{hint && <small id={`${id}-hint`}>{hint}</small>}{error && <small id={`${id}-error`} className="field-error" role="alert">{error}</small>}</label>;
}
export function EmptyState({ icon: Icon = Search, title, description, action }: { icon?: any; title: string; description: string; action?: ReactNode }) { return <div className="empty-state"><span className="empty-icon"><Icon size={26} /></span><h3>{title}</h3><p>{description}</p>{action}</div>; }
export function SectionHeading({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) { return <div className="section-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>; }
export function PageHeading({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) { return <div className="page-heading"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div>{action && <div className="page-actions">{action}</div>}</div>; }
export function Progress({ value, color = 'teal', label = 'Progress' }: { value: number; color?: string; label?: string }) { return <div className={`progress ${color}`} role="progressbar" aria-label={label} aria-valuenow={Math.max(0, Math.min(100, value))} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>; }

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => { const media = window.matchMedia(query); const change = () => setMatches(media.matches); change(); media.addEventListener('change', change); return () => media.removeEventListener('change', change); }, [query]);
  return matches;
}
export function TextLink({ children, onClick, arrow = true }: { children: ReactNode; onClick: () => void; arrow?: boolean }) { return <button className="text-link" onClick={onClick}>{children}{arrow && <ChevronRight size={15} />}</button>; }
export function CheckLine({ children }: { children: ReactNode }) { return <span className="check-line"><Check size={15} />{children}</span>; }
