import { useEffect, useState, type FormEvent } from "react";
import { CATEGORIES, reportItem, type Category } from "../api";
import { track } from "../analytics";

const MAX_BYTES = 10 * 1024 * 1024;

interface Props {
  onClose: () => void;
  onCreated: () => void;
}

export function ReportForm({ onClose, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<Category>("electronics");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!photo) return setPreview(null);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function pickPhoto(file: File | undefined) {
    setError(null);
    if (!file) return setPhoto(null);
    if (!["image/jpeg", "image/png"].includes(file.type)) return setError("Please choose a JPEG or PNG photo.");
    if (file.size > MAX_BYTES) return setError("The photo must be smaller than 10 MB.");
    setPhoto(file);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!photo) return setError("Please add a photo of the item.");
    setSaving(true);
    setError(null);
    try {
      await reportItem({ title, category, location, description }, photo);
      track("upload_item", { category, file_type: photo.type, file_kb: Math.round(photo.size / 1024) });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Report a found item</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <label className="photo-drop">
          {preview ? <img src={preview} alt="Selected photo" /> : <span>📷 Add a photo (JPEG or PNG)</span>}
          <input type="file" accept="image/jpeg,image/png" onChange={(e) => pickPhoto(e.target.files?.[0])} />
        </label>

        <label>
          What did you find?
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Black backpack" required minLength={3} maxLength={80} />
        </label>

        <div className="row">
          <label>
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Where?
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Library, 2nd floor" required minLength={2} maxLength={80} />
          </label>
        </div>

        <label>
          Details <span className="muted">(optional)</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={500} placeholder="Color, brand, where you left it…" />
        </label>

        {error && <p className="error">{error}</p>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Uploading…" : "Publish"}
          </button>
        </div>
      </form>
    </div>
  );
}
