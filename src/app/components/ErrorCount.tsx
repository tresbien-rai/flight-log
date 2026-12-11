import { useMemo } from 'react';
import type { Logbook } from '@core/model';
import { filterEntries } from '@core/query';
import type { BookId } from '@storage/index';
import { useBook } from '../hooks/useBook';
import { useLogbookAnalysis } from '../hooks/useLogbookAnalysis';
import { entriesWithErrors } from '../lib/findings';
import { plural } from '../lib/format';

/**
 * How many entries of a book the checks find errors in, with a way to open the logbook on
 * them. Shown after an import and under My logbook on the Audit screen.
 */
export function ErrorCount({ bookId, onShow }: { bookId: BookId; onShow: () => void }) {
  const { state } = useBook(bookId);
  if (state.status !== 'ready') return null;
  return <Count logbook={state.value} onShow={onShow} />;
}

function Count({ logbook, onShow }: { logbook: Logbook; onShow: () => void }) {
  const { index, findings, checking } = useLogbookAnalysis(logbook);
  const count = useMemo(
    () =>
      checking
        ? 0
        : filterEntries(logbook.entries, { onlyFlagged: true }, index, entriesWithErrors(findings))
            .length,
    [logbook, index, findings, checking],
  );
  if (checking) {
    return (
      <p className="muted" role="status">
        Checking the entries for errors…
      </p>
    );
  }
  if (count === 0) return <p role="status">The checks found no errors.</p>;
  return (
    <div className="error-count" role="status">
      <p>The checks found errors in {plural(count, 'entry', 'entries')}.</p>
      <button type="button" className="btn" onClick={onShow}>
        Show {count === 1 ? 'it' : 'them'}
      </button>
    </div>
  );
}
