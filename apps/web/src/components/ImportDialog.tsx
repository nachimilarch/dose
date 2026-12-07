import { useState, type ReactNode } from 'react';
import { api } from '../api';
import { Field, Modal, errMsg, useToast } from './ui';

export type ImportResult = {
  mode: 'preview' | 'commit'; totalRows: number; validRows: number; errorRows: number; inserted: number; updated: number;
  errors: { row: number; message: string }[];
  extra?: { generatedPasswords?: { username: string; password: string }[] };
};

/** Upload → "Check file" (nothing saved) → fix problems → "Import". Used for every bulk upload. */
export function ImportDialog({ path, noun, intro, onDone, onClose, afterCommit }: {
  path: string; noun: string; intro: ReactNode; onDone: () => void; onClose: () => void;
  afterCommit?: (r: ImportResult) => ReactNode;
}) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(mode: 'preview' | 'commit') {
    if (!file) return;
    setBusy(true); setError('');
    const form = new FormData(); form.append('file', file);
    try {
      const r = await api<ImportResult>(`/${path}/import?mode=${mode}`, { form });
      setResult(r);
      if (mode === 'commit') { toast(`${r.inserted} added, ${r.updated} updated`); onDone(); }
    } catch (err) { setError(errMsg(err)); setResult(null); } finally { setBusy(false); }
  }
  const committed = result?.mode === 'commit';
  const plural = (n: number) => `${noun}${n === 1 ? '' : 's'}`;

  return (
    <Modal title={`Import ${noun}s`} onClose={onClose}
      footer={committed ? <button className="btn primary" onClick={onClose}>Done</button> : <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!file || busy} onClick={() => run('preview')}>Check file</button>
        <button className="btn primary" disabled={!result || result.validRows === 0 || busy} onClick={() => run('commit')}>
          {result ? `Import ${result.validRows} ${plural(result.validRows)}` : 'Import'}
        </button></>}>
      <p className="muted" style={{ marginBottom: 14 }}>{intro} <a href={`/api/${path}/import/template`} download onClick={(e) => { e.preventDefault(); downloadWithAuth(`/${path}/import/template`, `${path}-template.csv`); }}>Download the template</a>.</p>
      <Field label="File"><input className="input" type="file" accept=".csv,.xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); setError(''); }} /></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
      {result && (
        <>
          <div className="import-result">
            <div><strong className="num">{result.validRows}</strong><span className="muted">{committed ? 'imported' : 'ready to import'}</span></div>
            <div><strong className="num">{result.errorRows}</strong><span className="muted">need fixing</span></div>
            {committed && <div><strong className="num">{result.updated}</strong><span className="muted">updated</span></div>}
          </div>
          {result.errors.length > 0 && (
            <div className="table-wrap panel"><table className="grid"><thead><tr><th>Row</th><th>Problem</th></tr></thead>
              <tbody>{result.errors.map((e) => <tr key={e.row + e.message}><td className="num">{e.row}</td><td>{e.message}</td></tr>)}</tbody></table></div>
          )}
          {committed && afterCommit?.(result)}
        </>
      )}
    </Modal>
  );
}

/** Templates and exports sit behind the login token, so a plain link cannot fetch them. */
export async function downloadWithAuth(path: string, filename: string, token = localStorage.getItem('cipher.token')) {
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
