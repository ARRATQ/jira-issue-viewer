import { useEffect, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { FieldRef } from '../types/query';
import './ColumnPicker.css';
import './CsvExportMenu.css';

interface CsvExportMenuProps {
  /** Champs que la vue autorise pour cet utilisateur (rôle + configuration). */
  availableColumns: FieldRef[];
  /** Colonnes affichées dans le tableau, dans leur ordre. */
  visibleColumns: FieldRef[];
  disabled: boolean;
  onExport: (columns: FieldRef[]) => void;
}

// Ordre d'export : les colonnes affichées dans leur ordre à l'écran, puis les
// autres champs cochés dans l'ordre de la vue.
export function orderExportColumns(
  selected: ReadonlySet<string>,
  visibleColumns: FieldRef[],
  availableColumns: FieldRef[],
): FieldRef[] {
  const visibleNames = new Set(visibleColumns.map((c) => c.fieldName));
  return [
    ...visibleColumns.filter((c) => selected.has(c.fieldName)),
    ...availableColumns.filter((c) => selected.has(c.fieldName) && !visibleNames.has(c.fieldName)),
  ];
}

// "Exporter CSV" exporte ce que montre le tableau ; le menu voisin permet de
// choisir parmi tous les champs autorisés par la vue (avec "Tout
// sélectionner"), sans modifier les colonnes affichées. Les colonnes fixes
// (clé, résumé, statut, type) sont toujours exportées.
export function CsvExportMenu({
  availableColumns,
  visibleColumns,
  disabled,
  onExport,
}: CsvExportMenuProps): ReactElement {
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    function onPointerDown(event: MouseEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setIsOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  function toggleOpen(): void {
    // À l'ouverture, on part des colonnes affichées.
    if (!isOpen) setSelected(new Set(visibleColumns.map((c) => c.fieldName)));
    setIsOpen((v) => !v);
  }

  function toggle(fieldName: string): void {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(fieldName)) next.delete(fieldName);
      else next.add(fieldName);
      return next;
    });
  }

  const allSelected = availableColumns.length > 0 && availableColumns.every((c) => selected.has(c.fieldName));

  function exportSelection(): void {
    onExport(orderExportColumns(selected, visibleColumns, availableColumns));
    setIsOpen(false);
  }

  return (
    <div className="csv-export column-picker" ref={rootRef}>
      <button
        type="button"
        className="issue-list__export csv-export__main"
        onClick={() => onExport(visibleColumns)}
        disabled={disabled}
      >
        Exporter CSV
      </button>
      <button
        type="button"
        className="issue-list__export csv-export__toggle"
        aria-label="Choisir les champs à exporter"
        title="Choisir les champs à exporter"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={toggleOpen}
        disabled={disabled}
      >
        ▾
      </button>

      {isOpen && (
        <div id={panelId} className="column-picker__panel csv-export__panel" role="group" aria-label="Champs à exporter">
          <p className="csv-export__hint">Clé, résumé, statut et type sont toujours exportés.</p>
          {availableColumns.length === 0 ? (
            <p className="column-picker__empty">Aucun champ supplémentaire disponible.</p>
          ) : (
            <>
              <label className="column-picker__option csv-export__all">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() =>
                    setSelected(allSelected ? new Set() : new Set(availableColumns.map((c) => c.fieldName)))
                  }
                />
                Tout sélectionner ({availableColumns.length})
              </label>
              <ul className="column-picker__list">
                {availableColumns.map((col) => (
                  <li key={col.fieldName}>
                    <label className="column-picker__option">
                      <input
                        type="checkbox"
                        checked={selected.has(col.fieldName)}
                        onChange={() => toggle(col.fieldName)}
                      />
                      {col.fieldName}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <button type="button" className="csv-export__submit" onClick={exportSelection}>
            Exporter {selected.size} champ{selected.size > 1 ? 's' : ''} en CSV
          </button>
        </div>
      )}
    </div>
  );
}
