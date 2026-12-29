import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Check, Eye, Plus, Trash2, Upload } from 'lucide-react';
import { api, apiUrl, getApiToken } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { createStudioRenderer, disposeObjectTree } from './sceneKit';

/*
 * Reusable 3D asset library (Advanced 3D Evolution Phase 6): per-novel
 * GLB/glTF models + material presets with categories, authenticated
 * previews with auto-captured thumbnails, and one-click reuse of a model
 * as a character's saved model. Uploads go through the same hardened
 * validation/storage path as character models.
 */

interface Asset3d {
  id: string; name: string; category: string; kind: string; format: string; size: number;
  thumbnail: string | null; material: { color: string; roughness: number; metalness: number } | null;
  tags?: string[]; prefab?: { objects: { kind: string; name: string }[] } | null;
  createdAt?: string;
}
const CATEGORIES = [
  { id: 'character', label: 'Characters' }, { id: 'world', label: 'World' },
  { id: 'prop', label: 'Props' }, { id: 'effect', label: 'Effects' }, { id: 'material', label: 'Materials' },
];
const UPLOAD_CATEGORIES = CATEGORIES.filter(c => c.id !== 'material');

export default function AssetLibraryPage() {
  const { story, toast } = useApp();
  const [assets, setAssets] = useState<Asset3d[]>([]);
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState('all');
  const [uploadCategory, setUploadCategory] = useState('prop');
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('all');
  const [uploadTags, setUploadTags] = useState('');
  const [applyCharacterId, setApplyCharacterId] = useState('');
  const [previewName, setPreviewName] = useState('');
  const [previewStatus, setPreviewStatus] = useState('');
  const [matName, setMatName] = useState('');
  const [matColor, setMatColor] = useState('#60dfbd');
  const [matRoughness, setMatRoughness] = useState(0.7);
  const [matMetalness, setMatMetalness] = useState(0.1);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const previewMountRef = useRef<HTMLDivElement>(null);
  const previewCleanupRef = useRef<(() => void) | null>(null);

  const characters = useMemo(() => story.data.entities.filter(e => e.type === 'Character'), [story.data.entities]);
  const allTags = useMemo(() => [...new Set(assets.flatMap(a => a.tags || []))].sort(), [assets]);
  const visible = assets.filter(a => {
    if (filter !== 'all' && a.category !== filter && !(filter === 'prefab' && a.kind === 'prefab')) return false;
    if (tagFilter !== 'all' && !(a.tags || []).includes(tagFilter)) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q && !`${a.name} ${a.category} ${a.kind} ${(a.tags || []).join(' ')}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const load = useCallback(async () => {
    try {
      const result: any = await api(`/novels/${story.id}/assets3d?branchId=${story.branchId}`);
      setAssets(result.assets || []);
    } catch { setAssets([]); }
  }, [story.id, story.branchId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => previewCleanupRef.current?.(), []);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const uploadModel = (file: File) => act(async () => {
    if (file.size > 25 * 1024 * 1024) { toast('That model is larger than 25 MB.', 'error'); return; }
    const token = getApiToken();
    const response = await fetch(apiUrl(`/novels/${story.id}/assets3d/model?branchId=${story.branchId}`), {
      method: 'POST',
      body: file,
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-asset-name': encodeURIComponent(file.name),
        'x-asset-category': uploadCategory,
        'x-asset-tags': uploadTags,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const data: any = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Upload failed.');
    await load();
    toast(`“${data.asset?.name || file.name}” saved to the ${uploadCategory} category.`);
  });

  const createMaterial = () => act(async () => {
    if (!matName.trim()) return;
    const result: any = await api(`/novels/${story.id}/assets3d`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, name: matName.trim(), category: 'material', material: { color: matColor, roughness: matRoughness, metalness: matMetalness }, tags: uploadTags.split(',').map(s => s.trim()).filter(Boolean) }),
    });
    setAssets(result.assets || []);
    setMatName('');
    toast(`Material “${result.asset?.name || matName.trim()}” saved.`);
  });

  const removeAsset = (asset: Asset3d) => act(async () => {
    if (!confirm(`Delete asset “${asset.name}”?`)) return;
    const result: any = await api(`/novels/${story.id}/assets3d/${asset.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    setAssets(result.assets || []);
    if (previewName === asset.name) { previewCleanupRef.current?.(); previewCleanupRef.current = null; setPreviewName(''); }
    toast('Asset deleted.');
  });

  const applyToCharacter = (asset: Asset3d) => act(async () => {
    const targetId = applyCharacterId || characters[0]?.id;
    if (!targetId) { toast('Add a character to this story first.', 'error'); return; }
    await api(`/novels/${story.id}/assets3d/${asset.id}/apply-character`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, characterId: targetId }),
    });
    const target = characters.find(c => c.id === targetId);
    toast(`“${asset.name}” is now ${target?.name || 'the character'}’s saved 3D model — open the Character Creator to see it.`);
  });

  const captureThumbnail = async (asset: Asset3d, canvas: HTMLCanvasElement) => {
    try {
      const small = document.createElement('canvas');
      const width = 320;
      const height = Math.max(1, Math.round((canvas.height / Math.max(1, canvas.width)) * width));
      small.width = width; small.height = height;
      const ctx = small.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(canvas, 0, 0, width, height);
      const thumbnail = small.toDataURL('image/jpeg', 0.72);
      const result: any = await api(`/novels/${story.id}/assets3d/${asset.id}/thumbnail`, {
        method: 'POST',
        body: JSON.stringify({ branchId: story.branchId, thumbnail }),
      });
      if (result.asset) setAssets(current => current.map(a => (a.id === asset.id ? result.asset : a)));
    } catch { /* thumbnails are best-effort */ }
  };

  const previewAsset = (asset: Asset3d) => act(async () => {
    const mount = previewMountRef.current;
    if (!mount) return;
    previewCleanupRef.current?.();
    previewCleanupRef.current = null;
    mount.innerHTML = '';
    setPreviewName(asset.name);
    setPreviewStatus(`Loading ${asset.name}…`);
    const THREE = await import('three');
    const [{ GLTFLoader }, { OrbitControls }, meshopt]: any[] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/controls/OrbitControls.js'),
      import('three/addons/libs/meshopt_decoder.module.js').catch(() => null),
    ]);
    const token = getApiToken();
    const response = await fetch(apiUrl(`/novels/${story.id}/assets3d/${asset.id}/file?branchId=${story.branchId}`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error('Could not download the asset file.');
    const blob = await response.blob();
    const loader = new GLTFLoader();
    const decoder = meshopt?.MeshoptDecoder || meshopt?.default;
    if (decoder) loader.setMeshoptDecoder(decoder);
    try {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const draco = new DRACOLoader();
      draco.setDecoderPath('/draco/');
      loader.setDRACOLoader(draco);
    } catch { /* optional */ }
    let gltf: any;
    const blobHead = await blob.slice(0, 4096).text().catch(() => '');
    if (/^v\s+-?[\d.]/m.test(blobHead) && /^f\s+[\d/]/m.test(blobHead)) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      gltf = { scene: new OBJLoader().parse(await blob.text()), animations: [] };
    } else {
      const url = URL.createObjectURL(blob);
      try { gltf = await loader.loadAsync(url); } finally { URL.revokeObjectURL(url); }
    }
    const model = gltf.scene || new THREE.Group();
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    const fit = size.y > 0 ? 1.7 / size.y : 1;
    model.scale.setScalar(fit);
    model.position.set(-center.x * fit, -box.min.y * fit, -center.z * fit);

    const renderer = createStudioRenderer(THREE);
    renderer.setSize(mount.clientWidth || 640, mount.clientHeight || 360);
    renderer.domElement.setAttribute('aria-label', `3D preview of asset ${asset.name}`);
    mount.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#1c2230');
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2c2620, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(3, 5, 4);
    scene.add(key);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(2.2, 40), new THREE.MeshStandardMaterial({ color: '#2e3442', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    scene.add(ground);
    scene.add(model);
    const camera = new THREE.PerspectiveCamera(45, (mount.clientWidth || 640) / (mount.clientHeight || 360), 0.1, 100);
    camera.position.set(2.4, 1.6, 3.2);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.85, 0);
    controls.enableDamping = true;
    let raf = 0;
    let mixer: any = null;
    if (gltf.animations?.length) {
      mixer = new THREE.AnimationMixer(model);
      gltf.animations.forEach((clip: any) => mixer.clipAction(clip).play());
    }
    const clock = new THREE.Timer();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      clock.update(performance.now());
      mixer?.update(Math.min(clock.getDelta(), 0.05));
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    setPreviewStatus(`${asset.name} · ${asset.format.toUpperCase()} · ${(asset.size / 1024).toFixed(0)} KB${gltf.animations?.length ? ` · ${gltf.animations.length} animation clips playing` : ''}`);
    if (!asset.thumbnail) void captureThumbnail(asset, renderer.domElement);
    previewCleanupRef.current = () => {
      cancelAnimationFrame(raf);
      clock.dispose();
      controls.dispose();
      disposeObjectTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
  });

  return (
    <>
      <PageHeading eyebrow="ADVANCED 3D EVOLUTION · ASSET LIBRARY" title="3D asset library" description="Reusable models and material presets for this story: upload GLB/glTF assets by category, preview them (thumbnails are captured automatically), and apply a model straight to a character." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <input ref={fileRef} type="file" accept=".glb,.gltf,.obj,model/gltf-binary,model/gltf+json,model/obj" className="hidden-file-input" aria-label="Upload 3D asset file"
              onChange={e => { const f = e.target.files?.[0]; if (f) void uploadModel(f); e.target.value = ''; }} />
            <Field label="Upload category"><select value={uploadCategory} onChange={e => setUploadCategory(e.target.value)} aria-label="Asset upload category">{UPLOAD_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
            <Button icon={Upload} onClick={() => fileRef.current?.click()} disabled={Boolean(busy)}>Upload model</Button>
            <Field label="Tags (comma separated)"><input value={uploadTags} onChange={e => setUploadTags(e.target.value)} placeholder="castle, stone" aria-label="Asset tags" /></Field>
            <span className="muted small">GLB/glTF up to 25 MB — validated and stored privately, like character models.</span>
          </div>
          <div ref={previewMountRef} className="scene-viewport" style={{ height: 360 }} role="img" aria-label="3D asset preview viewport. Choose Preview on an asset to load it here." />
          <p className="muted small" role="status">{previewStatus || (previewName ? `Previewing ${previewName}` : 'Pick Preview on any model asset to inspect it here. Drag to orbit.')}</p>

          <h3 className="studio3d-subtitle"><Box size={16} /> Material presets</h3>
          <div className="inline-form">
            <Field label="Material name"><input value={matName} onChange={e => setMatName(e.target.value)} placeholder="Brushed bronze" /></Field>
            <Field label="Colour"><input type="color" value={matColor} onChange={e => setMatColor(e.target.value)} aria-label="Material colour" /></Field>
            <Field label={`Roughness · ${matRoughness.toFixed(2)}`}><input type="range" min={0} max={1} step={0.05} value={matRoughness} onChange={e => setMatRoughness(Number(e.target.value))} /></Field>
            <Field label={`Metalness · ${matMetalness.toFixed(2)}`}><input type="range" min={0} max={1} step={0.05} value={matMetalness} onChange={e => setMatMetalness(Number(e.target.value))} /></Field>
            <Button icon={Plus} onClick={createMaterial} disabled={!matName.trim() || Boolean(busy)}>Save material</Button>
          </div>
          <p className="muted small">Material presets record reusable surface recipes (colour, roughness, metalness) for this story’s library.</p>
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>Library</h3>
            <Field label="Search assets"><input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Name, tag or category…" aria-label="Search assets" /></Field>
            {allTags.length > 0 && (
              <div className="chip-row" role="group" aria-label="Asset tag filter">
                <button type="button" className={`chip ${tagFilter === 'all' ? 'chip-active' : ''}`} aria-pressed={tagFilter === 'all'} onClick={() => setTagFilter('all')}>All tags</button>
                {allTags.map(tag => (
                  <button key={tag} type="button" className={`chip ${tagFilter === tag ? 'chip-active' : ''}`} aria-pressed={tagFilter === tag} onClick={() => setTagFilter(tag)}>{tag}</button>
                ))}
              </div>
            )}
            <div className="chip-row" role="group" aria-label="Asset category filter">
              <button type="button" className={`chip ${filter === 'all' ? 'chip-active' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
              {CATEGORIES.map(c => (
                <button key={c.id} type="button" className={`chip ${filter === c.id ? 'chip-active' : ''}`} aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>{c.label}</button>
              ))}
            </div>
            <Field label="Apply model assets to character">
              <select value={applyCharacterId || characters[0]?.id || ''} onChange={e => setApplyCharacterId(e.target.value)} aria-label="Character for applying assets">
                {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <div className="stack-list">
              {visible.map(asset => (
                <div key={asset.id} className="list-row">
                  {asset.thumbnail
                    ? <img src={asset.thumbnail} alt="" width={56} height={40} style={{ objectFit: 'cover', borderRadius: 6 }} />
                    : asset.kind === 'material'
                      ? <span className="chip-dot" style={{ background: asset.material?.color || '#60dfbd', width: 18, height: 18, borderRadius: 6 }} />
                      : <Box size={18} />}
                  <span>
                    <strong>{asset.name}</strong>
                    <span className="muted small"> · {asset.category} · {asset.kind === 'material' ? `roughness ${asset.material?.roughness ?? ''}, metalness ${asset.material?.metalness ?? ''}` : asset.kind === 'prefab' ? `prefab · ${asset.prefab?.objects?.length || 0} objects` : `${asset.format.toUpperCase()} · ${(asset.size / 1024).toFixed(0)} KB`}{asset.tags?.length ? ` · ${asset.tags.join(', ')}` : ''}</span>
                    {asset.kind === 'prefab' && <span className="muted small"> Insert from World Builder → World tools.</span>}
                  </span>
                  <span className="button-row tight">
                    {asset.kind === 'model' && <Button icon={Eye} onClick={() => void previewAsset(asset)} aria-label={`Preview ${asset.name}`}>Preview</Button>}
                    {asset.kind === 'model' && <Button icon={Check} onClick={() => void applyToCharacter(asset)} aria-label={`Apply ${asset.name} to character`} disabled={Boolean(busy)}>Apply</Button>}
                    <Button icon={Trash2} variant="danger" onClick={() => void removeAsset(asset)} aria-label={`Delete asset ${asset.name}`}>Delete</Button>
                  </span>
                </div>
              ))}
              {visible.length === 0 && <p className="muted small">No assets match — upload a model, save a material preset, or clear the search.</p>}
            </div>
            <Badge tone="neutral">Assets stay private to this story and reuse the hardened upload path.</Badge>
          </section>
        </aside>
      </div>
    </>
  );
}
