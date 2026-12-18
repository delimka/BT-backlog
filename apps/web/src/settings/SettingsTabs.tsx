'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { attentionText } from './settings-tabs';

/**
 * The settings page's tab links (task 015), one address per tab, with a "needs attention" marker on each, and the
 * prompt that keeps typed values from being lost: choosing another tab, or the browser's Back and Forward (task 016),
 * while a field differs from its saved value asks first, and closing or reloading the page uses the browser's own
 * prompt. The setting forms report their state here through `useSettingReport`.
 */

export const PANEL_HEADING_ID = 'settings-panel-heading';

interface FormReport {
  label: string;
  dirty: boolean;
  error: boolean;
}

type Report = (key: string, report: FormReport | null) => void;

const ReportContext = createContext<Report | null>(null);

/** A setting form tells the tabs whether it holds unsaved text or a field error; nothing happens outside the tabs. */
export function useSettingReport(key: string, label: string, dirty: boolean, error: boolean): void {
  const report = useContext(ReportContext);
  useEffect(() => {
    report?.(key, { label, dirty, error });
  }, [report, key, label, dirty, error]);
  useEffect(() => () => report?.(key, null), [report, key]);
}

export interface TabLink {
  id: string;
  label: string;
  href: string;
  /** Settings on this tab the server knows need attention (named by an invalid configuration file). */
  flagged: readonly string[];
}

/** The question asked before unsaved values are dropped. */
export const discardQuestion = (labels: readonly string[]) => `Discard unsaved changes in ${labels.join(', ')}?`;

const isPlainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** Where the owner was going when asked: a tab link, or a history entry (browser Back or Forward). */
type Leaving = { kind: 'tab'; href: string; tabId: string } | { kind: 'history'; key: string };

/** The browser's Navigation API, where it has one (`window.navigation`); without it Back is not asked about. */
const navigationApi = (): Navigation | undefined => (typeof window !== 'undefined' && 'navigation' in window ? window.navigation : undefined);

/**
 * Scrolls the tab row sideways so the active link is inside its visible part (QA 015 L1: at 360 px "Local model" was
 * out of sight). Only the row's own scroll position changes: the page does not move and focus stays where it is.
 */
function revealActiveTab(row: HTMLElement | null): void {
  const link = row?.querySelector<HTMLElement>('a[aria-current="page"]');
  if (row == null || link == null) return;
  const rowBox = row.getBoundingClientRect();
  const linkBox = link.getBoundingClientRect();
  if (linkBox.left < rowBox.left) row.scrollLeft -= rowBox.left - linkBox.left;
  else if (linkBox.right > rowBox.right) row.scrollLeft += linkBox.right - rowBox.right;
}

