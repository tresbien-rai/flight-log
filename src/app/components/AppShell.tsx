import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import type { BookId } from '@storage/index';
import { useBooks } from '../hooks/useBook';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useSelectedBook } from '../hooks/useSelectedBook';
import type { ReportList, ShellContext } from '../routes/shellContext';
import { DriveSyncProvider } from '../sync/DriveSyncProvider';
import { BookSwitcher } from './BookSwitcher';
import { SyncStatus } from './SyncStatus';

export function AppShell() {
  const { state: books, retry: retryBooks } = useBooks();
  const list = books.status === 'ready' ? books.value : undefined;
  const { bookId, selectBook: rememberBook } = useSelectedBook(list);
  const { prefs, setNameOrder, setFlightNumberStyle, setMarketingStyle } = useDisplayPrefs();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // An open entry belongs to one book, so switching books closes it.
  const selectBook = (id: BookId) => {
    rememberBook(id);
    if (pathname.startsWith('/entry/')) void navigate('/');
  };
  const onImport = pathname.startsWith('/import');
  const onAudit = pathname.startsWith('/audit');
  const onAircraft = pathname.startsWith('/aircraft');
  const onSettings = pathname.startsWith('/settings');
  const onReport = pathname.startsWith('/report');
  const [reportList, setReportList] = useState<ReportList>();
  const showReportList = (list: ReportList) => {
    setReportList(list);
    void navigate({ pathname: '/', search: '?report=1' });
  };
  const context: ShellContext = {
    books,
    retryBooks,
    bookId,
    selectBook,
    prefs,
    setNameOrder,
    setFlightNumberStyle,
    setMarketingStyle,
    reportList,
    showReportList,
  };

  return (
    <DriveSyncProvider>
      <div className="app">
        <header className="app-header">
          <span className="app-name">Flight Log</span>
          <nav className="app-nav" aria-label="Main">
            <Link
              to="/"
              aria-current={
                onImport || onAudit || onSettings || onAircraft || onReport ? undefined : 'page'
              }
            >
              Logbook
            </Link>
            <Link to="/report" aria-current={onReport ? 'page' : undefined}>
              Report
            </Link>
            <Link to="/aircraft" aria-current={onAircraft ? 'page' : undefined}>
              Aircraft
            </Link>
            <Link to="/audit" aria-current={onAudit ? 'page' : undefined}>
              Audit
            </Link>
            <Link to="/import" aria-current={onImport ? 'page' : undefined}>
              Import
            </Link>
            <Link to="/settings" aria-current={onSettings ? 'page' : undefined}>
              Settings
            </Link>
          </nav>
          <SyncStatus />
          <Link
            to="/log/new"
            className={`btn btn-primary app-new${pathname.startsWith('/log/') ? ' is-current' : ''}`}
          >
            New entry
          </Link>
          {list && list.length > 0 && bookId ? (
            <BookSwitcher books={list} value={bookId} onChange={selectBook} />
          ) : null}
        </header>
        <main className="app-main">
          <Outlet context={context} />
        </main>
      </div>
    </DriveSyncProvider>
  );
}
