import type { DataQuality } from '../../shared/types';

export function DataQualityPanel({ quality }: { quality: DataQuality }) {
  const fixes = quality.notes.reduce((sum, note) => sum + note.count, 0);

  return (
    <details className="quality">
      <summary>
        <span>
          Data quality · {fixes} {fixes === 1 ? 'fix' : 'fixes'} applied to {quality.rawRows} rows
        </span>
        <span className="quality__hint">what was changed and why</span>
      </summary>
      <div className="quality__body">
        <p className="quality__lede">
          The file is a snapshot, not a schema. These are the problems found and how the page handles them,
          so the numbers above are the ones you can act on.
        </p>
        <ul>
          {quality.notes.map((note) => (
            <li key={note.kind}>
              <span className="quality__count">{note.count}×</span>
              <span>{note.detail}</span>
            </li>
          ))}
        </ul>
        <p className="quality__foot">
          {quality.cleanRows} of {quality.rawRows} rows are used; {quality.droppedRows} left out. Missing
          values stay missing rather than becoming zero, so a gap never looks like a drop in traffic.
        </p>
      </div>
    </details>
  );
}