export function SettingsTabs({ tabs, current, children }: { tabs: readonly TabLink[]; current: string; children: ReactNode }) {
  const router = useRouter();
  const [reports, setReports] = useState<ReadonlyMap<string, FormReport>>(new Map());
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const row = useRef<HTMLUListElement>(null);
  const focusPanel = useRef(false);
  /** Set while Discard performs the history move the owner asked for, so it is not asked about again. */
  const allowHistoryMove = useRef(false);

  const report = useCallback<Report>((key, next) => {
    setReports((previous) => {
      const old = previous.get(key);
      if (next === null ? old === undefined : old !== undefined && old.label === next.label && old.dirty === next.dirty && old.error === next.error) return previous;
      const updated = new Map(previous);
      if (next === null) updated.delete(key);
      else updated.set(key, next);
      return updated;
    });
  }, []);

  const dirty = useMemo(() => [...reports.values()].filter((entry) => entry.dirty).map((entry) => entry.label), [reports]);
  const errorKeys = useMemo(() => [...reports].filter(([, entry]) => entry.error).map(([key]) => key), [reports]);

  // Closing or reloading the page with unsaved text: the browser asks (its own wording; the text cannot be set).
  useEffect(() => {
    if (dirty.length === 0) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty.length]);

  // Browser Back or Forward with unsaved text: the history move is held and the same question is asked. The Navigation
  // API lets a page cancel a move between entries of the same document, which every move inside the app is (Next.js
  // changes pages without loading a document). A move to another site or a full page load cannot be cancelled: the
  // browser's own prompt above asks then. Without the Navigation API the page is not asked about (docs/settings.md).
  useEffect(() => {
    const navigation = navigationApi();
    if (dirty.length === 0 || navigation === undefined) return undefined;
    const hold = (event: NavigateEvent) => {
      if (event.navigationType !== 'traverse' || !event.cancelable || allowHistoryMove.current) return;
      event.preventDefault();
      setLeaving({ kind: 'history', key: event.destination.key });
    };
    navigation.addEventListener('navigate', hold);
    return () => navigation.removeEventListener('navigate', hold);
  }, [dirty.length]);

  // The active tab is visible in the row on load and after every tab change, also in a narrow window.
  useEffect(() => {
    revealActiveTab(row.current);
  }, [current]);

  // After choosing a tab, focus lands on the new panel's heading, so a screen reader announces where the owner is.
  useEffect(() => {
    if (!focusPanel.current) return;
    focusPanel.current = false;
    document.getElementById(PANEL_HEADING_ID)?.focus();
  }, [current]);

  useEffect(() => {
    if (leaving !== null && dialog.current !== null && !dialog.current.open) dialog.current.showModal();
  }, [leaving]);

  const choose = (event: MouseEvent<HTMLAnchorElement>, tab: TabLink) => {
    if (!isPlainClick(event)) return;
    if (tab.id === current) {
      event.preventDefault();
      return;
    }
    focusPanel.current = true;
    if (dirty.length === 0) return;
    event.preventDefault();
    setLeaving({ kind: 'tab', href: tab.href, tabId: tab.id });
  };

  // Stay after Back or Forward: the history position never moved, and the dialog returns focus to the field.
  const stay = () => {
    focusPanel.current = false;
    dialog.current?.close();
    setLeaving(null);
    if (leaving?.kind === 'tab') document.getElementById(`settings-tab-${leaving.tabId}`)?.focus();
  };

  const discard = () => {
    dialog.current?.close();
    setLeaving(null);
    if (leaving === null) return;
    focusPanel.current = true;
    if (leaving.kind === 'tab') {
      router.push(leaving.href);
      return;
    }
    const navigation = navigationApi();
    if (navigation === undefined) return;
    allowHistoryMove.current = true;
    const done = () => { allowHistoryMove.current = false; };
    // The flag lasts until the move is committed or refused; the navigate event comes in between.
    void (navigation.traverseTo(leaving.key).committed ?? Promise.resolve()).then(done, done);
  };

  return (
    <ReportContext value={report}>
      <nav aria-label="Settings sections" className="settings-tabs">
        <ul ref={row}>
          {tabs.map((tab) => {
            const active = tab.id === current;
            const count = active ? new Set([...tab.flagged, ...errorKeys]).size : tab.flagged.length;
            return (
              <li key={tab.id}>
                <Link id={`settings-tab-${tab.id}`} href={tab.href} aria-current={active ? 'page' : undefined} onClick={(event) => choose(event, tab)}>
                  {tab.label}
                  {/* The count is said in words, not only shown as a number: "Runs, 1 needs attention". */}
                  {count === 0 ? null : (
                    <span className="tab-marker">
                      <span aria-hidden="true">{count}</span>
                      <span className="visually-hidden">, {attentionText(count)}</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <dialog ref={dialog} className="confirm-dialog" aria-labelledby="discard-question" onCancel={(event) => { event.preventDefault(); stay(); }}>
        <p id="discard-question">{discardQuestion(dirty)}</p>
        <p className="muted">Each setting is saved on its own with its Save button.</p>
        <div className="form-actions">
          <button type="button" className="button-quiet" autoFocus onClick={stay}>Stay</button>
          <button type="button" className="button-danger" onClick={discard}>Discard</button>
        </div>
      </dialog>
      {children}
    </ReportContext>
  );
}
