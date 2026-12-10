import { useCallback, useEffect, useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { Modal, errMsg, useToast } from '../components/ui';

type Asset = { id: number; original_name: string | null; url: string };
type Product = { id: number; code: string; name: string };

/** <img> can't send the login token, so fetch the bytes with it and show them from memory. */
function AuthImage({ src, alt, className, onClick }: { src: string; alt: string; className?: string; onClick?: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoked: string | null = null; let live = true;
    fetch(src, { headers: { Authorization: `Bearer ${tokenStore.get()}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => { if (live) { revoked = URL.createObjectURL(b); setUrl(revoked); } })
      .catch(() => {});
    return () => { live = false; if (revoked) URL.revokeObjectURL(revoked); };
  }, [src]);
  return url ? <img src={url} alt={alt} className={className} onClick={onClick} /> : <img alt="" />;
}

/** Which doctor specialities see this product during a call, and its position in the slide sequence. */
function Audience({ productId, isAdmin }: { productId: string; isAdmin: boolean }) {
  const toast = useToast();
  const [all, setAll] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [order, setOrder] = useState('0');
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<string[]>('/doctor-specialities').then(setAll).catch(() => {});
    api<{ order: number; specialities: string[] }>(`/products/${productId}/detailing-setup`).then((r) => { setPicked(r.specialities); setOrder(String(r.order)); }).catch((e) => toast(errMsg(e), true));
  }, [productId, toast]);
  if (!picked) return null;
  const options = [...new Set([...all, ...picked])].sort();
  const flip = (sp: string) => setPicked((p) => (p!.includes(sp) ? p!.filter((x) => x !== sp) : [...p!, sp]));
  async function save() {
    setBusy(true);
    try { await api(`/products/${productId}/detailing-setup`, { method: 'PUT', json: { order: Number(order) || 0, specialities: picked } }); toast('Saved'); }
    catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  if (!isAdmin) return <p className="muted pad">Shown to {picked.length ? picked.join(', ') : 'every doctor'}.</p>;
  return (
    <div className="pad audience">
      <h2>Who sees these slides</h2>
      <p className="muted" style={{ margin: '4px 0 12px', fontSize: 13 }}>During a call, the rep sees the products set for the doctor's speciality or category (for example Gyn, GP). Tick none to show this product to every doctor.</p>
      <div className="spec-chips">
        {options.map((sp) => <label key={sp} className={picked.includes(sp) ? 'on' : ''}><input type="checkbox" checked={picked.includes(sp)} onChange={() => flip(sp)} />{sp}</label>)}
        <span className="add-spec"><input className="input" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Other speciality or category" aria-label="Add a speciality or category" maxLength={80}
          onKeyDown={(e) => { if (e.key === 'Enter' && extra.trim()) { e.preventDefault(); setPicked((p) => [...new Set([...p!, extra.trim()])]); setExtra(''); } }} /></span>
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 12 }}>
        <label className="field" style={{ margin: 0 }}><span className="lbl">Position in the call</span><input className="input num" style={{ width: 110 }} inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value.replace(/\D/g, ''))} /></label>
        <button className="btn primary" disabled={busy} onClick={save}>Save</button>
        <span className="muted" style={{ fontSize: 13 }}>{picked.length ? `Shown to ${picked.join(', ')}` : 'Shown to every doctor'}</span>
      </div>
    </div>
  );
}

export function Detailing() {
  const { id } = useParams();
  const { me } = useAuth();
  const toast = useToast();
  const isAdmin = me?.user.role === 'admin';
  const [product, setProduct] = useState<Product | null>(null);
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ asset: Asset; n: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const [all, list] = await Promise.all([api<Product[]>('/products'), api<Asset[]>(`/products/${id}/detailing`)]);
      setProduct(all.find((p) => String(p.id) === id) ?? null);
      setAssets(list);
    } catch (e) { toast(errMsg(e), true); }
  }, [id, toast]);
  useEffect(() => { load(); }, [load]);

  async function upload(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    setBusy(true);
    const form = new FormData();
    list.forEach((f) => form.append('images', f));
    try {
      const r = await api<{ saved: unknown[]; rejected: { name: string; reason: string }[] }>(`/products/${id}/detailing`, { form });
      toast(`${r.saved.length} image${r.saved.length === 1 ? '' : 's'} uploaded`);
      if (r.rejected.length) toast(`${r.rejected.length} skipped: ${r.rejected[0].name} is not a PNG, JPEG or WebP image`, true);
      load();
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); if (isAdmin) upload(e.dataTransfer.files); };

  async function remove(a: Asset) {
    if (!confirm('Delete this image?')) return;
    try { await api(`/detailing/${a.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(errMsg(e), true); }
  }

  return (
    <>
      <div className="page-head">
        <div><p className="muted"><Link to="/products">Products</Link></p><h1>{product ? product.name : 'Detailing images'}</h1>
          <p className="muted">Slides your team shows doctors for this product, in the order they appear.</p></div>
      </div>
      <section className="panel">
        {isAdmin && (
          <div className={`dropzone${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
            <p>Drop images here, or</p>
            <label className="btn primary" style={{ marginTop: 10 }}>{busy ? 'Uploading…' : 'Choose images'}
              <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden disabled={busy} onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = ''; }} />
            </label>
            <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>PNG, JPEG or WebP, up to 5 MB each.</p>
          </div>
        )}
        {assets && assets.length === 0 && <div className="empty"><h2>No images yet</h2><p className="muted">{isAdmin ? 'Upload the first slide to get started.' : 'Your admin has not added images for this product.'}</p></div>}
        {id && <Audience productId={id} isAdmin={isAdmin} />}
        {assets && assets.length > 0 && (
          <div className="gallery">{assets.map((a, i) => (
            <figure key={a.id}><AuthImage src={a.url} alt={a.original_name ?? `Slide ${i + 1}`} onClick={() => setPreview({ asset: a, n: i + 1 })} />
              <figcaption><span className="muted">Slide {i + 1}</span>{isAdmin && <button className="btn quiet danger" onClick={() => remove(a)}>Delete</button>}</figcaption></figure>
          ))}</div>
        )}
      </section>
      {preview && <Modal title={`${product?.name ?? 'Slide'}, slide ${preview.n}`} onClose={() => setPreview(null)}><AuthImage src={preview.asset.url} alt={`Slide ${preview.n}`} className="slide-preview" /></Modal>}
    </>
  );
}
