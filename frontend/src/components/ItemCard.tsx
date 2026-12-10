import { CATEGORIES, type Item } from "../api";

const categoryLabel = (value: string) => CATEGORIES.find((c) => c.value === value)?.label ?? value;

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

interface Props {
  item: Item;
  busy: boolean;
  onMarkReturned: (item: Item) => void;
}

export function ItemCard({ item, busy, onMarkReturned }: Props) {
  return (
    <article className={`card ${item.status}`}>
      <div className="thumb">
        {item.thumbnailUrl ? (
          <a href={item.photoUrl ?? item.thumbnailUrl} target="_blank" rel="noreferrer" title="Open full photo">
            <img src={item.thumbnailUrl} alt={item.title} loading="lazy" />
          </a>
        ) : (
          <div className="thumb-placeholder">
            <span className="spinner" aria-hidden="true" />
            <span>Creating thumbnail…</span>
          </div>
        )}
        <span className={`badge badge-${item.status}`}>
          {item.status === "open" ? "Waiting for owner" : item.status === "returned" ? "Returned" : "Processing"}
        </span>
      </div>

      <div className="card-body">
        <span className="chip">{categoryLabel(item.category)}</span>
        <h3>{item.title}</h3>
        <p className="meta">
          <span>📍 {item.location}</span>
          <span>🕒 {dateFmt.format(new Date(item.createdAt))}</span>
        </p>
        {item.description && <p className="desc">{item.description}</p>}
        <p className="reporter">
          Found by {item.mine ? "you" : item.reporterName}
          {item.returnedAt && ` · returned ${dateFmt.format(new Date(item.returnedAt))}`}
        </p>
        {item.mine && item.status === "open" && (
          <button className="btn btn-outline" disabled={busy} onClick={() => onMarkReturned(item)}>
            {busy ? "Saving…" : "Mark as returned to owner"}
          </button>
        )}
      </div>
    </article>
  );
}
